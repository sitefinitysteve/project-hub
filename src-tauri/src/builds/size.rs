use super::{linked, node, packages, removal, ProjectStorage};
use serde::Serialize;
#[cfg(unix)]
use std::collections::HashSet;
use std::{
    collections::HashMap,
    fs,
    path::{Path, PathBuf},
};
use walkdir::WalkDir;

#[derive(Default)]
pub(super) struct FileSizes {
    #[cfg(unix)]
    seen: HashSet<(u64, u64)>,
}

impl FileSizes {
    pub fn bytes(&mut self, file: &fs::Metadata) -> u64 {
        #[cfg(unix)]
        {
            use std::os::unix::fs::MetadataExt;
            if file.nlink() > 1 && !self.seen.insert((file.dev(), file.ino())) {
                return 0;
            }
            file.blocks() * 512
        }
        #[cfg(windows)]
        {
            file.len()
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) enum Kind {
    Node,
    Composer,
    Python,
    Next,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Folder {
    pub missing_lockfile: bool,
    pub has_links: bool,
    pub path: PathBuf,
    pub kind: Kind,
    pub bytes: u64,
    #[serde(serialize_with = "revision_string")]
    pub revision: u64,
    pub blocked: Option<&'static str>,
}

fn revision_string<S: serde::Serializer>(revision: &u64, serializer: S) -> Result<S::Ok, S::Error> {
    serializer.collect_str(revision)
}

#[derive(Default, Debug, PartialEq, Eq)]
pub(super) struct ProjectSize {
    pub bytes: Option<u64>,
    pub partial: bool,
    pub folders: Vec<Folder>,
}

fn category(path: &Path) -> Option<Kind> {
    let parent = path.parent()?;
    match path.file_name()?.to_str()? {
        "node_modules" => Some(Kind::Node),
        "vendor" if parent.join("composer.json").is_file() => Some(Kind::Composer),
        ".venv" | "venv" if path.join("pyvenv.cfg").is_file() => Some(Kind::Python),
        ".next" if parent.join("package.json").is_file() => Some(Kind::Next),
        _ => None,
    }
}

// Display-only cache. Always walk from scratch when validating a removal.
#[derive(Default)]
pub(super) struct SizeCache {
    trees: HashMap<PathBuf, TreeSize>,
}

#[derive(Default)]
struct TreeSize {
    bytes: u64,
    folders: Vec<Folder>,
    #[cfg(unix)]
    links: HashMap<(u64, u64), u64>,
}

impl TreeSize {
    fn record(&mut self, meta: &fs::Metadata) {
        #[cfg(unix)]
        {
            use std::os::unix::fs::MetadataExt;
            let bytes = meta.blocks() * 512;
            if meta.nlink() > 1 {
                self.links.insert((meta.dev(), meta.ino()), bytes);
            } else {
                self.bytes += bytes;
            }
        }
        #[cfg(windows)]
        {
            self.bytes += meta.len();
        }
    }

    fn add_to(&self, _files: &mut FileSizes) -> u64 {
        #[cfg(unix)]
        {
            // Hard links may cross cached directories, especially with pnpm.
            self.bytes
                + self
                    .links
                    .iter()
                    .filter_map(|(key, n)| _files.seen.insert(*key).then_some(*n))
                    .sum::<u64>()
        }
        #[cfg(windows)]
        {
            self.bytes
        }
    }
}

impl SizeCache {
    pub fn invalidate(&mut self, changed: impl Fn(&Path) -> bool, metadata_changed: bool) {
        self.trees
            .retain(|path, tree| !changed(path) && (!metadata_changed || tree.folders.is_empty()));
    }

    pub fn scan(
        &mut self,
        root: &Path,
        projects: &HashMap<String, ProjectStorage>,
        cancelled: impl Fn() -> bool,
    ) -> ProjectSize {
        scan_project(root, projects, cancelled, Some(self), None)
    }
}

struct Collecting {
    path: PathBuf,
    depth: usize,
    first_folder: usize,
    tree: TreeSize,
}

impl Collecting {
    fn finish(mut self, cache: &mut Option<&mut SizeCache>, scan: &ProjectSize) {
        if let Some(cache) = cache {
            if !scan.partial {
                self.tree
                    .folders
                    .extend_from_slice(&scan.folders[self.first_folder..]);
                cache.trees.insert(self.path, self.tree);
            }
        }
    }
}

#[cfg(test)]
pub(super) fn project_size(
    root: &Path,
    projects: &HashMap<String, ProjectStorage>,
    cancelled: impl Fn() -> bool,
) -> ProjectSize {
    scan_project(root, projects, cancelled, None, None)
}

pub(super) fn for_cleanup(
    root: &Path,
    projects: &HashMap<String, ProjectStorage>,
    target: &Path,
    entries: &mut Vec<removal::Entry>,
) -> ProjectSize {
    scan_project(root, projects, || false, None, Some((target, entries)))
}

// Collect category sizes during the project walk. WalkDir visits a complete
// subtree before its siblings, so dependencies inside dependencies count once.
fn scan_project(
    root: &Path,
    projects: &HashMap<String, ProjectStorage>,
    cancelled: impl Fn() -> bool,
    mut cache: Option<&mut SizeCache>,
    mut plan: Option<(&Path, &mut Vec<removal::Entry>)>,
) -> ProjectSize {
    let mut collecting: Option<Collecting> = None;
    let mut files = FileSizes::default();
    let mut bytes = 0;
    let mut scan = ProjectSize::default();
    let mut folder_depth = None;
    let mut folder_files = FileSizes::default();
    #[cfg(unix)]
    let device = fs::metadata(root)
        .ok()
        .map(|m| std::os::unix::fs::MetadataExt::dev(&m));
    let mut entries = WalkDir::new(root)
        .follow_root_links(false)
        // On Windows we skip reparse directories ourselves. WalkDir's volume
        // filter could already have skipped one, making skip_current_dir pop its parent.
        .same_file_system(cfg!(unix))
        .into_iter();
    while let Some(entry) = entries.next() {
        if cancelled() {
            return ProjectSize::default();
        }
        let entry = match entry {
            Ok(entry) => entry,
            Err(err) if err.depth() == 0 => return ProjectSize::default(),
            Err(_) => {
                scan.partial = true;
                continue;
            }
        };
        let depth = entry.depth();
        if depth == 0 && !entry.file_type().is_dir() {
            return ProjectSize::default();
        }
        if folder_depth.is_some_and(|d| depth <= d) {
            folder_depth = None;
        }
        if collecting.as_ref().is_some_and(|part| depth <= part.depth) {
            if let Some(part) = collecting.take() {
                part.finish(&mut cache, &scan);
            }
        }
        #[cfg(windows)]
        if entry.file_type().is_dir() && entry.metadata().is_ok_and(|m| linked(&m)) {
            if let Some(f) = folder_depth.and_then(|_| scan.folders.last_mut()) {
                f.blocked = Some("Contains a junction or reparse point.");
            }
            entries.skip_current_dir();
            continue;
        }
        if depth > 0 && folder_depth.is_none() && entry.file_type().is_dir() {
            let kind = category(entry.path());
            if collecting.is_none()
                && cache.is_some()
                && (kind.is_some()
                    || matches!(
                        entry.file_name().to_str(),
                        Some("target" | ".git" | "dist" | "web-dist" | ".build" | "build")
                    ))
            {
                if let Some(tree) = cache.as_ref().and_then(|c| c.trees.get(entry.path())) {
                    bytes += tree.add_to(&mut files);
                    scan.folders.extend_from_slice(&tree.folders);
                    entries.skip_current_dir();
                    continue;
                }
                collecting = Some(Collecting {
                    path: entry.path().to_owned(),
                    depth,
                    first_folder: scan.folders.len(),
                    tree: TreeSize::default(),
                });
            }
            if let Some(kind) = kind {
                let blocked = if matches!(kind, Kind::Node | Kind::Composer) {
                    packages::check(root, entry.path(), projects).err()
                } else {
                    Some("Size only")
                };
                let parent = entry.path().parent().expect("non-root directory");
                let missing_lockfile = match kind {
                    Kind::Composer => !packages::regular(&parent.join("composer.lock")),
                    Kind::Node => !node::has_lockfile(parent),
                    _ => false,
                };
                scan.folders.push(Folder {
                    missing_lockfile,
                    has_links: false,
                    path: entry.path().to_owned(),
                    kind,
                    blocked,
                    bytes: 0,
                    // A missing lockfile changes the warning the user must see.
                    revision: u64::from(missing_lockfile),
                });
                folder_depth = Some(depth);
                folder_files = FileSizes::default();
            }
        }
        let mut folder = folder_depth.and_then(|_| scan.folders.last_mut());
        if let Some(f) = folder
            .as_mut()
            .filter(|f| matches!(f.kind, Kind::Node | Kind::Composer))
        {
            if [
                ".git",
                ".hg",
                ".svn",
                ".cargo",
                ".rustup",
                ".pnpm-store",
                "_cacache",
            ]
            .iter()
            .any(|name| entry.file_name().eq_ignore_ascii_case(name))
            {
                f.blocked = Some("Contains a repository or shared storage.");
            }
        }
        #[cfg(unix)]
        if !entry.file_type().is_file() && folder.is_none() {
            continue;
        }
        let metadata = entry.metadata();
        if let (Some(f), Ok(meta), Some(start)) = (folder.as_deref_mut(), &metadata, folder_depth) {
            if f.blocked.is_none() {
                f.has_links |= meta.is_symlink();
                let inventory = plan
                    .as_mut()
                    .filter(|(path, _)| *path == f.path)
                    .map(|(_, list)| &mut **list);
                match removal::record(entry.path(), depth - start, meta, inventory) {
                    // Directory iteration order can differ between scans.
                    Ok(digest) => f.revision ^= digest,
                    Err(_) => f.blocked = Some("A dependency is busy or could not be verified."),
                }
            }
        }
        match metadata {
            Ok(meta) if linked(&meta) => {
                #[cfg(windows)]
                if !meta.is_symlink() {
                    if let Some(f) = folder {
                        f.blocked = Some("Contains a junction or reparse point.");
                    }
                }
                if entry.file_type().is_dir() {
                    entries.skip_current_dir();
                }
            }
            #[cfg(unix)]
            Ok(meta) if Some(std::os::unix::fs::MetadataExt::dev(&meta)) != device => {
                if let Some(f) = folder {
                    f.blocked = Some("Contains a separate mount.");
                }
            }
            Ok(meta) if meta.is_file() => {
                bytes += files.bytes(&meta);
                if let Some(part) = collecting.as_mut() {
                    part.tree.record(&meta);
                }
                if let Some(f) = folder {
                    // A pnpm hard link may belong to multiple workspace installs.
                    f.bytes += folder_files.bytes(&meta);
                }
            }
            Ok(_) => {}
            Err(_) => {
                if entry.file_type().is_dir() {
                    entries.skip_current_dir();
                }
                scan.partial = true;
            }
        }
    }
    if let Some(part) = collecting {
        part.finish(&mut cache, &scan);
    }
    scan.bytes = Some(bytes);
    scan.folders
        .sort_by(|a, b| b.bytes.cmp(&a.bytes).then_with(|| a.path.cmp(&b.path)));
    scan
}

#[cfg(test)]
mod tests {
    use super::*;

    fn total(root: &Path) -> (Option<u64>, bool) {
        let scan = project_size(root, &HashMap::new(), || false);
        (scan.bytes, scan.partial)
    }

    #[test]
    fn measures_mixed_stacks_without_counting_nested_installs_twice() {
        let temp = tempfile::tempdir().unwrap();
        let root = dunce::canonicalize(temp.path()).unwrap();
        for name in [
            "frontend/package.json",
            "frontend/node_modules/package/node_modules/dep/index.js",
            "frontend/.next/cache/file",
            "composer.json",
            "vendor/lib/file",
            "venv/pyvenv.cfg",
            "docs/vendor/notes",
        ] {
            let path = root.join(name);
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(path, vec![1; 16384]).unwrap();
        }
        let scan = project_size(&root, &HashMap::new(), || false);
        assert_eq!(scan.folders.len(), 4);
        for kind in [Kind::Node, Kind::Next, Kind::Composer, Kind::Python] {
            let folder = scan.folders.iter().find(|f| f.kind == kind).unwrap();
            assert!(folder.bytes > 0 && folder.blocked.is_some());
        }
        let node = scan.folders.iter().find(|f| f.kind == Kind::Node).unwrap();
        assert_eq!(node.path, root.join("frontend/node_modules"));
        assert_eq!(Some(node.bytes), total(&node.path).0);
        assert!(scan.bytes.unwrap() > scan.folders.iter().map(|f| f.bytes).sum::<u64>());
    }

    #[test]
    fn counts_hidden_files_dependencies_and_unverified_builds_without_a_manifest() {
        let project = tempfile::tempdir().unwrap();
        let root = project.path();
        assert_eq!(total(root), (Some(0), false));
        let mut expected = 0;
        for file in [
            "src/app",
            ".git/index",
            "node_modules/lib/file",
            "target/app",
        ] {
            let path = root.join(file);
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(&path, vec![1; 16384]).unwrap();
            expected += FileSizes::default().bytes(&fs::metadata(path).unwrap());
        }
        assert!(expected > 0);
        assert_eq!(total(root), (Some(expected), false));
        assert_eq!(total(&root.join("missing")), (None, false));
    }

    #[cfg(unix)]
    #[test]
    fn each_workspace_shows_its_install_but_the_project_counts_shared_files_once() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path();
        let a = root.join("a/node_modules");
        let b = root.join("b/node_modules");
        fs::create_dir_all(&a).unwrap();
        fs::create_dir_all(&b).unwrap();
        fs::write(a.join("module"), vec![1; 16384]).unwrap();
        fs::hard_link(a.join("module"), b.join("module")).unwrap();
        let scan = project_size(root, &HashMap::new(), || false);
        assert_eq!(scan.folders.len(), 2);
        assert!(scan.bytes.unwrap() > 0);
        assert!(scan
            .folders
            .iter()
            .all(|folder| Some(folder.bytes) == scan.bytes));
    }

    #[cfg(unix)]
    #[test]
    fn counts_hard_links_once_and_ignores_links_to_shared_storage() {
        let project = tempfile::tempdir().unwrap();
        let shared = tempfile::tempdir().unwrap();
        let root = project.path();
        fs::write(root.join("file"), vec![1; 16384]).unwrap();
        let before = total(root);
        fs::hard_link(root.join("file"), root.join("copy")).unwrap();
        fs::write(shared.path().join("cache"), vec![1; 16384]).unwrap();
        std::os::unix::fs::symlink(shared.path(), root.join("target")).unwrap();
        assert_eq!(total(root), before);
    }
}
