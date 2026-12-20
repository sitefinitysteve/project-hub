use serde::Deserialize;
use std::{
    collections::{BTreeMap, HashSet},
    env,
    path::{Path, PathBuf},
    process::{Command, Stdio},
};
use walkdir::WalkDir;

#[derive(Deserialize)]
struct Metadata {
    workspace_root: PathBuf,
    target_directory: PathBuf,
    build_directory: Option<PathBuf>,
    packages: Vec<Package>,
}
#[derive(Deserialize)]
struct Package {
    manifest_path: PathBuf,
}

#[derive(Clone, Copy, Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) enum OutputKind {
    Artifacts,
    Intermediate,
    Combined,
    Unverified,
}

#[derive(Debug)]
pub(super) struct Location {
    pub path: PathBuf,
    pub kind: OutputKind,
    pub in_project: bool,
    pub read_only: Option<&'static str>,
}

fn executable() -> Option<PathBuf> {
    // Finder launches can omit the rustup proxy directory from PATH.
    let name = format!("cargo{}", env::consts::EXE_SUFFIX);
    let home = env::var_os("CARGO_HOME")
        .map(PathBuf::from)
        .or_else(|| env::home_dir().map(|p| p.join(".cargo")));
    env::split_paths(&env::var_os("PATH").unwrap_or_default())
        .chain(home.map(|dir| dir.join("bin")))
        .filter(|dir| dir.is_absolute())
        .map(|dir| dir.join(&name))
        .find(|p| p.is_file())
}

fn metadata(cargo: &Path, manifest: &Path) -> Option<Metadata> {
    let mut cmd = Command::new(cargo);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
    }
    // Cargo discovers .cargo/config.toml relative to the invocation directory.
    let result = cmd
        .current_dir(manifest.parent()?)
        .args([
            "metadata",
            "--format-version",
            "1",
            "--frozen",
            "--no-deps",
            "--manifest-path",
        ])
        .arg(manifest)
        .env("RUSTUP_AUTO_INSTALL", "0")
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .output()
        .ok()?;
    if !result.status.success() {
        return None;
    }
    serde_json::from_slice(&result.stdout).ok()
}

fn manifests(root: &Path) -> Vec<PathBuf> {
    let mut files: Vec<_> = WalkDir::new(root)
        .max_depth(6)
        .follow_root_links(false)
        .into_iter()
        .filter_entry(|entry| {
            if entry.depth() == 0 {
                return true;
            }
            let name = entry.file_name().to_string_lossy();
            if !entry.file_type().is_dir() {
                return name == "Cargo.toml";
            }
            !name.starts_with('.')
                && !matches!(
                    name.as_ref(),
                    "node_modules"
                        | "vendor"
                        | "target"
                        | "build"
                        | "dist"
                        | "storage"
                        | "Pods"
                        | "DerivedData"
                        | "coverage"
                        | "web-dist"
                )
                && !entry.path().join("CACHEDIR.TAG").is_file()
        })
        .filter_map(Result::ok)
        .filter(|entry| entry.file_type().is_file() && entry.file_name() == "Cargo.toml")
        .map(|entry| entry.into_path())
        .collect();
    files.sort_by_key(|path| path.components().count());
    files
}

pub(super) fn targets(root: &Path) -> Vec<Location> {
    let cargo = executable();
    resolve(root, |manifest| metadata(cargo.as_deref()?, manifest))
}

fn resolve(root: &Path, mut query: impl FnMut(&Path) -> Option<Metadata>) -> Vec<Location> {
    let mut known = HashSet::new();
    let mut outputs = BTreeMap::new();
    let mut owners = BTreeMap::new();
    for manifest in manifests(root) {
        if known.contains(&manifest) {
            continue;
        }
        let Some(info) = query(&manifest) else {
            let path = manifest.with_file_name("target");
            outputs.entry(path.clone()).or_insert(Location {
                path,
                kind: OutputKind::Unverified,
                in_project: true,
                read_only: Some(
                    "Cargo metadata unavailable. This location is an estimate. Cleanup disabled.",
                ),
            });
            continue;
        };
        let workspace = dunce::simplified(&info.workspace_root);
        for package in info.packages {
            known.insert(dunce::simplified(&package.manifest_path).to_owned());
        }
        let mut add = |path: &Path, kind| {
            let path = dunce::simplified(path).to_owned();
            let mut read_only = super::protection::location_reason(workspace, &path, kind);
            if !workspace.starts_with(root)
                || !path.starts_with(workspace)
                || path == workspace
                || env::var_os("CARGO_TARGET_DIR").is_some()
                || env::var_os("CARGO_BUILD_BUILD_DIR").is_some()
                || env::var_os("CARGO_BUILD_TARGET_DIR").is_some()
            {
                read_only.get_or_insert("Other projects may use this folder.");
            }
            let owner = owners.entry(path.clone()).or_insert(workspace.to_owned());
            if owner != workspace {
                read_only = Some("Multiple workspaces use this folder.");
            }
            let location = outputs.entry(path.clone()).or_insert(Location {
                in_project: path.starts_with(root) && path != root,
                path,
                kind,
                read_only,
            });
            if read_only.is_some() {
                location.read_only = read_only;
            }
        };
        match info.build_directory {
            Some(build) if build != info.target_directory => {
                add(&info.target_directory, OutputKind::Artifacts);
                add(&build, OutputKind::Intermediate);
            }
            _ => add(&info.target_directory, OutputKind::Combined),
        }
    }
    // A build directory inside the target directory is already included in its size.
    let mut result: Vec<Location> = vec![];
    for output in outputs.into_values() {
        if let Some(parent) = result
            .last_mut()
            .filter(|p| output.path.starts_with(&p.path))
        {
            parent.kind = OutputKind::Combined;
            parent.read_only = parent.read_only.or(output.read_only);
        } else {
            result.push(output);
        }
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn resolves_workspace_config_once_without_running_the_build_script() {
        let dir = tempfile::tempdir().unwrap();
        let root = dunce::canonicalize(dir.path()).unwrap();
        let workspace = root.join("services/native");
        let member = workspace.join("crates/book");
        fs::create_dir_all(member.join("src")).unwrap();
        fs::create_dir_all(workspace.join(".cargo")).unwrap();
        fs::write(
            workspace.join("Cargo.toml"),
            "[workspace]\nmembers=['crates/book']\nresolver='2'",
        )
        .unwrap();
        fs::write(
            workspace.join(".cargo/config.toml"),
            "[build]\ntarget-dir='local cache/artifacts'\nbuild-dir='local cache/intermediate'",
        )
        .unwrap();
        fs::write(
            member.join("Cargo.toml"),
            "[package]\nname='book'\nversion='0.1.0'",
        )
        .unwrap();
        fs::write(member.join("src/lib.rs"), "").unwrap();
        fs::write(
            member.join("build.rs"),
            r#"fn main(){ std::fs::write("never-run","").unwrap(); }"#,
        )
        .unwrap();
        let mut calls = 0;
        let outputs = resolve(&root, |manifest| {
            calls += 1;
            metadata(&executable().unwrap(), manifest)
        });
        assert_eq!(calls, 1);
        assert_eq!(outputs[0].path, workspace.join("local cache/artifacts"));
        assert_eq!(outputs[1].path, workspace.join("local cache/intermediate"));
        assert!(outputs
            .iter()
            .all(|o| o.read_only.is_some() && o.in_project));
        assert!(matches!(outputs[0].kind, OutputKind::Artifacts));
        assert!(matches!(outputs[1].kind, OutputKind::Intermediate));
        assert!(!member.join("never-run").exists());
        assert!(!workspace.join("Cargo.lock").exists());
        assert!(!workspace.join("local cache").exists());
        let member_outputs = targets(&member);
        assert_eq!(member_outputs[0].path, outputs[0].path);
        assert!(member_outputs
            .iter()
            .all(|o| o.read_only.is_some() && !o.in_project));
    }

    #[test]
    fn missing_cargo_and_shared_or_overlapping_paths_are_handled_conservatively() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        for name in ["api", "worker"] {
            fs::create_dir(root.join(name)).unwrap();
            fs::write(root.join(name).join("Cargo.toml"), "").unwrap();
        }
        let guesses = resolve(root, |_| None);
        assert_eq!(guesses.len(), 2);
        assert!(guesses.iter().all(|o| o.read_only.is_some()));
        let shared = root.join("api/target");
        let outputs = resolve(root, |manifest| {
            Some(Metadata {
                workspace_root: manifest.parent().unwrap().to_owned(),
                target_directory: shared.clone(),
                build_directory: Some(shared.join("intermediate")),
                packages: vec![],
            })
        });
        assert_eq!(outputs.len(), 1);
        assert_eq!(outputs[0].path, shared);
        assert!(outputs[0].read_only.is_some());
    }
}
