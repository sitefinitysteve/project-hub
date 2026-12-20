mod cargo;
mod protection;
use cargo::{targets, Location};
use notify::{RecursiveMode, Watcher};
use serde::Serialize;
use std::{
    collections::{HashMap, HashSet},
    fs,
    path::{Path, PathBuf},
    sync::{mpsc, Arc, Mutex},
    thread,
    time::{Duration, Instant},
};
use tauri::{ipc::Channel, State};
use walkdir::WalkDir;

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
struct Output {
    path: PathBuf,
    kind: cargo::OutputKind,
    in_project: bool,
    bytes: u64,
    blocked: Option<String>,
}
#[derive(Serialize)]
pub struct Usage {
    project: String,
    outputs: Vec<Output>,
    live: bool,
}

fn linked(meta: &fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        meta.file_attributes() & 0x400 != 0
    }
    #[cfg(unix)]
    meta.is_symlink()
}

fn cargo_cache(path: &Path) -> bool {
    let marker = path.join("CACHEDIR.TAG");
    fs::symlink_metadata(&marker).is_ok_and(|m| m.is_file() && !linked(&m) && m.len() < 1024)
        && fs::read_to_string(marker).is_ok_and(|s| {
            s.starts_with("Signature: 8a477f597d28d172789f06886806bc55")
                && s.contains("cache directory tag created by cargo")
        })
}

#[derive(Default, Debug)]
struct Measurement {
    bytes: u64,
    blocked: Option<String>,
    locks: Vec<PathBuf>,
}

fn measure(path: &Path) -> Result<Measurement, String> {
    if !path.try_exists().map_err(|e| e.to_string())? {
        return Ok(Measurement::default());
    }
    let meta = fs::symlink_metadata(path).map_err(|e| e.to_string())?;
    if !meta.is_dir() || linked(&meta) {
        return Err("Not a local build directory.".into());
    }
    if !cargo_cache(path) {
        return Err("Cargo cache marker missing. Measurement and cleanup disabled.".into());
    }
    let mut blocked = None;
    let mut locks = Vec::new();
    let mut has_artifacts = false;
    let mut unknown_folders = HashSet::new();
    #[cfg(unix)]
    let device = {
        use std::os::unix::fs::MetadataExt;
        let parent = path.parent().ok_or("Missing parent folder.")?;
        let parent_device = fs::metadata(parent).map_err(|e| e.to_string())?.dev();
        if meta.dev() != parent_device {
            blocked = Some("Build output is on a separate mount.".into());
        }
        meta.dev()
    };
    if std::env::current_exe()
        .ok()
        .and_then(|p| dunce::canonicalize(p).ok())
        .is_some_and(|p| p.starts_with(path))
    {
        blocked = Some("This folder contains the running Project Hub app.".into())
    }
    let mut bytes = 0;
    #[cfg(unix)]
    let mut seen = HashSet::new();
    for entry in WalkDir::new(path).follow_root_links(false) {
        let entry = entry.map_err(|e| e.to_string())?;
        let m = entry.metadata().map_err(|e| e.to_string())?;
        if linked(&m) {
            blocked = Some("This folder contains a link.".into());
            continue;
        }
        #[cfg(unix)]
        if std::os::unix::fs::MetadataExt::dev(&m) != device {
            return Err("This folder contains a separate mount.".into());
        }
        if blocked.is_none() {
            blocked = protection::entry_reason(entry.file_name()).map(String::from);
        }
        if entry.depth() == 1 {
            match (m.is_dir(), entry.file_name().to_str()) {
                (true, Some("doc" | "tmp" | "package")) => {}
                (true, _) => {
                    unknown_folders.insert(entry.file_name().to_owned());
                }
                (
                    false,
                    Some(
                        "CACHEDIR.TAG"
                        | ".rustc_info.json"
                        | ".future-incompat-report.json"
                        | ".DS_Store",
                    ),
                ) => {}
                _ => {
                    blocked.get_or_insert_with(|| "Unrecognized files in the build folder.".into());
                }
            }
        }
        if !m.is_file() {
            continue;
        }
        // Native and cross builds put profile locks one or two directories down.
        if matches!(entry.depth(), 2 | 3) {
            let name = entry.file_name().to_str();
            let artifact = matches!(name, Some(".cargo-lock" | ".cargo-artifact-lock"));
            if artifact || name == Some(".cargo-build-lock") {
                has_artifacts |= artifact;
                if let Some(profile) = entry
                    .path()
                    .strip_prefix(path)
                    .ok()
                    .and_then(|p| p.iter().next())
                {
                    unknown_folders.remove(profile);
                }
                locks.push(entry.path().to_owned());
            }
        }
        #[cfg(unix)]
        {
            use std::os::unix::fs::MetadataExt;
            if m.nlink() > 1 && !seen.insert((m.dev(), m.ino())) {
                continue;
            }
            bytes += m.blocks() * 512;
        }
        #[cfg(windows)]
        {
            bytes += m.len();
        }
    }
    if !unknown_folders.is_empty() && blocked.is_none() {
        blocked = Some("Unrecognized folders in the build output.".into());
    }
    if bytes > 0 && !has_artifacts && blocked.is_none() {
        blocked = Some("No Cargo artifact profile found.".into());
    }
    Ok(Measurement {
        bytes,
        blocked,
        locks,
    })
}

fn project_outputs(
    projects: impl Iterator<Item = (String, PathBuf)>,
) -> HashMap<String, Vec<Location>> {
    let mut groups = HashMap::new();
    let mut directories = vec![];
    let mut roots = vec![];
    for (id, root) in projects {
        let Ok(root) = dunce::canonicalize(root) else {
            continue;
        };
        let locations = targets(&root);
        roots.push(root);
        for item in &locations {
            directories.push((id.clone(), item.path.clone()));
        }
        if !locations.is_empty() {
            groups.insert(id, locations);
        }
    }
    for (id, locations) in &mut groups {
        for item in locations {
            if roots.iter().any(|root| root.starts_with(&item.path))
                || directories.iter().any(|(other, path)| {
                    other != id && (path.starts_with(&item.path) || item.path.starts_with(path))
                })
            {
                item.read_only = Some("Another saved project uses this folder.");
            }
        }
    }
    groups
}

fn delete_verified(root: &Path, target: &Path, locations: &[Location]) -> Result<(), String> {
    let root = dunce::canonicalize(root).map_err(|e| e.to_string())?;
    let location = locations
        .iter()
        .find(|item| item.path == target)
        .ok_or("Cargo output changed. Refresh and try again.")?;
    if let Some(reason) = location.read_only {
        return Err(reason.into());
    }
    let target = &location.path;
    let workspace = target.parent().ok_or("Missing Cargo workspace.")?;
    if !location.in_project
        || !workspace.starts_with(&root)
        || !workspace.join("Cargo.toml").is_file()
        || protection::location_reason(workspace, target, location.kind).is_some()
        || dunce::canonicalize(target).as_ref().ok() != Some(target)
    {
        return Err("The build folder changed. Refresh and try again.".into());
    }
    let scan = measure(target)?;
    if let Some(reason) = scan.blocked {
        return Err(reason);
    }
    if scan.bytes == 0 || scan.locks.is_empty() {
        return Err("No verified Cargo artifacts to delete.".into());
    }
    // Hold the existing Cargo locks through removal. Never create missing locks.
    let mut locks = Vec::new();
    for path in scan.locks {
        let file = fs::OpenOptions::new()
            .read(true)
            .write(true)
            .open(path)
            .map_err(|_| "Could not open Cargo’s build lock.")?;
        file.try_lock()
            .map_err(|_| "Build folder in use. Stop builds and try again.")?;
        locks.push(file);
    }
    if dunce::canonicalize(target).as_ref().ok() != Some(target) || !cargo_cache(target) {
        return Err("The build folder changed. Refresh and try again.".into());
    }
    fs::remove_dir_all(target).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn clean_build(app: tauri::AppHandle, id: String, target: PathBuf) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let projects = crate::workspace::load(app)?;
        let project = projects
            .iter()
            .find(|p| p.id == id)
            .ok_or("Project unavailable")?;
        let groups = project_outputs(
            projects
                .iter()
                .map(|p| (p.id.clone(), PathBuf::from(&p.path))),
        );
        let locations = groups
            .get(&id)
            .ok_or("No Cargo output found. Refresh and try again.")?;
        delete_verified(Path::new(&project.path), &target, locations)
    })
    .await
    .map_err(|e| e.to_string())?
}

// Only the registry holds a strong sender. Replacing it wakes the old worker
// even if every project has been idle for hours.
type Changes = mpsc::SyncSender<Vec<PathBuf>>;
#[derive(Default)]
pub struct Monitor(Mutex<Option<Arc<Changes>>>);

fn scan_time(last: Instant, first: Instant, now: Instant) -> Instant {
    (now + Duration::from_secs(2))
        .max(last + Duration::from_secs(10))
        .min(first + Duration::from_secs(15))
}

fn observe(
    watcher: &mut notify::RecommendedWatcher,
    watching: &mut HashSet<PathBuf>,
    path: &Path,
) -> bool {
    // Watch the nearest existing parent while waiting for a first build.
    let Some(parent) = path.ancestors().skip(1).find(|p| p.is_dir()) else {
        return false;
    };
    if parent.parent().is_none() {
        return false;
    }
    if !watching.contains(parent) {
        if watcher.watch(parent, RecursiveMode::NonRecursive).is_err() {
            return false;
        }
        watching.insert(parent.to_owned());
    }
    if !fs::symlink_metadata(path).is_ok_and(|m| m.is_dir() && !linked(&m)) || !cargo_cache(path) {
        if watching.remove(path) {
            let _ = watcher.unwatch(path);
        }
    } else if !watching.contains(path) {
        if watcher.watch(path, RecursiveMode::Recursive).is_err() {
            return false;
        }
        watching.insert(path.to_owned());
    }
    true
}

#[tauri::command]
pub fn watch_builds(
    monitor: State<Monitor>,
    projects: Vec<(String, PathBuf)>,
    channel: Channel<Usage>,
) {
    let (events, rx) = mpsc::sync_channel(128);
    let sender = Arc::new(events);
    let weak = Arc::downgrade(&sender);
    *monitor.0.lock().unwrap() = Some(sender);
    thread::spawn(move || {
        let groups = project_outputs(
            projects
                .iter()
                .take_while(|_| weak.strong_count() > 0)
                .cloned(),
        );
        for (id, _) in projects {
            if !groups.contains_key(&id) {
                let _ = channel.send(Usage {
                    project: id,
                    outputs: vec![],
                    live: false,
                });
            }
        }
        if groups.is_empty() {
            return;
        }
        let events = weak.clone();
        let mut watcher =
            notify::recommended_watcher(move |event: notify::Result<notify::Event>| {
                if let Ok(e) = event {
                    if !e.kind.is_access() {
                        if let Some(tx) = events.upgrade() {
                            let _ = tx.try_send(e.paths);
                        }
                    }
                }
            })
            .ok();
        let mut watching = HashSet::new();
        let start = Instant::now();
        let mut pending: HashMap<_, _> = groups
            .keys()
            .map(|id| (id.clone(), (start, start)))
            .collect();
        let mut last = HashMap::new();
        while weak.strong_count() > 0 {
            let now = Instant::now();
            for (id, paths) in &groups {
                if !pending.get(id).is_some_and(|(_, when)| *when <= now) {
                    continue;
                }
                pending.remove(id);
                let mut live = watcher.is_some();
                let mut outputs = vec![];
                for location in paths {
                    let path = &location.path;
                    if weak.strong_count() == 0 {
                        return;
                    }
                    if let Some(w) = watcher.as_mut() {
                        live &= observe(w, &mut watching, path);
                    }
                    let scan = measure(path).unwrap_or_else(|err| Measurement {
                        blocked: Some(err),
                        ..Default::default()
                    });
                    let blocked = location.read_only.map(String::from).or(scan.blocked);
                    outputs.push(Output {
                        path: path.clone(),
                        kind: location.kind,
                        in_project: location.in_project,
                        bytes: scan.bytes,
                        blocked,
                    });
                }
                if channel
                    .send(Usage {
                        project: id.clone(),
                        outputs,
                        live,
                    })
                    .is_err()
                {
                    return;
                }
                last.insert(id.clone(), Instant::now());
            }
            let changes = match pending.values().map(|(_, when)| *when).min() {
                Some(when) => match rx.recv_timeout(when.saturating_duration_since(Instant::now()))
                {
                    Ok(paths) => paths,
                    Err(mpsc::RecvTimeoutError::Timeout) => continue,
                    Err(mpsc::RecvTimeoutError::Disconnected) => return,
                },
                None => match rx.recv() {
                    Ok(paths) => paths,
                    Err(_) => return,
                },
            };
            for (id, paths) in &groups {
                if changes.iter().any(|p| {
                    paths
                        .iter()
                        .any(|dir| p.starts_with(&dir.path) || dir.path.starts_with(p))
                }) {
                    let now = Instant::now();
                    let (first, when) = pending.entry(id.clone()).or_insert((now, now));
                    *when = scan_time(last[id], *first, now);
                }
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    fn clean(root: &Path, target: &Path) -> Result<(), String> {
        let root = dunce::canonicalize(root).unwrap();
        delete_verified(&root, target, &targets(&root))
    }

    fn fixture() -> (tempfile::TempDir, PathBuf) {
        let temp = tempfile::tempdir().unwrap();
        let root = dunce::canonicalize(temp.path()).unwrap();
        let rust = root.join("services/books/rust");
        let target = rust.join("target");
        fs::create_dir_all(target.join("debug")).unwrap();
        fs::write(root.join("composer.json"), "{}").unwrap();
        fs::write(
            rust.join("Cargo.toml"),
            "[package]\nname='books'\nversion='0.1.0'\n[lib]\npath='lib.rs'",
        )
        .unwrap();
        fs::write(rust.join("lib.rs"), "").unwrap();
        fs::write(target.join("CACHEDIR.TAG"),"Signature: 8a477f597d28d172789f06886806bc55\n# This file is a cache directory tag created by cargo.\n").unwrap();
        fs::write(target.join("debug/.cargo-lock"), "").unwrap();
        fs::write(target.join("debug/app"), vec![1; 16384]).unwrap();
        (temp, target)
    }

    #[test]
    fn finds_nested_cargo_output_and_only_removes_that_folder() {
        let (temp, target) = fixture();
        let root = dunce::canonicalize(temp.path()).unwrap();
        fs::create_dir_all(root.join("vendor/tool")).unwrap();
        fs::write(root.join("vendor/tool/Cargo.toml"), "").unwrap();
        let locations = targets(&root);
        assert_eq!(locations.len(), 1);
        assert_eq!(locations[0].path, target);
        assert!(measure(&target).unwrap().bytes > 0);
        assert!(clean(&root, &root).is_err());
        assert!(clean(&root, &target.join("debug")).is_err());
        clean(&root, &target).unwrap();
        assert!(!target.exists());
        assert!(target.with_file_name("Cargo.toml").is_file());
        assert!(root.join("composer.json").is_file());
    }

    #[test]
    fn split_build_only_removes_local_artifacts_and_keeps_cargo_storage() {
        let (temp, target) = fixture();
        let root = dunce::canonicalize(temp.path()).unwrap();
        let workspace = target.parent().unwrap();
        let shared = root.join(".cargo/build/laravel-rust");
        fs::create_dir_all(&shared).unwrap();
        fs::copy(target.join("CACHEDIR.TAG"), shared.join("CACHEDIR.TAG")).unwrap();
        fs::write(shared.join("intermediate"), "keep").unwrap();
        fs::write(
            root.join(".cargo/config.toml"),
            "[build]\nbuild-dir='.cargo/build/laravel-rust'",
        )
        .unwrap();
        let build = || {
            let status = std::process::Command::new(env!("CARGO"))
                .current_dir(workspace)
                .args(["build", "--offline", "--quiet", "--target-dir"])
                .arg(&target)
                .env("CARGO_BUILD_BUILD_DIR", &shared)
                .status()
                .unwrap();
            assert!(status.success());
            assert!(target.join("debug/libbooks.rlib").is_file());
        };
        build();
        let locations = targets(&root);
        let output = locations.iter().find(|l| l.path == shared).unwrap();
        assert_eq!(output.read_only, Some(protection::RUST_STORAGE));
        assert!(delete_verified(&root, &shared, &locations).is_err());
        delete_verified(&root, &target, &locations).unwrap();
        assert!(!target.exists());
        assert!(workspace.join("Cargo.toml").is_file());
        build();
        assert_eq!(
            fs::read_to_string(shared.join("intermediate")).unwrap(),
            "keep"
        );
    }

    #[test]
    fn refuses_targets_inside_cargo_or_rustup_even_with_valid_markers() {
        for storage in [".cargo", ".rustup"] {
            let (temp, _) = fixture();
            let parent = temp.path().join(storage);
            fs::rename(temp.path().join("services"), &parent).unwrap();
            let project = dunce::canonicalize(parent.join("books/rust")).unwrap();
            let target = project.join("target");
            let locations = targets(&project);
            assert_eq!(locations[0].read_only, Some(protection::RUST_STORAGE));
            assert!(delete_verified(&project, &target, &locations).is_err());
            assert!(target.join("debug/app").is_file());
        }
    }

    #[test]
    fn rechecks_for_toolchains_installations_and_project_files_before_removal() {
        for marker in [
            ".cargo/bin/cargo",
            ".RustUp/settings.toml",
            "local/toolchains/stable",
            "local/lib/rustlib",
            "local/bin/rustc.exe",
            "local/.crates2.json",
            "local/registry/index",
            "local/rust-toolchain.toml",
            "personal-notes.txt",
            "bin/installed-tool",
        ] {
            let (temp, target) = fixture();
            let root = dunce::canonicalize(temp.path()).unwrap();
            let locations = targets(&root);
            let protected = target.join(marker);
            fs::create_dir_all(protected.parent().unwrap()).unwrap();
            fs::write(&protected, "keep").unwrap();
            assert!(measure(&target).unwrap().blocked.is_some(), "{marker}");
            assert!(
                delete_verified(&root, &target, &locations).is_err(),
                "{marker}"
            );
            assert_eq!(fs::read_to_string(protected).unwrap(), "keep");
            assert!(target.join("debug/app").is_file());
        }
    }

    #[test]
    fn refuses_busy_profiles_and_cache_tags_without_artifact_locks() {
        let (temp, target) = fixture();
        let lock = target.join("debug/.cargo-lock");
        let active = fs::File::options()
            .read(true)
            .write(true)
            .open(&lock)
            .unwrap();
        active.try_lock().unwrap();
        assert!(clean(temp.path(), &target).unwrap_err().contains("in use"));
        drop(active);
        fs::remove_file(lock).unwrap();
        assert!(measure(&target).unwrap().blocked.is_some());
        assert!(clean(temp.path(), &target).is_err());
        assert!(target.join("debug/app").is_file());
    }

    #[test]
    fn refuses_a_saved_project_inside_the_output_even_without_a_manifest() {
        let (temp, target) = fixture();
        let groups = project_outputs(
            [
                ("app".into(), temp.path().to_owned()),
                ("other".into(), target.join("debug")),
            ]
            .into_iter(),
        );
        assert!(delete_verified(temp.path(), &target, &groups["app"]).is_err());
        assert!(target.join("debug/app").is_file());
    }

    #[cfg(unix)]
    #[test]
    fn refuses_nested_symlinks() {
        let (temp, target) = fixture();
        std::os::unix::fs::symlink(temp.path(), target.join("debug/tools")).unwrap();
        assert!(clean(temp.path(), &target).is_err());
        assert!(target.join("debug/app").is_file());
    }

    #[test]
    fn overlapping_saved_projects_cannot_delete_a_common_output() {
        let (temp, target) = fixture();
        let root = temp.path();
        let groups = project_outputs(
            [
                ("app".into(), root.to_owned()),
                ("rust".into(), target.parent().unwrap().to_owned()),
            ]
            .into_iter(),
        );
        assert!(groups["app"][0].read_only.is_some());
        assert!(groups["rust"][0].read_only.is_some());
        assert!(delete_verified(root, &target, &groups["app"]).is_err());
        assert!(target.join("debug/app").is_file());
    }

    #[test]
    fn cleanup_rechecks_the_current_cargo_location() {
        let (temp, old) = fixture();
        let root = dunce::canonicalize(temp.path()).unwrap();
        let workspace = old.parent().unwrap();
        let config = workspace.join(".cargo");
        fs::create_dir_all(&config).unwrap();
        fs::write(
            config.join("config.toml"),
            "[build]\ntarget-dir='new-output'",
        )
        .unwrap();
        let current = workspace.join("new-output");
        assert_eq!(targets(&root)[0].path, current);
        assert!(clean(&root, &old).is_err());
        assert!(old.is_dir());
        fs::rename(&old, &current).unwrap();
        assert!(clean(&root, &current).is_err());
        assert!(current.join("debug/app").is_file());
        assert!(workspace.join("lib.rs").is_file());
    }

    #[test]
    fn refuses_unmarked_or_shared_project_directories() {
        let (temp, target) = fixture();
        let (other, external) = fixture();
        assert!(clean(other.path(), &target).is_err());
        fs::write(target.join("CACHEDIR.TAG"), "not a Cargo cache").unwrap();
        assert!(clean(temp.path(), &target).is_err());
        fs::write(external.join("Cargo.toml"), "[package]").unwrap();
        assert!(clean(other.path(), &external).is_err());
        assert!(external.join("debug/app").is_file());
    }

    #[cfg(unix)]
    #[test]
    fn skips_symlink_targets_and_counts_hardlinks_once() {
        let (temp, target) = fixture();
        let size = measure(&target).unwrap().bytes;
        fs::hard_link(target.join("debug/app"), target.join("debug/copy")).unwrap();
        assert_eq!(measure(&target).unwrap().bytes, size);
        let original = target.with_file_name("outside");
        fs::rename(&target, &original).unwrap();
        std::os::unix::fs::symlink(&original, &target).unwrap();
        assert!(clean(temp.path(), &target).is_err());
        assert!(measure(&target).is_err());
        assert!(original.join("debug/app").is_file());
    }

    #[test]
    fn batches_bursts_and_bounds_continuous_builds() {
        let at = |s| Duration::from_secs(s);
        let last = Instant::now();
        assert_eq!(scan_time(last, last + at(1), last + at(2)), last + at(10));
        assert_eq!(
            scan_time(last, last + at(100), last + at(104)),
            last + at(106)
        );
        assert_eq!(
            scan_time(last, last + at(100), last + at(114)),
            last + at(115)
        );
    }
}
