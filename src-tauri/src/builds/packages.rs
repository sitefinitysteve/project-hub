use super::{linked, node, protection, removal, size, ProjectStorage};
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

fn default_homes(home: &Path) -> impl Iterator<Item = PathBuf> + '_ {
    [
        ".config/composer",
        ".config/yarn",
        ".local/share/pnpm",
        ".local/share/composer",
        ".local/share/yarn",
        ".local/lib/node_modules",
        "Library/pnpm",
        "Library/Caches/composer",
    ]
    .into_iter()
    .map(|name| home.join(name))
}

fn protected(root: &Path, path: &Path) -> bool {
    let Some(home) = dirs::home_dir() else {
        return true;
    };
    let Ok(exe) = env::current_exe().and_then(dunce::canonicalize) else {
        return true;
    };
    if root.parent().is_none()
        || root == home
        || path.parent() == Some(&home)
        || exe.starts_with(path)
        || home.starts_with(path)
    {
        return true;
    }
    let defaults = [
        dirs::config_dir(),
        dirs::cache_dir(),
        dirs::data_local_dir(),
    ]
    .into_iter()
    .flatten()
    .flat_map(|dir| {
        ["Composer", "npm", "npm-cache", "pnpm", "Yarn", "bun"].map(|name| dir.join(name))
    });
    let xdg = ["XDG_CONFIG_HOME", "XDG_CACHE_HOME", "XDG_DATA_HOME"]
        .into_iter()
        .filter_map(env::var_os)
        .flat_map(|dir| ["composer", "pnpm", "yarn"].map(|name| Path::new(&dir).join(name)));
    let homes = [
        "COMPOSER_HOME",
        "COMPOSER_CACHE_DIR",
        "NPM_CONFIG_CACHE",
        "npm_config_cache",
        "NPM_CONFIG_PREFIX",
        "npm_config_prefix",
        "PNPM_HOME",
        "PNPM_STORE_PATH",
        "YARN_GLOBAL_FOLDER",
        "BUN_INSTALL",
        "YARN_CACHE_FOLDER",
        "BUN_INSTALL_CACHE_DIR",
    ]
    .into_iter()
    .filter_map(env::var_os)
    .map(PathBuf::from);
    #[cfg(windows)]
    let system = [
        "SystemRoot",
        "ProgramFiles",
        "ProgramFiles(x86)",
        "ProgramData",
    ]
    .into_iter()
    .filter_map(env::var_os)
    .map(PathBuf::from);
    #[cfg(unix)]
    let system = [
        "/System",
        "/Library",
        "/Applications",
        "/usr",
        "/opt/homebrew/lib/node_modules",
    ]
    .into_iter()
    .map(PathBuf::from);
    let storage = protection::rust_homes()
        .chain(homes)
        .chain(default_homes(&home))
        .chain(defaults)
        .chain(xdg)
        .chain(system);
    protection::overlaps_storage(path, storage)
        || path.iter().any(|name| {
            [
                ".git",
                ".composer",
                ".npm",
                ".npm-global",
                ".volta",
                ".nvm",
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
    {
        return Err("Couldn’t verify that this folder is inside the project.");
    }
    if protected(root, path) {
        return Err("Protected location. Clearing it could affect other projects or system tools.");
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
    revision: &str,
    bytes: u64,
) -> Result<(), String> {
    // Re-discover the requested directory from the saved root, including any new
    // nested repositories or mounts, before using the backend's own path.
    let mut plan = Vec::new();
    let scan = size::for_cleanup(root, projects, target, &mut plan);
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
    if folder.bytes != bytes || folder.revision.to_string() != revision {
        return Err(removal::CHANGED.into());
    }
    check(root, &folder.path, projects)?;
    removal::remove(&folder.path, &plan).map_err(|err| {
        format!("Cleanup stopped. Some files may remain. Refresh before retrying. {err}")
    })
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
            #[cfg(unix)]
            if namespace == "bin" && child.file_type().is_ok_and(|ty| ty.is_symlink()) {
                // Only accept a bin link to a regular file in a listed package.
                let real = dunce::canonicalize(child.path()).map_err(|_| unknown)?;
                let relative = real.strip_prefix(path).map_err(|_| unknown)?;
                if regular(&real) && names.iter().any(|package| relative.starts_with(package)) {
                    continue;
                }
                return Err(unknown);
            }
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

#[cfg(test)]
pub(super) fn clean_current(
    root: &Path,
    target: &Path,
    projects: &HashMap<String, ProjectStorage>,
) -> Result<(), String> {
    let scan = size::project_size(root, projects, || false);
    let folder = scan
        .folders
        .iter()
        .find(|f| f.path == target)
        .ok_or(removal::CHANGED)?;
    clean(
        root,
        target,
        projects,
        &folder.revision.to_string(),
        folder.bytes,
    )
}

#[cfg(test)]
mod tests;
