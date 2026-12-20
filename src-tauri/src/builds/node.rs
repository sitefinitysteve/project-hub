use super::{linked, packages::regular};
use std::{fs, path::Path};

fn installed(path: &Path, parent: &Path) -> bool {
    let marker = [
        ".package-lock.json",
        ".modules.yaml",
        ".yarn-integrity",
        ".yarn-state.yml",
    ]
    .iter()
    .any(|name| regular(&path.join(name)));
    marker || has_lockfile(parent)
}

pub(super) fn has_lockfile(parent: &Path) -> bool {
    [
        "package-lock.json",
        "npm-shrinkwrap.json",
        "yarn.lock",
        "pnpm-lock.yaml",
        "bun.lock",
        "bun.lockb",
    ]
    .iter()
    .any(|name| regular(&parent.join(name)))
}

pub(super) fn check_install(path: &Path, parent: &Path) -> Result<(), &'static str> {
    if !installed(path, parent) {
        return Err("Couldn’t verify a local package installation.");
    }
    // Allow package directories, scoped packages and known installer metadata.
    let unknown = "Unrecognized files in node_modules.";
    for entry in fs::read_dir(path).map_err(|_| unknown)? {
        let entry = entry.map_err(|_| unknown)?;
        let name = entry.file_name();
        let name = name.to_str().ok_or(unknown)?;
        let meta = fs::symlink_metadata(entry.path()).map_err(|_| unknown)?;
        if linked(&meta) {
            continue;
        }
        if meta.is_dir() {
            if matches!(
                name,
                ".bin" | ".cache" | ".pnpm" | ".bun" | ".vite" | ".vite-temp" | ".vitest-cache"
            ) {
                continue;
            }
            if name == ".vue-global-types" {
                for child in fs::read_dir(entry.path()).map_err(|_| unknown)? {
                    let child = child.map_err(|_| unknown)?;
                    let name = child.file_name();
                    let name = name.to_str().ok_or(unknown)?;
                    if !(regular(&child.path())
                        && (name == ".DS_Store"
                            || (name.starts_with("vue_") && name.ends_with(".d.ts"))))
                    {
                        return Err(unknown);
                    }
                }
            } else if name.starts_with('@') {
                for child in fs::read_dir(entry.path()).map_err(|_| unknown)? {
                    let child = child.map_err(|_| unknown)?.path();
                    if child.file_name().is_some_and(|n| n == ".DS_Store") && regular(&child) {
                        continue;
                    }
                    if !fs::symlink_metadata(&child).is_ok_and(|m| linked(&m))
                        && !regular(&child.join("package.json"))
                    {
                        return Err(unknown);
                    }
                }
            } else if !regular(&entry.path().join("package.json")) {
                return Err(unknown);
            }
        } else if !matches!(
            name,
            ".package-lock.json"
                | ".modules.yaml"
                | ".pnpm-workspace-state-v1.json"
                | ".yarn-integrity"
                | ".yarn-state.yml"
                | ".DS_Store"
        ) {
            return Err(unknown);
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::builds::{
        packages::{check, clean_current as clean},
        project_outputs,
    };
    use std::path::PathBuf;

    fn fixture() -> (tempfile::TempDir, PathBuf, PathBuf) {
        let temp = tempfile::tempdir().unwrap();
        let root = dunce::canonicalize(temp.path()).unwrap();
        let package = root.join("apps/web");
        let modules = package.join("node_modules");
        fs::create_dir_all(modules.join("@org/lib")).unwrap();
        fs::write(modules.join("@org/lib/package.json"), "{}").unwrap();
        fs::write(modules.join("@org/lib/index.js"), vec![1; 16384]).unwrap();
        fs::write(
            package.join("package.json"),
            r#"{"scripts":{"install":"never run"}}"#,
        )
        .unwrap();
        fs::write(package.join("package-lock.json"), "{}").unwrap();
        (temp, root, modules)
    }

    #[test]
    fn cleans_just_the_confirmed_install_without_following_package_links() {
        let (_temp, root, modules) = fixture();
        fs::write(modules.join("@org/.DS_Store"), "metadata").unwrap();
        fs::create_dir(modules.join(".vue-global-types")).unwrap();
        fs::write(
            modules.join(".vue-global-types/vue_3.5_false.d.ts"),
            "types",
        )
        .unwrap();
        let shared = tempfile::tempdir().unwrap();
        fs::write(shared.path().join("keep"), "keep").unwrap();
        #[cfg(unix)]
        std::os::unix::fs::symlink(shared.path(), modules.join("linked")).unwrap();
        let groups = project_outputs(std::iter::once(("web".into(), root.clone())));
        assert!(clean(&root, &root, &groups).is_err());
        assert!(clean(&root, shared.path(), &groups).is_err());
        assert!(clean(&root, &modules.join("@org/lib"), &groups).is_err());
        clean(&root, &modules, &groups).unwrap();
        assert!(!modules.exists());
        assert!(modules.with_file_name("package-lock.json").is_file());
        assert!(modules.with_file_name("package.json").is_file());
        assert!(shared.path().join("keep").is_file());
    }

    #[test]
    fn refuses_unverified_changed_or_shared_dependency_folders() {
        let (_temp, root, modules) = fixture();
        let groups = project_outputs(
            [
                ("app".into(), root.clone()),
                ("other".into(), modules.join("@org/lib")),
            ]
            .into_iter(),
        );
        assert!(clean(&root, &modules, &groups).is_err());
        let groups = project_outputs(std::iter::once(("app".into(), root.clone())));
        assert!(check(&root, &modules, &groups).is_ok());
        for name in [
            "personal.txt",
            "@org/lib/.git",
            "@org/lib/.cargo",
            "@org/lib/.pnpm-store",
        ] {
            let path = modules.join(name);
            fs::write(&path, "keep").unwrap();
            assert!(clean(&root, &modules, &groups).is_err(), "{name}");
            fs::remove_file(path).unwrap();
        }
        fs::remove_file(modules.with_file_name("package-lock.json")).unwrap();
        assert!(clean(&root, &modules, &groups).is_err());
        fs::write(modules.join(".package-lock.json"), "{}").unwrap();
        fs::remove_file(modules.with_file_name("package.json")).unwrap();
        assert!(clean(&root, &modules, &groups).is_err());
        assert!(modules.exists());
    }

    #[test]
    fn refuses_tracked_packages() {
        let (_temp, root, modules) = fixture();
        for args in [
            vec!["init", "-q"],
            vec!["add", "-f", "--", "apps/web/node_modules"],
        ] {
            assert!(std::process::Command::new("git")
                .current_dir(&root)
                .args(args)
                .status()
                .unwrap()
                .success());
        }
        let groups = project_outputs(std::iter::once(("app".into(), root.clone())));
        assert!(clean(&root, &modules, &groups)
            .unwrap_err()
            .contains("Git-tracked"));
        assert!(modules.join("@org/lib/index.js").is_file());
    }

    #[cfg(unix)]
    #[test]
    fn refuses_replacement_with_a_symlink_to_a_shared_install() {
        let (_temp, root, modules) = fixture();
        let (_other, _, external) = fixture();
        let groups = project_outputs(std::iter::once(("app".into(), root.clone())));
        fs::rename(&modules, root.join("old")).unwrap();
        std::os::unix::fs::symlink(&external, &modules).unwrap();
        assert!(clean(&root, &modules, &groups).is_err());
        assert!(external.join("@org/lib/index.js").is_file());
    }
}
