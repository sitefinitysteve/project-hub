use crate::{git::PREVIEW_LIMIT, workspace};
use serde::Serialize;
use std::{
    collections::HashMap,
    fs,
    io::{Read, Write},
    path::{Component, Path, PathBuf},
};
use tauri::AppHandle;

fn project_root(app: AppHandle, id: &str) -> Result<PathBuf, String> {
    let project = workspace::read_projects(&app)?
        .into_iter()
        .find(|p| p.id == id)
        .ok_or("Project unavailable")?;
    dunce::canonicalize(project.path).map_err(|e| e.to_string())
}

fn resolve(root: &Path, relative: &str) -> Result<PathBuf, String> {
    let mut path = root.to_owned();
    for part in Path::new(relative).components() {
        let Component::Normal(name) = part else {
            return Err("Expected a path within the project.".into());
        };
        if name.eq_ignore_ascii_case(".git") {
            return Err("Git metadata is hidden.".into());
        }
        path.push(name);
        if fs::symlink_metadata(&path)
            .map_err(|e| e.to_string())?
            .file_type()
            .is_symlink()
        {
            return Err("Symbolic links are not followed.".into());
        }
    }
    let target = dunce::canonicalize(path).map_err(|e| e.to_string())?;
    if !target.starts_with(root) {
        return Err("Expected a path within the project.".into());
    }
    Ok(target)
}

#[derive(Serialize)]
pub struct Entry {
    name: String,
    folder: bool,
}

fn children(root: &Path, relative: &str) -> Result<Vec<Entry>, String> {
    let dir = resolve(root, relative)?;
    let mut entries = Vec::new();
    for item in fs::read_dir(dir).map_err(|e| e.to_string())? {
        let item = item.map_err(|e| e.to_string())?;
        let Ok(name) = item.file_name().into_string() else {
            continue;
        };
        if name.eq_ignore_ascii_case(".git") || name == ".DS_Store" {
            continue;
        }
        let Ok(kind) = item.file_type() else { continue };
        entries.push(Entry {
            name,
            folder: kind.is_dir(),
        });
    }
    Ok(entries)
}

type Folders = HashMap<String, Result<Vec<Entry>, String>>;

#[tauri::command]
pub async fn list_folders(
    app: AppHandle,
    id: String,
    folders: Vec<String>,
) -> Result<Folders, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let root = project_root(app, &id)?;
        if folders.len() <= 1 {
            return Ok(folders
                .into_iter()
                .map(|path| {
                    let result = children(&root, &path);
                    (path, result)
                })
                .collect());
        }
        let workers = std::thread::available_parallelism()
            .map(|n| n.get().min(8))
            .unwrap_or(4)
            .min(folders.len());
        let chunk_size = folders.len().div_ceil(workers);
        std::thread::scope(|s| {
            let handles: Vec<_> = folders
                .chunks(chunk_size)
                .map(|chunk| {
                    let root = &root;
                    s.spawn(move || {
                        chunk
                            .iter()
                            .map(|path| (path.clone(), children(root, path)))
                            .collect::<Vec<_>>()
                    })
                })
                .collect();
            let mut result = HashMap::with_capacity(folders.len());
            for handle in handles {
                if let Ok(items) = handle.join() {
                    result.extend(items);
                }
            }
            Ok(result)
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

fn preview(root: &Path, path: &str) -> Result<String, String> {
    read_file(&resolve(root, path)?)
}

fn read_file(file: &Path) -> Result<String, String> {
    let opened = fs::File::open(file).map_err(|e| e.to_string())?;
    let meta = opened.metadata().map_err(|e| e.to_string())?;
    if !meta.is_file() {
        return Err("Only regular files can be previewed.".into());
    }
    if meta.len() > PREVIEW_LIMIT {
        return Err("File exceeds the 512 KiB preview limit.".into());
    }
    let mut bytes = Vec::with_capacity(meta.len() as usize);
    opened
        .take(PREVIEW_LIMIT + 1)
        .read_to_end(&mut bytes)
        .map_err(|e| e.to_string())?;
    if bytes.len() as u64 > PREVIEW_LIMIT {
        return Err("File exceeds the 512 KiB preview limit.".into());
    }
    if bytes.contains(&0) {
        return Err("Binary file. No text preview available.".into());
    }
    String::from_utf8(bytes).map_err(|_| "Preview requires UTF-8 text.".into())
}

#[tauri::command]
pub async fn read_text(app: AppHandle, id: String, path: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || preview(&project_root(app, &id)?, &path))
        .await
        .map_err(|e| e.to_string())?
}

fn save_edit(root: &Path, path: &str, original: &str, text: &str) -> Result<(), String> {
    if text.len() as u64 > PREVIEW_LIMIT || text.as_bytes().contains(&0) {
        return Err("Save requires UTF-8 text up to 512 KiB without null characters.".into());
    }
    let target = resolve(root, path)?;
    let metadata = fs::metadata(&target).map_err(|e| e.to_string())?;
    if !metadata.is_file() || metadata.permissions().readonly() {
        return Err("Only writable, regular files can be edited.".into());
    }
    // A writable parent directory alone shouldn't grant edit access to a file.
    fs::OpenOptions::new()
        .write(true)
        .open(&target)
        .map_err(|e| e.to_string())?;
    // Write beside the original so a failed save leaves its contents intact.
    let mut temp = tempfile::NamedTempFile::new_in(target.parent().ok_or("Invalid file path")?)
        .map_err(|e| e.to_string())?;
    temp.write_all(text.as_bytes())
        .and_then(|_| temp.as_file().set_permissions(metadata.permissions()))
        .and_then(|_| temp.as_file().sync_all())
        .map_err(|e| e.to_string())?;
    // The watcher can miss an edit or still be waiting for its debounce timer.
    if resolve(root, path)? != target || read_file(&target)? != original {
        return Err("The file changed on disk. Your edits have not been saved.".into());
    }
    temp.persist(target).map_err(|e| e.error.to_string())?;
    Ok(())
}

#[tauri::command]
pub async fn save_text(
    app: AppHandle,
    id: String,
    path: String,
    original: String,
    text: String,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        save_edit(&project_root(app, &id)?, &path, &original, &text)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn lists_one_level_and_reads_only_local_text() {
        let temp = tempfile::tempdir().unwrap();
        let root = dunce::canonicalize(temp.path()).unwrap();
        fs::create_dir(root.join(".git")).unwrap();
        fs::create_dir(root.join(".agents")).unwrap();
        fs::write(root.join(".agents/--file [1]"), "text").unwrap();
        let entries = children(&root, "").unwrap();
        assert_eq!(entries.len(), 1);
        assert!(entries[0].folder);
        assert_eq!(entries[0].name, ".agents");
        assert_eq!(preview(&root, ".agents/--file [1]").unwrap(), "text");
        assert!(children(&root, "..").is_err());
        assert!(children(&root, ".git").is_err());
        assert!(preview(&root, &root.to_string_lossy()).is_err());
        fs::write(root.join("binary"), b"a\0b").unwrap();
        assert!(preview(&root, "binary").is_err());
        fs::write(root.join("large"), vec![b'a'; PREVIEW_LIMIT as usize + 1]).unwrap();
        assert!(preview(&root, "large").is_err());
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(root.parent().unwrap(), root.join("link")).unwrap();
            assert!(children(&root, "link").is_err());
        }
    }

    #[test]
    fn edits_existing_text_without_overwriting_external_changes() {
        let temp = tempfile::tempdir().unwrap();
        let root = dunce::canonicalize(temp.path()).unwrap();
        let path = "--file [1].ts";
        let file = root.join(path);
        fs::write(&file, "").unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&file, fs::Permissions::from_mode(0o750)).unwrap();
        }
        let updated = "\u{feff}café\r\n";
        save_edit(&root, path, "", updated).unwrap();
        assert_eq!(preview(&root, path).unwrap(), updated);
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(
                fs::metadata(&file).unwrap().permissions().mode() & 0o777,
                0o750
            );
        }
        fs::write(&file, "from disk").unwrap();
        assert!(save_edit(&root, path, updated, "stale edit").is_err());
        assert!(save_edit(&root, path, "from disk", "null\0byte").is_err());
        assert!(save_edit(
            &root,
            path,
            "from disk",
            &"a".repeat(PREVIEW_LIMIT as usize + 1)
        )
        .is_err());
        assert_eq!(preview(&root, path).unwrap(), "from disk");
        fs::remove_file(file).unwrap();
        assert!(save_edit(&root, path, "from disk", "draft").is_err());
        assert_eq!(fs::read_dir(&root).unwrap().count(), 0);
    }

    #[test]
    fn refuses_edits_outside_the_tree_and_to_non_text_files() {
        let temp = tempfile::tempdir().unwrap();
        let root = dunce::canonicalize(temp.path()).unwrap();
        fs::write(root.join(".git"), "metadata").unwrap();
        fs::write(root.join("binary"), b"a\0b").unwrap();
        assert!(save_edit(&root, ".git", "metadata", "draft").is_err());
        assert!(save_edit(&root, "../other", "", "draft").is_err());
        assert!(save_edit(&root, "binary", "a\0b", "draft").is_err());
        #[cfg(unix)]
        {
            fs::write(root.join("file"), "original").unwrap();
            std::os::unix::fs::symlink(root.join("file"), root.join("link")).unwrap();
            assert!(save_edit(&root, "link", "original", "draft").is_err());
            assert_eq!(preview(&root, "file").unwrap(), "original");
        }
    }
}
