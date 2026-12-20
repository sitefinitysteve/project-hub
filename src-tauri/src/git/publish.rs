use super::{porcelain, run, run_bytes};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

#[derive(Serialize, Deserialize, Debug, PartialEq)]
pub struct Target {
    remote: String,
    publish: bool,
}

fn check_branch(root: &Path, expected: &str) -> Result<(), String> {
    let branch = run(root, &["symbolic-ref", "--quiet", "HEAD"], false)
        .map_err(|_| "Check out a branch first.")?
        .0;
    if branch.trim_end() != format!("refs/heads/{expected}") {
        return Err("The current branch changed. Review the changes and try again.".into());
    }
    Ok(())
}

fn target(root: &Path, branch: &str) -> Result<Target, String> {
    let name = format!("refs/heads/{branch}");
    let tracking = run(
        root,
        &[
            "for-each-ref",
            "--count=1",
            "--format=%(refname)%00%(upstream:remotename)%00%(upstream:remoteref)",
            "--",
            &name,
        ],
        false,
    )?
    .0;
    let mut fields = tracking.trim_end().split('\0');
    if fields.next() == Some(name.as_str()) {
        if let (Some(remote), Some(destination)) = (fields.next(), fields.next()) {
            if !remote.is_empty() {
                if remote == "." || destination != name {
                    return Err(
                        "Set a same-name remote upstream before pushing this branch.".into(),
                    );
                }
                return Ok(Target {
                    remote: remote.into(),
                    publish: false,
                });
            }
        }
    }
    let remotes = run(root, &["remote"], false)?.0;
    let mut names = remotes.lines();
    let remote = names
        .next()
        .ok_or("Add a Git remote to push this branch.")?;
    if names.next().is_some() {
        return Err("Multiple remotes. Set an upstream for this branch in Git first.".into());
    }
    Ok(Target {
        remote: remote.into(),
        publish: true,
    })
}

#[tauri::command]
pub async fn push_target(root: PathBuf, branch: String) -> Result<Target, String> {
    tauri::async_runtime::spawn_blocking(move || target(&root, &branch))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn stage_all(root: PathBuf, unstage: bool) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        if !run_bytes(&root, &["ls-files", "--unmerged", "-z"], false)?
            .0
            .is_empty()
        {
            return Err("Resolve conflicts before changing the index.".into());
        }
        let args = if unstage {
            ["reset", "-q", "--", "."]
        } else {
            ["add", "-A", "--", "."]
        };
        run_bytes(&root, &args, false).map(|_| ())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn commit(
    root: PathBuf,
    branch: String,
    message: String,
    stage_all_status: Option<String>,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        if message.trim().is_empty() {
            return Err("Enter a commit message.".into());
        }
        check_branch(&root, &branch)?;
        let staged = run_bytes(
            &root,
            &["diff", "--cached", "--name-only", "-z", "--"],
            false,
        )?
        .0;
        if let Some(expected) = stage_all_status {
            // Another Git client may have staged a selection while the dialog was open.
            if !staged.is_empty() || porcelain(&root)? != expected {
                return Err(
                    "The file list or staging changed. Review the changes and try again.".into(),
                );
            }
            run_bytes(&root, &["add", "-A", "--", "."], false)?;
            check_branch(&root, &branch)?;
        } else if staged.is_empty() {
            return Err("No staged changes remain. Review the changes and try again.".into());
        }
        // No pathspec or -a: a partially staged file must commit exactly its index version.
        run_bytes(&root, &["commit", "--quiet", "-m", &message], false).map(|_| ())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn push(root: PathBuf, branch: String, destination: Target) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        check_branch(&root, &branch)?;
        if target(&root, &branch)? != destination {
            return Err("The push destination changed. Review it and try again.".into());
        }
        // An explicit refspec avoids pushing other branches via push.default or remote.*.push.
        let spec = format!("refs/heads/{branch}:refs/heads/{branch}");
        let mut args = vec!["push", "--no-follow-tags"];
        if destination.publish {
            args.push("--set-upstream");
        }
        args.extend(["--", &destination.remote, &spec]);
        run_bytes(&root, &args, false).map(|_| ())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use tauri::async_runtime::block_on;

    fn repo() -> tempfile::TempDir {
        let dir = tempfile::tempdir().unwrap();
        for args in [
            vec!["init", "-q", "-b", "topic"],
            vec!["config", "user.name", "Test"],
            vec!["config", "user.email", "test@example.com"],
            vec!["config", "commit.gpgsign", "false"],
            vec!["config", "core.hooksPath", ".git/test-hooks"],
        ] {
            run(dir.path(), &args, false).unwrap();
        }
        dir
    }

    #[test]
    fn commit_keeps_unstaged_edits_and_literal_message() {
        let dir = repo();
        let root = dir.path();
        let path = root.join("--file [1]");
        std::fs::write(&path, "staged").unwrap();
        block_on(stage_all(root.into(), false)).unwrap();
        std::fs::write(&path, "unstaged").unwrap();
        let save = |m: &str| block_on(commit(root.into(), "topic".into(), m.into(), None));
        assert!(save("  ").is_err());
        assert!(block_on(commit(
            root.into(),
            "other".into(),
            "Wrong branch".into(),
            None
        ))
        .is_err());
        let msg = "--amend 'test'\n\nMore details ✓";
        save(msg).unwrap();
        assert_eq!(
            run(root, &["log", "-1", "--format=%B"], false)
                .unwrap()
                .0
                .trim(),
            msg
        );
        assert_eq!(
            run(root, &["show", "HEAD:--file [1]"], false).unwrap().0,
            "staged"
        );
        assert_eq!(std::fs::read_to_string(path).unwrap(), "unstaged");
        block_on(stage_all(root.into(), false)).unwrap();
        block_on(stage_all(root.into(), true)).unwrap();
        assert!(save("Nothing staged").is_err());
    }

    #[test]
    fn commit_all_rechecks_the_confirmed_list_and_respects_external_staging() {
        let dir = repo();
        let root = dir.path();
        let save = |status| {
            block_on(commit(
                root.into(),
                "topic".into(),
                "All".into(),
                Some(status),
            ))
        };
        std::fs::write(root.join("--new [1]"), "first").unwrap();
        let before = porcelain(root).unwrap();
        std::fs::write(root.join("other"), "second").unwrap();
        assert!(save(before).is_err());
        assert!(run(root, &["ls-files"], false).unwrap().0.is_empty());
        save(porcelain(root).unwrap()).unwrap();
        assert_eq!(
            run(root, &["ls-files"], false).unwrap().0,
            "--new [1]\nother\n"
        );
        std::fs::remove_file(root.join("other")).unwrap();
        std::fs::write(root.join("--new [1]"), "updated").unwrap();
        let before = porcelain(root).unwrap();
        run(root, &["add", "--", "other"], false).unwrap();
        let staged = porcelain(root).unwrap();
        assert!(save(before).is_err());
        assert!(save(staged.clone()).is_err());
        assert_eq!(porcelain(root).unwrap(), staged);
        block_on(stage_all(root.into(), true)).unwrap();
        save(porcelain(root).unwrap()).unwrap();
        assert_eq!(run(root, &["ls-files"], false).unwrap().0, "--new [1]\n");
        assert_eq!(
            run(root, &["show", "HEAD:--new [1]"], false).unwrap().0,
            "updated"
        );
    }

    #[test]
    fn publish_and_push_only_the_current_branch() {
        let dir = repo();
        let root = dir.path();
        let remote = tempfile::tempdir().unwrap();
        assert!(target(root, "topic").is_err());
        run(remote.path(), &["init", "--bare", "-q"], false).unwrap();
        run(
            root,
            &["remote", "add", "test", remote.path().to_str().unwrap()],
            false,
        )
        .unwrap();
        let save = |m: &str| {
            std::fs::write(root.join("file"), m).unwrap();
            block_on(stage_all(root.into(), false)).unwrap();
            block_on(commit(root.into(), "topic".into(), m.into(), None)).unwrap();
        };
        let send = |t| block_on(push(root.into(), "topic".into(), t));
        let first = target(root, "topic").unwrap();
        assert!(first.publish);
        save("First");
        run(root, &["branch", "private"], false).unwrap();
        run(root, &["config", "push.default", "matching"], false).unwrap();
        send(first).unwrap();
        let second = target(root, "topic").unwrap();
        assert!(!second.publish);
        save("Second");
        run(
            remote.path(),
            &["config", "receive.denyCurrentBranch", "refuse"],
            false,
        )
        .unwrap();
        run(
            remote.path(),
            &["config", "receive.hideRefs", "refs/heads/topic"],
            false,
        )
        .unwrap();
        assert!(send(second).is_err());
        run(
            remote.path(),
            &["config", "--unset", "receive.hideRefs"],
            false,
        )
        .unwrap();
        send(target(root, "topic").unwrap()).unwrap();
        assert_eq!(
            run(
                remote.path(),
                &["branch", "--format=%(refname:short)"],
                false
            )
            .unwrap()
            .0
            .trim(),
            "topic"
        );
        assert_eq!(
            run(remote.path(), &["show", "topic:file"], false)
                .unwrap()
                .0,
            "Second"
        );
    }
}
