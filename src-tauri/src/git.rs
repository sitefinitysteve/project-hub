pub mod stats;
use base64::{engine::general_purpose::STANDARD, Engine};
use serde::{Deserialize, Serialize};
use std::{
    io::{BufReader, Read},
    path::{Path, PathBuf},
    process::{Command, Stdio},
};

pub const PREVIEW_LIMIT: u64 = 512 * 1024;

fn run_bytes(dir: &Path, args: &[&str], diff: bool) -> Result<(Vec<u8>, bool), String> {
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
    let mut child = cmd
        .current_dir(dir)
        .args(["--no-pager", "--no-optional-locks", "--literal-pathspecs"])
        .args(args)
        .env("LC_ALL", "C")
        .env("GIT_TERMINAL_PROMPT", "0")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("Could not start Git in {}. {e}", dir.display()))?;
    // Drain both pipes even when a preview exceeds its display budget.
    fn collect(reader: impl Read, limit: u64) -> Vec<u8> {
        let mut bytes = vec![];
        let mut input = BufReader::new(reader);
        let _ = input.by_ref().take(limit + 1).read_to_end(&mut bytes);
        let _ = std::io::copy(&mut input, &mut std::io::sink());
        bytes
    }
    let stderr = child.stderr.take().unwrap();
    let errors = std::thread::spawn(move || collect(stderr, 8192));
    let limit = if diff {
        PREVIEW_LIMIT
    } else {
        16 * 1024 * 1024
    };
    let mut bytes = collect(child.stdout.take().unwrap(), limit);
    let status = child.wait().map_err(|e| e.to_string())?;
    let err = errors.join().unwrap_or_default();
    if !(status.success() || (diff && status.code() == Some(1) && args.contains(&"--no-index"))) {
        return Err(if err.is_empty() {
            status.to_string()
        } else {
            String::from_utf8_lossy(&err).trim().to_owned()
        });
    }
    let truncated = bytes.len() > limit as usize;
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
    let prefix = match run(path, &["rev-parse", "--show-prefix"], false) {
        Ok((prefix, _)) => prefix.strip_suffix('\n').unwrap_or(&prefix).to_owned(),
        Err(e) if e.starts_with("fatal: not a git repository") => return Ok(None),
        Err(e) => return Err(e),
    };
    Ok(Some((prefix, porcelain(path)?)))
}

#[tauri::command]
pub async fn explorer_status(path: PathBuf) -> Result<Option<(String, String)>, String> {
    tauri::async_runtime::spawn_blocking(move || scoped_status(&path))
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
    })
}
#[tauri::command]
pub async fn diff(root: PathBuf, file: File, full: bool) -> Result<Preview, String> {
    tauri::async_runtime::spawn_blocking(move || preview(&root, &file, full))
        .await
        .map_err(|e| e.to_string())?
}
// Deleted files have only a before version. All other previews use the after version.
fn document(root: &Path, file: &File, image: Option<&str>) -> Result<String, String> {
    let path = image.unwrap_or(&file.path);
    let relative = Path::new(path);
    if !relative
        .components()
        .all(|c| matches!(c, std::path::Component::Normal(_)))
    {
        return Err("Expected a path within the repository".into());
    }
    let extension = relative
        .extension()
        .and_then(|ext| ext.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    let mime = match (image, extension.as_str()) {
        (None, "md" | "markdown" | "mdown" | "mkd") => None,
        (Some(_), "png" | "webp" | "gif") => Some(extension.as_str()),
        (Some(_), "jpg" | "jpeg") => Some("jpeg"),
        (Some(_), "svg") => Some("svg+xml"),
        _ => return Err("Unsupported Markdown preview file".into()),
    };
    let deleted = file.status == "D";
    let (bytes, truncated) = if file.staged || deleted {
        let revision = if file.staged && deleted { "HEAD" } else { "" };
        run_bytes(
            root,
            &["cat-file", "blob", &format!("{revision}:./{path}")],
            true,
        )?
    } else {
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
    };
    if truncated {
        return Err("File exceeds 512 KiB. Use Diff to review changed sections.".into());
    }
    if let Some(mime) = mime {
        return Ok(format!(
            "data:image/{mime};base64,{}",
            STANDARD.encode(bytes)
        ));
    }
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
