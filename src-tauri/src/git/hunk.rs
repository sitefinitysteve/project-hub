use super::{git_command, preview, File};
use std::{
    io::Write,
    path::{Path, PathBuf},
    process::Stdio,
};

#[tauri::command]
pub async fn toggle_hunk(
    root: PathBuf,
    file: File,
    expected: String,
    index: usize,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || apply(&root, &file, &expected, index))
        .await
        .map_err(|e| e.to_string())?
}

fn apply(root: &Path, file: &File, expected: &str, index: usize) -> Result<(), String> {
    if file.status != "M" || file.original.is_some() || file.path.is_empty() {
        return Err("Stage this change as a whole file.".into());
    }
    // Only apply a hunk from Git's current output. A watcher may not yet have
    // delivered a change to the file, index or branch since the preview.
    let current = preview(root, file, false)?;
    let text = current.text;
    if current.truncated || text != expected || text.contains('\u{fffd}') {
        return Err("The diff changed or is incomplete. Review it again.".into());
    }
    let mut starts = text.match_indices("\n@@ ").map(|(i, _)| i + 1).peekable();
    let invalid = || "This hunk cannot be staged separately.".to_string();
    let header = &text[..*starts.peek().ok_or_else(invalid)?];
    if !header.starts_with("diff --git ")
        || text.contains("\ndiff ")
        || !header.lines().any(|line| {
            line.starts_with("index ") && (line.ends_with(" 100644") || line.ends_with(" 100755"))
        })
    {
        return Err(invalid());
    }
    let start = starts.nth(index).ok_or_else(invalid)?;
    let end = starts.next().unwrap_or(text.len());
    // Git applies at the destination line number. Earlier hunks can shift that
    // number, so anchor both sides to the index when applying just this hunk.
    // Otherwise repeated context can match at the wrong location.
    let (spec, body) = text[start..end].split_once('\n').ok_or_else(invalid)?;
    let mut parts = spec.split_whitespace();
    let old = parts
        .nth(1)
        .and_then(|s| s.strip_prefix('-'))
        .ok_or_else(invalid)?;
    let new = parts
        .next()
        .and_then(|s| s.strip_prefix('+'))
        .ok_or_else(invalid)?;
    let (old_start, old_count) = old.split_once(',').unwrap_or((old, "1"));
    let (new_start, new_count) = new.split_once(',').unwrap_or((new, "1"));
    let line = if file.staged { new_start } else { old_start };
    let patch = format!("{header}@@ -{line},{old_count} +{line},{new_count} @@\n{body}");
    let mut command = git_command(root);
    command.args(["apply", "--cached", "--whitespace=nowarn"]);
    if file.staged {
        command.arg("--reverse");
    }
    let mut child = command
        .arg("-")
        .stdin(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| e.to_string())?;
    let mut input = child.stdin.take().unwrap();
    let written = input.write_all(patch.as_bytes());
    drop(input);
    let output = child.wait_with_output().map_err(|e| e.to_string())?;
    if !output.status.success() {
        return Err(String::from_utf8_lossy(&output.stderr).trim().to_string());
    }
    written.map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::git::run;

    fn setup(root: &Path, original: &str) -> File {
        let git = |args: &[&str]| run(root, args, false).unwrap().0;
        git(&["init", "-q"]);
        let file = File {
            path: "--test [1].ts".into(),
            original: None,
            status: "M".into(),
            staged: false,
        };
        std::fs::write(root.join(&file.path), original).unwrap();
        git(&["add", "--", &file.path]);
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
        file
    }

    fn indexed(root: &Path) -> String {
        run(root, &["show", ":--test [1].ts"], false).unwrap().0
    }

    #[test]
    fn repeated_context_uses_the_index_position_in_both_directions() {
        let original = format!("start\n{}end\n", "line\n".repeat(60));
        let second = format!(
            "start\n{}second\n{}end\n",
            "line\n".repeat(29),
            "line\n".repeat(30)
        );
        let edited = second.replace("start", "start\nadded\nadded");
        for staged in [false, true] {
            let repo = tempfile::tempdir().unwrap();
            let root = repo.path();
            let mut file = setup(root, if staged { &edited } else { &original });
            file.staged = staged;
            let path = root.join(&file.path);
            if staged {
                std::fs::write(&path, &original).unwrap();
                run(root, &["add", "--", &file.path], false).unwrap();
            } else {
                std::fs::write(&path, &edited).unwrap();
            }
            let expected = preview(root, &file, false).unwrap().text;
            apply(root, &file, &expected, 1).unwrap();
            assert_eq!(indexed(root), second);
        }
    }

    #[test]
    fn stages_and_unstages_one_literal_hunk_without_touching_the_worktree() {
        let repo = tempfile::tempdir().unwrap();
        let root = repo.path();
        let original = "first\n1\n2\n3\n4\n5\n6\n7\n8\nlast\n";
        let mut file = setup(root, original);
        let path = root.join(&file.path);
        let edited = original
            .replace("first", "one\ntwo")
            .replace("last\n", "three");
        std::fs::write(&path, &edited).unwrap();
        let diff = preview(root, &file, false).unwrap().text;
        assert!(apply(root, &file, &diff, 2).is_err());
        apply(root, &file, &diff, 1).unwrap();
        assert!(apply(root, &file, &diff, 0).is_err());
        assert_eq!(indexed(root), original.replace("last\n", "three"));
        let first = preview(root, &file, false).unwrap().text;
        apply(root, &file, &first, 0).unwrap();
        assert_eq!(indexed(root), edited);
        file.staged = true;
        let staged = preview(root, &file, false).unwrap().text;
        apply(root, &file, &staged, 0).unwrap();
        assert_eq!(indexed(root), original.replace("last\n", "three"));
        assert_eq!(std::fs::read_to_string(path).unwrap(), edited);
    }
}
