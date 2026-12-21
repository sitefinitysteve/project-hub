pub mod hunk;
pub mod publish;
pub mod stats;
use base64::{engine::general_purpose::STANDARD, Engine};
use serde::{Deserialize, Serialize};
use std::{
    io::Read,
    path::{Path, PathBuf},
    process::{Command, Stdio},
};

pub const PREVIEW_LIMIT: u64 = 512 * 1024;

fn git_command(dir: &Path) -> Command {
    #[cfg(windows)]
    let mut cmd = Command::new("git.exe");
    #[cfg(not(windows))]
    let mut cmd = Command::new("/usr/bin/git");
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
    }
    for key in [
        "GIT_DIR",
        "GIT_INDEX_FILE",
        "GIT_WORK_TREE",
        "GIT_COMMON_DIR",
    ] {
        cmd.env_remove(key);
    }
    cmd.current_dir(dir)
        .args(["--no-pager", "--no-optional-locks", "--literal-pathspecs"])
        .env("LC_ALL", "C")
        .env("GIT_TERMINAL_PROMPT", "0")
        .stdin(Stdio::null());
    cmd
}

fn run_bytes(dir: &Path, args: &[&str], diff: bool) -> Result<(Vec<u8>, bool), String> {
    let mut child = git_command(dir)
        .args(args)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("Could not start Git in {}. {e}", dir.display()))?;
    fn collect(mut reader: impl Read, limit: u64, drain: bool) -> Vec<u8> {
        let mut bytes = vec![];
        let _ = reader.by_ref().take(limit + 1).read_to_end(&mut bytes);
        if drain {
            let _ = std::io::copy(&mut reader, &mut std::io::sink());
        }
        bytes
    }
    let stderr = child.stderr.take().unwrap();
    let errors = std::thread::spawn(move || collect(stderr, 8192, true));
    let limit = if diff {
        PREVIEW_LIMIT
    } else {
        16 * 1024 * 1024
    };
    let mut bytes = collect(child.stdout.take().unwrap(), limit, !diff);
    let truncated = bytes.len() > limit as usize;
    if diff && truncated {
        let _ = child.kill();
    }
    let status = child.wait().map_err(|e| e.to_string())?;
    let err = errors.join().unwrap_or_default();
    if !(status.success()
        || (diff && truncated)
        || (diff && status.code() == Some(1) && args.contains(&"--no-index")))
    {
        return Err(if err.is_empty() {
            status.to_string()
        } else {
            String::from_utf8_lossy(&err).trim().to_owned()
        });
    }
    if !diff && truncated {
        return Err("Too many changed paths to display".into());
    }
    bytes.truncate(limit as usize);
    Ok((bytes, truncated))
}

fn run(dir: &Path, args: &[&str], diff: bool) -> Result<(String, bool), String> {
    let (bytes, truncated) = run_bytes(dir, args, diff)?;
    let text = if diff {
        String::from_utf8_lossy(&bytes).into_owned()
    } else {
        String::from_utf8(bytes).map_err(|_| "Git returned a non-UTF-8 path")?
    };
    Ok((text, truncated))
}

pub(crate) fn tracks_folder(dir: &Path, name: &str) -> Result<bool, String> {
    run_bytes(dir, &["ls-files", "-z", "--", name], false).map(|(files, _)| !files.is_empty())
}

// A saved project may be a subfolder, or a linked worktree whose index and
// branch refs live outside the working directory.
pub(crate) fn watch_roots(path: &Path) -> Vec<PathBuf> {
    let mut roots = vec![path.to_owned()];
    if let Ok((data, _)) = run(
        path,
        &["rev-parse", "--show-toplevel", "--git-common-dir"],
        false,
    ) {
        for line in data.lines() {
            if let Ok(dir) = dunce::canonicalize(path.join(line)) {
                if dir.parent().is_some() && !roots.iter().any(|p| dir.starts_with(p)) {
                    roots.push(dir);
                }
            }
        }
    }
    roots
}

fn porcelain(path: &Path) -> Result<String, String> {
    run(
        path,
        &[
            "status",
            "--porcelain=v1",
            "-z",
            "--branch",
            "--untracked-files=all",
            "--",
            ".",
        ],
        false,
    )
    .map(|(data, _)| data)
}

// Porcelain paths are repository-relative even when the project is a subfolder.
fn scoped_status(path: &Path) -> Result<Option<(String, String)>, String> {
    std::thread::scope(|s| {
        let prefix_handle = s.spawn(|| match run(path, &["rev-parse", "--show-prefix"], false) {
            Ok((prefix, _)) => Ok(Some(
                prefix.strip_suffix('\n').unwrap_or(&prefix).to_owned(),
            )),
            Err(e) if e.starts_with("fatal: not a git repository") => Ok(None),
            Err(e) => Err(e),
        });
        let data_handle = s.spawn(|| porcelain(path));
        let Some(prefix) = prefix_handle
            .join()
            .map_err(|_| "Git prefix thread panicked")??
        else {
            return Ok(None);
        };
        let data = data_handle
            .join()
            .map_err(|_| "Git status thread panicked")??;
        Ok(Some((prefix, data)))
    })
}

#[tauri::command]
pub async fn explorer_status(path: PathBuf) -> Result<Option<(String, String, String)>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        std::thread::scope(|s| {
            let status_handle = s.spawn(|| scoped_status(&path));
            // Report ignored directories as a single entry, even for large dependency trees.
            let ignored_handle = s.spawn(|| {
                run(
                    &path,
                    &[
                        "ls-files",
                        "--others",
                        "--ignored",
                        "--exclude-standard",
                        "--directory",
                        "-z",
                        "--",
                        ".",
                    ],
                    false,
                )
                .map(|(paths, _)| paths)
                .unwrap_or_default()
            });
            let Some((prefix, data)) = status_handle
                .join()
                .map_err(|_| "Git status thread panicked")??
            else {
                return Ok(None);
            };
            let ignored = ignored_handle.join().unwrap_or_default();
            Ok(Some((prefix, data, ignored)))
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn status(path: PathBuf) -> Result<(String, String), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let root = run(&path, &["rev-parse", "--show-toplevel"], false)?
            .0
            .trim_end_matches(['\r', '\n'])
            .to_owned();
        let data = porcelain(Path::new(&root))?;
        Ok((root, data))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[derive(Deserialize)]
pub struct File {
    path: String,
    original: Option<String>,
    staged: bool,
    status: String,
}
impl File {
    fn paths(&self) -> Vec<&str> {
        self.original
            .as_deref()
            .filter(|_| self.status != "C")
            .into_iter()
            .chain([self.path.as_str()])
            .collect()
    }
}
#[derive(Serialize)]
pub struct Preview {
    text: String,
    truncated: bool,
    compact: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    images: Option<Result<Images, String>>,
}

#[derive(Serialize)]
struct Images {
    before: Option<String>,
    after: Option<String>,
}

fn preview(root: &Path, file: &File, full: bool) -> Result<Preview, String> {
    let mut args = vec![
        "diff",
        "--no-ext-diff",
        "--no-textconv",
        "--no-color",
        "--src-prefix=a/",
        "--dst-prefix=b/",
    ];
    args.push(if full {
        "--unified=100000000"
    } else {
        "--unified=3"
    });
    if file.status == "U" {
        args.extend(["--no-index", "--", "/dev/null", &file.path])
    } else {
        if file.staged {
            args.push("--cached")
        }
        args.push("--");
        args.extend(file.paths());
    }
    let (text, truncated) = run(root, &args, true)?;
    if full && truncated {
        let mut shorter = preview(root, file, false)?;
        shorter.compact = true;
        return Ok(shorter);
    }
    Ok(Preview {
        text,
        truncated,
        compact: false,
        images: image_mime(&file.path)
            .filter(|_| matches!(file.status.as_str(), "U" | "A" | "D" | "M" | "R" | "C"))
            .map(|_| image_diff(root, file)),
    })
}
#[tauri::command]
pub async fn diff(root: PathBuf, file: File, full: bool) -> Result<Preview, String> {
    tauri::async_runtime::spawn_blocking(move || preview(&root, &file, full))
        .await
        .map_err(|e| e.to_string())?
}

fn extension(path: &str) -> String {
    Path::new(path)
        .extension()
        .and_then(|ext| ext.to_str())
        .unwrap_or("")
        .to_ascii_lowercase()
}

fn image_mime(path: &str) -> Option<&'static str> {
    match extension(path).as_str() {
        "png" => Some("png"),
        "webp" => Some("webp"),
        "gif" => Some("gif"),
        "jpg" | "jpeg" => Some("jpeg"),
        "svg" => Some("svg+xml"),
        _ => None,
    }
}

#[derive(Clone, Copy)]
enum Version {
    Head,
    Index,
    WorkingTree,
}

impl File {
    fn versions(&self) -> (Version, Version) {
        if self.staged {
            (Version::Head, Version::Index)
        } else {
            (Version::Index, Version::WorkingTree)
        }
    }
}

fn preview_bytes(root: &Path, path: &str, version: Version) -> Result<Vec<u8>, String> {
    let relative = Path::new(path);
    if !relative
        .components()
        .all(|c| matches!(c, std::path::Component::Normal(_)))
    {
        return Err("Expected a path within the repository".into());
    }
    let (bytes, truncated) = match version {
        Version::Head | Version::Index => {
            let revision = if matches!(version, Version::Head) {
                "HEAD"
            } else {
                ""
            };
            run_bytes(
                root,
                &["cat-file", "blob", &format!("{revision}:./{path}")],
                true,
            )?
        }
        Version::WorkingTree => {
            let root = root.canonicalize().map_err(|e| e.to_string())?;
            let target = root
                .join(relative)
                .canonicalize()
                .map_err(|e| e.to_string())?;
            if !target.starts_with(&root) || !target.is_file() {
                return Err("Expected a file within the repository".into());
            }
            let mut buf = vec![];
            std::fs::File::open(target)
                .and_then(|f| f.take(PREVIEW_LIMIT + 1).read_to_end(&mut buf))
                .map_err(|e| e.to_string())?;
            let truncated = buf.len() > PREVIEW_LIMIT as usize;
            (buf, truncated)
        }
    };
    if truncated {
        return Err("File exceeds the 512 KiB preview limit.".into());
    }
    Ok(bytes)
}

fn image_url(root: &Path, path: &str, version: Version) -> Result<String, String> {
    let mime = image_mime(path).ok_or("Unsupported image format.")?;
    let bytes = preview_bytes(root, path, version)?;
    Ok(format!(
        "data:image/{mime};base64,{}",
        STANDARD.encode(bytes)
    ))
}

fn image_diff(root: &Path, file: &File) -> Result<Images, String> {
    let (before, after) = file.versions();
    let original = file.original.as_deref().unwrap_or(&file.path);
    Ok(Images {
        before: if matches!(file.status.as_str(), "U" | "A") {
            None
        } else {
            Some(image_url(root, original, before)?)
        },
        after: if file.status == "D" {
            None
        } else {
            Some(image_url(root, &file.path, after)?)
        },
    })
}

// Deleted files have only a before version. All other previews use the after version.
fn document(root: &Path, file: &File, image: Option<&str>) -> Result<String, String> {
    let (before, after) = file.versions();
    let version = if file.status == "D" { before } else { after };
    if let Some(path) = image {
        return image_url(root, path, version);
    }
    if !matches!(
        extension(&file.path).as_str(),
        "md" | "markdown" | "mdown" | "mkd"
    ) {
        return Err("Unsupported Markdown preview file".into());
    }
    let bytes = preview_bytes(root, &file.path, version)?;
    String::from_utf8(bytes).map_err(|_| "Markdown preview requires UTF-8 text.".into())
}

#[tauri::command]
pub async fn markdown(root: PathBuf, file: File, image: Option<String>) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || document(&root, &file, image.as_deref()))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn toggle(root: PathBuf, file: File) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        if file.status == "!" {
            return Err("Resolve conflicts before staging".into());
        }
        let mut args = if file.staged {
            vec!["reset", "-q", "--"]
        } else {
            vec!["add", "--"]
        };
        args.extend(file.paths());
        run(&root, &args, false).map(|_| ())
    })
    .await
    .map_err(|e| e.to_string())?
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn explorer_scopes_changes_to_the_open_folder() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path();
        assert!(scoped_status(root).unwrap().is_none());
        run(root, &["init", "-q"], false).unwrap();
        let project = root.join("app [1]");
        std::fs::create_dir(&project).unwrap();
        std::fs::write(root.join("other"), "outside").unwrap();
        std::fs::write(project.join("--file"), "inside").unwrap();
        let (prefix, status) = scoped_status(&project).unwrap().unwrap();
        assert_eq!(prefix, "app [1]/");
        assert!(status.contains("?? app [1]/--file\0"));
        assert!(!status.contains("other"));
    }

    #[test]
    fn markdown_uses_the_selected_git_version() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path();
        run(root, &["init", "-q"], false).unwrap();
        let mut file = File {
            path: "notes [1].MD".into(),
            original: None,
            staged: false,
            status: "U".into(),
        };
        let path = root.join(&file.path);
        std::fs::write(&path, "# Original").unwrap();
        assert_eq!(document(root, &file, None).unwrap(), "# Original");
        run(root, &["add", "--", &file.path], false).unwrap();
        run(
            root,
            &[
                "-c",
                "user.name=Test",
                "-c",
                "user.email=test@example.com",
                "-c",
                "commit.gpgsign=false",
                "commit",
                "-qm",
                "Initial",
            ],
            false,
        )
        .unwrap();
        std::fs::write(&path, "# Staged").unwrap();
        run(root, &["add", "--", &file.path], false).unwrap();
        std::fs::write(&path, "# Working").unwrap();
        file.status = "M".into();
        assert_eq!(document(root, &file, None).unwrap(), "# Working");
        assert!(document(root, &file, Some("../image.png")).is_err());
        file.staged = true;
        assert_eq!(document(root, &file, None).unwrap(), "# Staged");
        std::fs::remove_file(path).unwrap();
        file.status = "D".into();
        file.staged = false;
        assert_eq!(document(root, &file, None).unwrap(), "# Staged");
        run(root, &["add", "--", &file.path], false).unwrap();
        file.staged = true;
        assert_eq!(document(root, &file, None).unwrap(), "# Original");
    }

    #[test]
    fn image_diffs_follow_the_selected_git_versions_and_original_path() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path();
        let git = |args: &[&str]| run(root, args, false).unwrap();
        git(&["init", "-q"]);
        let mut file = File {
            path: "--photo [1].PNG".into(),
            original: None,
            staged: false,
            status: "U".into(),
        };
        let images = |file: &File| preview(root, file, false).unwrap().images.unwrap().unwrap();
        let url = |data: &[u8]| Some(format!("data:image/png;base64,{}", STANDARD.encode(data)));
        let old = b"\x89PNG\0original";
        let staged = b"\x89PNG\0staged";
        let working = b"\x89PNG\0working";
        let path = root.join(&file.path);
        std::fs::write(&path, old).unwrap();
        let added = images(&file);
        assert_eq!(added.before, None);
        assert_eq!(added.after, url(old));
        git(&["add", "--", &file.path]);
        std::fs::write(&path, staged).unwrap();
        file.staged = true;
        file.status = "A".into();
        assert_eq!(images(&file).after, url(old));
        git(&[
            "-c",
            "user.name=Test",
            "-c",
            "user.email=test@example.com",
            "-c",
            "commit.gpgsign=false",
            "commit",
            "-qm",
            "Initial",
        ]);
        git(&["add", "--", &file.path]);
        std::fs::write(&path, working).unwrap();
        file.status = "M".into();
        let pair = images(&file);
        assert_eq!(pair.before, url(old));
        assert_eq!(pair.after, url(staged));
        file.staged = false;
        let pair = images(&file);
        assert_eq!(pair.before, url(staged));
        assert_eq!(pair.after, url(working));

        std::fs::remove_file(&path).unwrap();
        file.status = "D".into();
        let deleted = images(&file);
        assert_eq!(deleted.before, url(staged));
        assert_eq!(deleted.after, None);
        git(&["add", "--", &file.path]);
        file.staged = true;
        assert_eq!(images(&file).before, url(old));

        file.original = Some(file.path);
        file.path = "new.png".into();
        file.status = "R".into();
        std::fs::write(root.join(&file.path), old).unwrap();
        git(&["add", "--", &file.path]);
        let renamed = images(&file);
        assert_eq!(renamed.before, url(old));
        assert_eq!(renamed.after, url(old));
    }

    #[test]
    fn image_previews_stay_in_the_repository_and_respect_the_limit() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path();
        run(root, &["init", "-q"], false).unwrap();
        let file = File {
            path: "large.png".into(),
            original: None,
            staged: false,
            status: "U".into(),
        };
        std::fs::write(root.join(&file.path), vec![0; PREVIEW_LIMIT as usize + 1]).unwrap();
        let diff = preview(root, &file, false).unwrap();
        assert!(diff.text.contains("Binary files"));
        assert!(diff.images.unwrap().err().unwrap().contains("512 KiB"));
        run(root, &["add", "--", &file.path], false).unwrap();
        assert!(image_url(root, &file.path, Version::Index).is_err());
        assert!(image_url(root, "../outside.png", Version::WorkingTree).is_err());
        #[cfg(unix)]
        {
            let outside = tempfile::tempdir().unwrap();
            std::fs::write(outside.path().join("image.png"), "outside").unwrap();
            std::os::unix::fs::symlink(outside.path(), root.join("link")).unwrap();
            assert!(image_url(root, "link/image.png", Version::WorkingTree).is_err());
        }
    }

    #[test]
    fn staged_and_working_tree() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path();
        run(root, &["init", "-q"], false).unwrap();
        let path = "--file [1].ts";
        let mut file = File {
            path: path.into(),
            original: None,
            staged: false,
            status: "U".into(),
        };
        std::fs::write(root.join(path), "first\na\nb\nc\nd\nend\n").unwrap();
        assert!(preview(root, &file, false).unwrap().text.contains("+first"));
        tauri::async_runtime::block_on(toggle(root.into(), file)).unwrap();
        file = File {
            path: path.into(),
            original: None,
            staged: true,
            status: "A".into(),
        };
        std::fs::write(root.join(path), "first\na\nb\nc\nd\nchanged\n").unwrap();
        assert!(preview(root, &file, false).unwrap().text.contains("+end"));
        file.staged = false;
        file.status = "M".into();
        let small = preview(root, &file, false).unwrap().text;
        assert!(small.contains("+changed") && !small.contains("first"));
        assert!(preview(root, &file, true).unwrap().text.contains("first"));
        file.staged = true;
        tauri::async_runtime::block_on(toggle(root.into(), file)).unwrap();
        assert!(run(root, &["status", "--short"], false)
            .unwrap()
            .0
            .starts_with("??"));
    }
}
