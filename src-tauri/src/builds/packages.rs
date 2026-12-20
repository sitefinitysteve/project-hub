use super::{linked, node, protection, size, ProjectStorage};
use std::{
    collections::HashMap,
    env, fs,
    path::{Path, PathBuf},
};

pub(super) fn regular(path: &Path) -> bool {
    fs::symlink_metadata(path).is_ok_and(|m| m.is_file() && !linked(&m))
}

fn manifest(path: &Path) -> bool {
    regular(path)
        && fs::metadata(path).is_ok_and(|m| m.len() <= 4 * 1024 * 1024)
        && fs::read(path).is_ok_and(|data| {
            serde_json::from_slice::<serde_json::Value>(&data).is_ok_and(|v| v.is_object())
        })
}

fn protected(path: &Path) -> bool {
    let homes = [
        "COMPOSER_HOME",
        "COMPOSER_CACHE_DIR",
        "NPM_CONFIG_CACHE",
        "npm_config_cache",
        "PNPM_HOME",
        "YARN_CACHE_FOLDER",
        "BUN_INSTALL_CACHE_DIR",
    ]
    .into_iter()
    .filter_map(env::var_os)
    .map(PathBuf::from);
    protection::overlaps_storage(path, protection::rust_homes().chain(homes))
        || path.iter().any(|name| {
            [
                ".git",
                ".composer",
                ".npm",
                ".pnpm-store",
                ".yarn",
                ".bun",
                ".cache",
            ]
            .iter()
            .any(|reserved| name.eq_ignore_ascii_case(reserved))
        })
}

// Never infer permission to delete from the folder name alone.
pub(super) fn check(
    root: &Path,
    path: &Path,
    projects: &HashMap<String, ProjectStorage>,
) -> Result<(), &'static str> {
    let parent = path.parent().ok_or("Missing package folder.")?;
    let name = path
        .file_name()
        .and_then(|n| n.to_str())
        .ok_or("Invalid package folder.")?;
    if !matches!(name, "node_modules" | "vendor")
        || !parent.starts_with(root)
        || parent.iter().any(|name| {
            name.eq_ignore_ascii_case("node_modules") || name.eq_ignore_ascii_case("vendor")
        })
        || dunce::canonicalize(path).ok().as_deref() != Some(path)
        || !fs::symlink_metadata(path).is_ok_and(|m| m.is_dir() && !linked(&m))
        || protected(path)
    {
        return Err("Only local dependency folders can be cleaned.");
    }
    if projects.values().any(|project| {
        project.root.starts_with(path)
            || (project.root != root
                && project.root.starts_with(root)
                && path.starts_with(&project.root))
            || project
                .locations
                .iter()
                .any(|item| item.path.starts_with(path) || path.starts_with(&item.path))
    }) || projects
        .values()
        .filter(|project| project.root == root)
        .count()
        > 1
    {
        return Err("This folder overlaps another project or build location.");
    }
    if parent
        .ancestors()
        .any(|p| p.join(".git").try_exists().unwrap_or(true))
    {
        match crate::git::tracks_folder(parent, name) {
            Ok(false) => {}
            Ok(true) => return Err("This folder contains Git-tracked files."),
            Err(_) => return Err("Couldn’t check this folder for Git-tracked files."),
        }
    }
    if name == "vendor" {
        if !manifest(&parent.join("composer.json")) {
            return Err("Couldn’t verify composer.json.");
        }
        composer_install(path)
    } else {
        if !manifest(&parent.join("package.json")) {
            return Err("Couldn’t verify package.json.");
        }
        node::check_install(path, parent)
    }
}

pub(super) fn clean(
    root: &Path,
    target: &Path,
    projects: &HashMap<String, ProjectStorage>,
) -> Result<(), String> {
    // Re-discover the requested directory from the saved root, including any new
    // nested repositories or mounts, before using the backend's own path.
    let scan = size::project_size(root, projects, || false);
    let folder = scan
        .folders
        .iter()
        .find(|folder| {
            folder.path == target && matches!(folder.kind, size::Kind::Node | size::Kind::Composer)
        })
        .ok_or("Dependency folder changed. Refresh and try again.")?;
    if let Some(reason) = folder.blocked {
        return Err(reason.into());
    }
    if scan.partial || folder.bytes == 0 {
        return Err("Couldn’t verify the full dependency folder.".into());
    }
    check(root, &folder.path, projects)?;
    fs::remove_dir_all(&folder.path).map_err(|err| format!("Could not clear dependencies: {err}"))
}

fn composer_install(path: &Path) -> Result<(), &'static str> {
    let invalid = "Couldn’t verify a local Composer installation.";
    let unknown = "Unrecognized files in vendor.";
    let metadata = path.join("composer");
    let installed = metadata.join("installed.json");
    if !regular(&path.join("autoload.php"))
        || !fs::symlink_metadata(&metadata).is_ok_and(|m| m.is_dir() && !linked(&m))
        || !regular(&installed)
        || fs::metadata(&installed).map_err(|_| invalid)?.len() > 32 * 1024 * 1024
    {
        return Err(invalid);
    }
    let data: serde_json::Value =
        serde_json::from_slice(&fs::read(installed).map_err(|_| invalid)?).map_err(|_| invalid)?;
    // Composer 1 stores an array. Composer 2 wraps it in a packages field.
    let names: std::collections::HashSet<_> = data
        .get("packages")
        .unwrap_or(&data)
        .as_array()
        .ok_or(invalid)?
        .iter()
        .filter_map(|item| item.get("name")?.as_str())
        .collect();
    for entry in fs::read_dir(path).map_err(|_| unknown)? {
        let entry = entry.map_err(|_| unknown)?;
        let dir = entry.path();
        let name = entry.file_name();
        let namespace = name.to_str().ok_or(unknown)?;
        if matches!(namespace, "autoload.php" | ".DS_Store") && regular(&dir) {
            continue;
        }
        if !fs::symlink_metadata(&dir).is_ok_and(|m| m.is_dir() && !linked(&m)) {
            return Err(unknown);
        }
        for child in fs::read_dir(&dir).map_err(|_| unknown)? {
            let child = child.map_err(|_| unknown)?;
            let name = child.file_name();
            let name = name.to_str().ok_or(unknown)?;
            if regular(&child.path()) {
                let generated = match namespace {
                    "composer" => {
                        matches!(
                            name,
                            "installed.json"
                                | "installed.php"
                                | "ClassLoader.php"
                                | "InstalledVersions.php"
                                | "platform_check.php"
                                | "LICENSE"
                        ) || (name.starts_with("autoload_") && name.ends_with(".php"))
                    }
                    "bin" => true,
                    "_laravel_ide" => {
                        name.ends_with(".php")
                            && (name.starts_with("discover-") || name.starts_with('_'))
                    }
                    _ => false,
                };
                if generated || name == ".DS_Store" {
                    continue;
                }
            }
            if !names.contains(format!("{namespace}/{name}").as_str()) {
                return Err(unknown);
            }
        }
    }
    Ok(())
}
