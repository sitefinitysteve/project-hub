use super::cargo::OutputKind;
use std::{
    env,
    ffi::OsStr,
    path::{Path, PathBuf},
};

pub(super) const RUST_STORAGE: &str = "Protected Cargo or rustup storage.";
const CUSTOM: &str = "Only the workspace’s standard target folder can be deleted.";

pub(super) fn rust_homes() -> impl Iterator<Item = PathBuf> {
    let defaults = env::home_dir()
        .into_iter()
        .flat_map(|home| [home.join(".cargo"), home.join(".rustup")]);
    let configured = ["CARGO_HOME", "RUSTUP_HOME", "CARGO_INSTALL_ROOT"]
        .into_iter()
        .filter_map(env::var_os)
        .map(PathBuf::from);
    defaults.chain(configured)
}

pub(super) fn overlaps_storage(path: &Path, homes: impl Iterator<Item = PathBuf>) -> bool {
    if path
        .iter()
        .any(|name| name.eq_ignore_ascii_case(".cargo") || name.eq_ignore_ascii_case(".rustup"))
    {
        return true;
    }
    for home in homes {
        // Relative overrides can resolve differently in every Cargo invocation.
        if !home.is_absolute() {
            return true;
        }
        let overlaps = |p: &Path| path.starts_with(p) || p.starts_with(path);
        if overlaps(&home) {
            return true;
        }
        match dunce::canonicalize(&home) {
            Ok(real) if overlaps(&real) => return true,
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => return true,
            _ => {}
        }
    }
    false
}

pub(super) fn location_reason(
    workspace: &Path,
    path: &Path,
    kind: OutputKind,
) -> Option<&'static str> {
    if overlaps_storage(path, rust_homes()) {
        return Some(RUST_STORAGE);
    }
    if !matches!(kind, OutputKind::Artifacts | OutputKind::Combined)
        || path != workspace.join("target")
    {
        return Some(CUSTOM);
    }
    None
}

// Also catch installations inside a target tree that were created with a
// different shell environment from the one Project Hub inherited.
pub(super) fn entry_reason(name: &OsStr) -> Option<&'static str> {
    if name.len() > "rust-toolchain.toml".len() {
        return None;
    }
    let name = name.to_str()?;
    let name = name.to_ascii_lowercase();
    match name.as_str() {
        ".cargo" | ".rustup" | "toolchains" | "rustlib" | "registry" | ".crates.toml"
        | ".crates2.json" | ".package-cache" | "cargo" | "cargo.exe" | "rustc" | "rustc.exe"
        | "rustup" | "rustup.exe" => Some(RUST_STORAGE),
        ".git"
        | "cargo.toml"
        | "composer.json"
        | "package.json"
        | "rust-toolchain"
        | "rust-toolchain.toml" => Some("This folder contains project files."),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn protects_custom_homes_in_both_directions_without_blocking_siblings() {
        let temp = tempfile::tempdir().unwrap();
        let root = dunce::canonicalize(temp.path()).unwrap();
        let target = root.join("target");
        let home = root.join("custom-tools");
        fs::create_dir_all(&home).unwrap();
        let protected = |path: &Path| overlaps_storage(path, std::iter::once(home.clone()));
        assert!(protected(&home));
        assert!(protected(&home.join("project/target")));
        assert!(protected(&root));
        assert!(!protected(&target));
        assert!(overlaps_storage(
            &target,
            std::iter::once(target.join("tools"))
        ));
        #[cfg(unix)]
        {
            let alias = root.join("alias");
            std::os::unix::fs::symlink(&home, &alias).unwrap();
            assert!(overlaps_storage(
                &home.join("target"),
                std::iter::once(alias)
            ));
        }
    }
}
