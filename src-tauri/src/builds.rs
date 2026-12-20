mod cargo;
mod node;
mod packages;
mod protection;
mod removal;
mod size;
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
#[serde(rename_all = "camelCase")]
pub struct Usage {
    project: String,
    project_bytes: Option<u64>,
    partial: bool,
    included_in_total: bool,
    folders: Vec<size::Folder>,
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
    let mut files = size::FileSizes::default();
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
        bytes += files.bytes(&m);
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

struct ProjectStorage {
    included_in_total: bool,
    root: PathBuf,
    locations: Vec<Location>,
}

fn project_outputs(
    projects: impl Iterator<Item = (String, PathBuf)>,
) -> HashMap<String, ProjectStorage> {
    let mut groups = HashMap::new();
    let mut directories = vec![];
    let mut roots = HashMap::new();
    for (id, root) in projects {
        let Ok(root) = dunce::canonicalize(root) else {
            continue;
        };
        let locations = targets(&root);
        // Pick a stable owner even when a manual refresh changes scan order.
        let owner = roots.entry(root.clone()).or_insert_with(|| id.clone());
        if id < *owner {
            owner.clone_from(&id);
        }
        for item in &locations {
            directories.push((id.clone(), item.path.clone()));
        }
        groups.insert(
            id,
            ProjectStorage {
                root,
                locations,
                included_in_total: true,
            },
        );
    }
    for (id, project) in &mut groups {
        project.included_in_total = roots[&project.root] == *id
            && !roots
                .keys()
                .any(|root| root != &project.root && project.root.starts_with(root));
        for item in &mut project.locations {
            if roots.keys().any(|root| root.starts_with(&item.path))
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

fn lock_verified(
    root: &Path,
    target: &Path,
    locations: &[Location],
) -> Result<Vec<fs::File>, String> {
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
        || !workspace.starts_with(root)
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
    Ok(locks)
}

fn delete_verified(
    root: &Path,
    requested: &[PathBuf],
    locations: &[Location],
) -> Result<(), String> {
    let root = dunce::canonicalize(root).map_err(|e| e.to_string())?;
    if requested.is_empty() || requested.iter().collect::<HashSet<_>>().len() != requested.len() {
        return Err("Select verified build folders to clean.".into());
    }
    // Validate and lock the entire confirmed set before removing anything.
    let mut locks = Vec::new();
    for target in requested {
        locks.extend(lock_verified(&root, target, locations)?);
    }
    for target in requested {
        if dunce::canonicalize(target).as_ref().ok() != Some(target) || !cargo_cache(target) {
            return Err("The build folder changed. Refresh and try again.".into());
        }
        fs::remove_dir_all(target)
            .map_err(|e| format!("Could not clean {}: {e}", target.display()))?;
    }
    Ok(())
}

fn saved_projects(app: tauri::AppHandle) -> Result<HashMap<String, ProjectStorage>, String> {
    let projects = crate::workspace::read_projects(&app)?;
    Ok(project_outputs(
        projects.into_iter().map(|p| (p.id, PathBuf::from(p.path))),
    ))
}

#[tauri::command]
pub async fn clean_dependencies(
    app: tauri::AppHandle,
    id: String,
    target: PathBuf,
    revision: String,
    bytes: u64,
    sessions: State<'_, crate::terminal::Sessions>,
) -> Result<(), String> {
    let sessions = sessions.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let groups = saved_projects(app)?;
        let storage = groups
            .get(&id)
            .ok_or("Project unavailable. Refresh and try again.")?;
        sessions.while_idle(&storage.root, || {
            packages::clean(&storage.root, &target, &groups, &revision, bytes)
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn clean_build(
    app: tauri::AppHandle,
    id: String,
    targets: Vec<PathBuf>,
    sessions: State<'_, crate::terminal::Sessions>,
) -> Result<(), String> {
    let sessions = sessions.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let groups = saved_projects(app)?;
        let storage = groups
            .get(&id)
            .ok_or("Project unavailable. Refresh and try again.")?;
        sessions.while_idle(&storage.root, || {
            delete_verified(&storage.root, &targets, &storage.locations)
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

// Only the registry holds a strong sender. Replacing it wakes the old worker
// even if every project has been idle for hours.
struct Changes {
    wake: mpsc::SyncSender<()>,
    paths: Mutex<HashSet<PathBuf>>,
}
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
    changes: Channel<Vec<String>>,
) {
    let (wake, rx) = mpsc::sync_channel(1);
    let sender = Arc::new(Changes {
        wake,
        paths: Mutex::new(HashSet::new()),
    });
    let weak = Arc::downgrade(&sender);
    *monitor.0.lock().unwrap() = Some(sender);
    thread::spawn(move || {
        let groups = project_outputs(
            projects
                .iter()
                .take_while(|_| weak.strong_count() > 0)
                .cloned(),
        );
        // Preserve sidebar order, with the open storage dialog first on refresh.
        let mut ordered = Vec::new();
        for (id, _) in projects {
            if let Some(project) = groups.get(&id) {
                ordered.push((id, project));
            } else {
                let _ = channel.send(Usage {
                    project: id,
                    project_bytes: None,
                    partial: false,
                    included_in_total: true,
                    folders: vec![],
                    outputs: vec![],
                    live: false,
                });
            }
        }
        if groups.is_empty() {
            return;
        }
        let roots: HashMap<_, _> = groups
            .iter()
            .map(|(id, project)| (id.clone(), crate::git::watch_roots(&project.root)))
            .collect();
        let events = weak.clone();
        let mut watcher =
            notify::recommended_watcher(move |event: notify::Result<notify::Event>| {
                let Some(queue) = events.upgrade() else {
                    return;
                };
                let mut paths = queue.paths.lock().unwrap();
                let wake = paths.is_empty();
                match event {
                    Ok(e) if e.kind.is_access() => return,
                    Ok(e) if !e.need_rescan() && !e.paths.is_empty() => {
                        if paths.contains(Path::new("")) {
                            return;
                        }
                        paths.extend(e.paths);
                        if paths.len() > 4096 {
                            paths.clear();
                            paths.insert(PathBuf::new());
                        }
                    }
                    _ => {
                        // An overflow or lost native event invalidates every cached result.
                        paths.clear();
                        paths.insert(PathBuf::new());
                    }
                }
                // The wake-up is bounded, but new paths accumulate until the worker drains them.
                if wake {
                    let _ = queue.wake.try_send(());
                }
            })
            .ok();
        let mut watching = HashSet::new();
        let mut live_roots = HashSet::new();
        if let Some(w) = watcher.as_mut() {
            let mut directories: Vec<_> = roots.values().flatten().collect();
            directories.sort();
            directories.dedup();
            for path in directories {
                if live_roots.iter().any(|parent| path.starts_with(parent))
                    || w.watch(path, RecursiveMode::Recursive).is_ok()
                {
                    live_roots.insert(path.clone());
                }
            }
        }
        let mut updates = HashMap::<String, (Instant, Instant)>::new();
        // Shared cache activity and project edits invalidate their own totals independently.
        let mut project_sizes = HashMap::new();
        let mut caches = HashMap::<PathBuf, size::SizeCache>::new();
        let mut measurements = HashMap::new();
        let start = Instant::now();
        let mut pending: HashMap<_, _> = groups
            .keys()
            .map(|id| (id.clone(), (start, start)))
            .collect();
        let mut last = HashMap::new();
        while weak.strong_count() > 0 {
            let now = Instant::now();
            let mut due = vec![];
            updates.retain(|id, (_, when)| {
                if *when <= now {
                    due.push(id.clone());
                }
                *when > now
            });
            if !due.is_empty() && changes.send(due).is_err() {
                return;
            }
            for (id, project) in &ordered {
                if !pending.get(id).is_some_and(|(_, when)| *when <= now) {
                    continue;
                }
                pending.remove(id);
                let scan = project_sizes
                    .entry(project.root.clone())
                    .or_insert_with(|| {
                        caches.entry(project.root.clone()).or_default().scan(
                            &project.root,
                            &groups,
                            || weak.strong_count() == 0,
                        )
                    });
                if weak.strong_count() == 0 {
                    return;
                }
                let mut live = live_roots.contains(&project.root) && scan.bytes.is_some();
                let mut outputs = vec![];
                for location in &project.locations {
                    let path = &location.path;
                    if weak.strong_count() == 0 {
                        return;
                    }
                    if !location.in_project {
                        if let Some(w) = watcher.as_mut() {
                            live &= observe(w, &mut watching, path);
                        }
                    }
                    let (bytes, reason) =
                        measurements
                            .entry(path.clone())
                            .or_insert_with(|| match measure(path) {
                                Ok(scan) => (scan.bytes, scan.blocked),
                                Err(err) => (0, Some(err)),
                            });
                    let blocked = location
                        .read_only
                        .map(String::from)
                        .or_else(|| reason.clone());
                    outputs.push(Output {
                        path: path.clone(),
                        kind: location.kind,
                        in_project: location.in_project,
                        bytes: *bytes,
                        blocked,
                    });
                }
                if channel
                    .send(Usage {
                        project: id.clone(),
                        project_bytes: scan.bytes,
                        partial: scan.partial,
                        included_in_total: project.included_in_total,
                        folders: scan.folders.clone(),
                        outputs,
                        live,
                    })
                    .is_err()
                {
                    return;
                }
                last.insert(id.clone(), Instant::now());
            }
            let deadline = pending
                .values()
                .chain(updates.values())
                .map(|(_, when)| *when)
                .min();
            match deadline {
                Some(when) => match rx.recv_timeout(when.saturating_duration_since(Instant::now()))
                {
                    Ok(()) => {}
                    Err(mpsc::RecvTimeoutError::Timeout) => continue,
                    Err(mpsc::RecvTimeoutError::Disconnected) => return,
                },
                None => {
                    if rx.recv().is_err() {
                        return;
                    }
                }
            }
            // Let a burst of writes collect before matching paths against every
            // project and cached directory. An idle worker blocks in recv().
            thread::sleep(Duration::from_millis(80));
            let Some(queue) = weak.upgrade() else { return };
            let dirty = std::mem::take(&mut *queue.paths.lock().unwrap());
            drop(queue);
            let changed = |path: &Path| {
                dirty.contains(Path::new(""))
                    || dirty
                        .iter()
                        .any(|p| p.starts_with(path) || path.starts_with(p))
            };
            let now = Instant::now();
            for (id, paths) in &roots {
                if paths.iter().any(|p| changed(p)) {
                    // Keep interactive updates responsive without running Git for every save.
                    let (first, when) = updates.entry(id.clone()).or_insert((now, now));
                    *when = (now + Duration::from_millis(500)).min(*first + Duration::from_secs(4));
                }
            }
            for (root, cache) in &mut caches {
                if !changed(root) {
                    continue;
                }
                let metadata_changed = dirty.iter().any(|p| {
                    p.starts_with(root)
                        && matches!(
                            p.file_name().and_then(|s| s.to_str()),
                            Some(
                                "index"
                                    | "package.json"
                                    | "composer.json"
                                    | "composer.lock"
                                    | "package-lock.json"
                                    | "pnpm-lock.yaml"
                                    | "yarn.lock"
                                    | "bun.lock"
                                    | "bun.lockb"
                                    | "npm-shrinkwrap.json"
                            )
                        )
                });
                cache.invalidate(changed, metadata_changed);
            }
            project_sizes.retain(|path, _| !changed(path));
            measurements.retain(|path, _| !changed(path));
            for (id, project) in &groups {
                if changed(&project.root) || project.locations.iter().any(|dir| changed(&dir.path))
                {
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
        delete_verified(&root, &[target.to_owned()], &targets(&root))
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
    fn totals_count_duplicate_and_nested_roots_once() {
        let temp = tempfile::tempdir().unwrap();
        let outer = temp.path().join("app");
        let inner = outer.join("workspace");
        let sibling = temp.path().join("app-extra");
        fs::create_dir_all(&inner).unwrap();
        fs::create_dir(&sibling).unwrap();
        let groups = project_outputs(
            [
                ("inner".into(), inner),
                ("alias".into(), outer.clone()),
                ("app".into(), outer),
                ("sibling".into(), sibling),
            ]
            .into_iter(),
        );
        assert!(!groups["inner"].included_in_total);
        assert!(groups["sibling"].included_in_total);
        assert_ne!(
            groups["alias"].included_in_total,
            groups["app"].included_in_total
        );
    }

    #[test]
    fn includes_projects_without_rust() {
        let temp = tempfile::tempdir().unwrap();
        let groups = project_outputs(std::iter::once(("web".into(), temp.path().to_owned())));
        assert!(groups["web"].locations.is_empty());
    }

    #[test]
    fn cleans_verified_targets_together_only_after_all_checks_pass() {
        let (temp, first) = fixture();
        let root = dunce::canonicalize(temp.path()).unwrap();
        let (other, _) = fixture();
        fs::rename(other.path().join("services"), root.join("second")).unwrap();
        let second = root.join("second/books/rust/target");
        let locations = targets(&root);
        let requested = [first.clone(), second.clone()];
        let busy = fs::File::options()
            .read(true)
            .write(true)
            .open(second.join("debug/.cargo-lock"))
            .unwrap();
        busy.try_lock().unwrap();
        assert!(delete_verified(&root, &requested, &locations).is_err());
        assert!(first.join("debug/app").is_file());
        busy.unlock().unwrap();
        drop(busy);
        delete_verified(&root, &requested, &locations).unwrap();
        assert!(!first.exists() && !second.exists());
        assert!(first.with_file_name("lib.rs").is_file());
        assert!(second.with_file_name("lib.rs").is_file());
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
        assert!(delete_verified(&root, &[target.clone(), shared.clone()], &locations).is_err());
        assert!(target.join("debug/app").is_file());
        delete_verified(&root, std::slice::from_ref(&target), &locations).unwrap();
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
            assert!(delete_verified(&project, std::slice::from_ref(&target), &locations).is_err());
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
                delete_verified(&root, std::slice::from_ref(&target), &locations).is_err(),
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
        assert!(delete_verified(
            temp.path(),
            std::slice::from_ref(&target),
            &groups["app"].locations
        )
        .is_err());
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
        assert!(groups["app"].locations[0].read_only.is_some());
        assert!(groups["rust"].locations[0].read_only.is_some());
        assert!(delete_verified(
            root,
            std::slice::from_ref(&target),
            &groups["app"].locations
        )
        .is_err());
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
