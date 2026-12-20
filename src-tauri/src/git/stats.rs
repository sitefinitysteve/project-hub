use super::run;
use serde::Serialize;
use std::{
    collections::HashMap,
    fs,
    io::Read,
    path::{Component, Path, PathBuf},
};

#[derive(Debug, PartialEq, Serialize)]
pub struct Lines {
    added: u64,
    removed: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    version: Option<String>,
}

// Keys match Change.key. A null value is binary, an absent key has no usable count.
type Stats = HashMap<String, Option<Lines>>;

fn stamp(meta: &fs::Metadata) -> Option<String> {
    let time = meta
        .modified()
        .ok()?
        .duration_since(std::time::UNIX_EPOCH)
        .ok()?;
    Some(format!("{}:{}", meta.len(), time.as_nanos()))
}

fn tracked(root: &Path, staged: bool, versions: bool, stats: &mut Stats) -> Result<(), String> {
    let mut args = vec![
        "diff",
        "--numstat",
        "-z",
        "--no-ext-diff",
        "--no-textconv",
        "--no-color",
    ];
    if versions {
        args.extend(["--raw", "--no-abbrev"]);
    }
    if staged {
        args.push("--cached");
    }
    let data = run(root, &args, false)?.0;
    let prefix = if staged { '+' } else { '-' };
    let mut records = data.split_terminator('\0');
    // With --raw, Git emits object IDs before the numstat records. Use those
    // for the index and include filesystem metadata for the working copy.
    let mut revisions = HashMap::new();
    while let Some(record) = records.next() {
        if versions && record.starts_with(':') {
            let Some(status) = record.split_whitespace().last() else {
                continue;
            };
            let Some(path) = records.nth(usize::from(status.starts_with(['R', 'C']))) else {
                break;
            };
            let mut version = record.to_owned();
            if !staged && status != "D" {
                let Ok(meta) = fs::symlink_metadata(root.join(path)) else {
                    continue;
                };
                let Some(stamp) = stamp(&meta) else { continue };
                version.push_str(&stamp);
            }
            revisions.insert(path, version);
            continue;
        }
        let mut fields = record.splitn(3, '\t');
        let (Some(added), Some(removed), Some(path)) =
            (fields.next(), fields.next(), fields.next())
        else {
            continue;
        };
        // With -z a rename or copy has an empty path followed by the old and new paths.
        let path = if path.is_empty() {
            let Some(new) = records.nth(1) else { break };
            new
        } else {
            path
        };
        let lines = match (added, removed) {
            ("-", "-") => None,
            _ => {
                let (Ok(added), Ok(removed)) = (added.parse(), removed.parse()) else {
                    continue;
                };
                Some(Lines {
                    added,
                    removed,
                    version: revisions.remove(path),
                })
            }
        };
        stats.insert(format!("{prefix}{path}"), lines);
    }
    Ok(())
}

// Git omits untracked files from --numstat. Bound the work on each refresh and
// avoid launching a separate Git process for every new file.
fn untracked(root: &Path, paths: Vec<String>, versions: bool, stats: &mut Stats) {
    let Ok(root) = dunce::canonicalize(root) else {
        return;
    };
    let mut budget = 16 * 1024 * 1024;
    let mut bytes = Vec::new();
    for name in paths.into_iter().take(1024) {
        let relative = Path::new(&name);
        if !relative
            .components()
            .all(|part| matches!(part, Component::Normal(_)))
        {
            continue;
        }
        let path = root.join(relative);
        let Ok(meta) = fs::symlink_metadata(&path) else {
            continue;
        };
        if !meta.is_file()
            || meta.len() > budget
            || !dunce::canonicalize(&path).is_ok_and(|p| p.starts_with(&root))
        {
            continue;
        }
        let Ok(mut file) = fs::File::open(path) else {
            continue;
        };
        // Inspect the first 8 KiB before reading the rest so untracked binaries short-circuit.
        bytes.clear();
        let probe_len = meta.len().min(8000);
        if file
            .by_ref()
            .take(probe_len)
            .read_to_end(&mut bytes)
            .is_err()
        {
            continue;
        }
        if bytes.contains(&0) {
            stats.insert(format!("-{name}"), None);
            continue;
        }
        let remaining = meta.len().saturating_sub(bytes.len() as u64);
        if remaining > 0 && file.take(remaining + 1).read_to_end(&mut bytes).is_err() {
            continue;
        }
        budget -= meta.len();
        if bytes.len() as u64 != meta.len() {
            continue;
        }
        let lines = Some(Lines {
            added: bytes.iter().filter(|&&b| b == b'\n').count() as u64
                + u64::from(!bytes.is_empty() && !bytes.ends_with(b"\n")),
            removed: 0,
            version: if versions { stamp(&meta) } else { None },
        });
        stats.insert(format!("-{name}"), lines);
    }
}

#[tauri::command]
pub async fn line_stats(
    root: PathBuf,
    staged: bool,
    working: bool,
    new_files: Vec<String>,
    versions: Option<bool>,
) -> Result<Stats, String> {
    let versions = versions.unwrap_or_default();
    tauri::async_runtime::spawn_blocking(move || {
        std::thread::scope(|s| {
            let staged_handle = staged.then(|| {
                let root = &root;
                s.spawn(move || {
                    let mut map = Stats::new();
                    tracked(root, true, versions, &mut map)?;
                    Ok::<_, String>(map)
                })
            });
            let working_handle = working.then(|| {
                let root = &root;
                s.spawn(move || {
                    let mut map = Stats::new();
                    tracked(root, false, versions, &mut map)?;
                    Ok::<_, String>(map)
                })
            });
            let mut stats = Stats::new();
            if !new_files.is_empty() {
                untracked(&root, new_files, versions, &mut stats);
            }
            if let Some(handle) = staged_handle {
                stats.extend(handle.join().map_err(|_| "Git stats thread panicked")??);
            }
            if let Some(handle) = working_handle {
                stats.extend(handle.join().map_err(|_| "Git stats thread panicked")??);
            }
            Ok(stats)
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn counts_staged_and_working_edits_separately_across_a_rename() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path();
        let git = |args: &[&str]| run(root, args, false).unwrap();
        git(&["init", "-q"]);
        let old = root.join("first name");
        fs::write(&old, "one\ntwo\nthree\nfour\nfive\n").unwrap();
        fs::write(root.join("deleted"), "remove\nme").unwrap();
        git(&["add", "--", "."]);
        git(&[
            "-c",
            "user.name=Test",
            "-c",
            "user.email=test@example.com",
            "-c",
            "commit.gpgsign=false",
            "commit",
            "-qm",
            "Base",
        ]);
        let name = if cfg!(windows) {
            "--new [name]"
        } else {
            "--new\t[name]\n"
        };
        let new = root.join(name);
        fs::rename(old, &new).unwrap();
        fs::write(&new, "one\ntwo\nthree\nfour\nfive\nsix\n").unwrap();
        fs::write(root.join("image"), [0, 1, 2]).unwrap();
        git(&["add", "--", "."]);
        fs::write(new, "one\ntwo\nthree\nfour\nchanged\n").unwrap();
        fs::remove_file(root.join("deleted")).unwrap();
        let stats =
            tauri::async_runtime::block_on(line_stats(root.into(), true, true, vec![], None))
                .unwrap();
        assert_eq!(
            stats[&format!("+{name}")],
            Some(Lines {
                added: 1,
                removed: 0,
                version: None,
            })
        );
        assert_eq!(
            stats[&format!("-{name}")],
            Some(Lines {
                added: 1,
                removed: 2,
                version: None,
            })
        );
        assert_eq!(
            stats["-deleted"],
            Some(Lines {
                added: 0,
                removed: 2,
                version: None,
            })
        );
        assert_eq!(stats["+image"], None);
        assert_eq!(stats.len(), 4);
        let with_versions = || {
            tauri::async_runtime::block_on(line_stats(root.into(), true, true, vec![], Some(true)))
                .unwrap()
        };
        let before = with_versions();
        assert_eq!(before.len(), 4);
        assert!(before[&format!("+{name}")]
            .as_ref()
            .unwrap()
            .version
            .is_some());
        fs::write(root.join(name), "one\ntwo\nthree\nfour\nchanged again\n").unwrap();
        let after = with_versions();
        assert_eq!(before[&format!("+{name}")], after[&format!("+{name}")]);
        assert_ne!(before[&format!("-{name}")], after[&format!("-{name}")]);
    }

    #[test]
    fn counts_untracked_text_without_following_links_or_reading_oversized_files() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().join("repo");
        fs::create_dir(&root).unwrap();
        fs::write(temp.path().join("outside"), "outside").unwrap();
        fs::write(root.join("new"), "a\r\nb").unwrap();
        fs::write(root.join("empty"), "").unwrap();
        fs::write(root.join("binary"), b"a\0b").unwrap();
        fs::File::create(root.join("large"))
            .unwrap()
            .set_len(17 * 1024 * 1024)
            .unwrap();
        #[cfg(unix)]
        std::os::unix::fs::symlink("../outside", root.join("link")).unwrap();
        let names = ["new", "empty", "binary", "large", "../outside", "link"];
        let mut stats = Stats::new();
        untracked(&root, names.map(str::to_owned).into(), false, &mut stats);
        assert_eq!(
            stats["-new"],
            Some(Lines {
                added: 2,
                removed: 0,
                version: None,
            })
        );
        assert_eq!(
            stats["-empty"],
            Some(Lines {
                added: 0,
                removed: 0,
                version: None,
            })
        );
        assert_eq!(stats["-binary"], None);
        assert_eq!(stats.len(), 3);
    }
}
