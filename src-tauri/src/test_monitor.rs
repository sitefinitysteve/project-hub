mod parser;
use parser::{parse, plain, Phase, ResultSummary};
use serde::{Deserialize, Serialize};
use std::{
    fs::{self, File},
    io::{Read, Seek, SeekFrom},
    path::{Component, Path, PathBuf},
    sync::{Arc, Mutex},
    thread,
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tauri::{ipc::Channel, AppHandle, State};
use tauri_plugin_notification::NotificationExt;

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Markers {
    start: String,
    passed: String,
    failed: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Settings {
    path: String,
    only_active: bool,
    notifications: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    markers: Option<Markers>,
}

#[derive(Deserialize)]
pub struct Source {
    id: String,
    name: String,
    root: PathBuf,
    settings: Settings,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Update {
    project: String,
    #[serde(flatten)]
    result: ResultSummary,
    run: u64,
    modified: u64,
    output: String,
}

#[derive(Default)]
pub struct Monitor(Mutex<Option<Arc<()>>>);

#[derive(Default)]
struct Watch {
    stamp: Option<(SystemTime, u64)>,
    previous: Vec<u8>,
    // Absolute start of the current tail in raw bytes.
    tail_offset: u64,
    summary: ResultSummary,
    parsed: usize,
    run: u64,
    initialized: bool,
}

fn stale(time: SystemTime) -> bool {
    time.elapsed()
        .is_ok_and(|age| age >= Duration::from_secs(30 * 60))
}

fn millis(time: SystemTime) -> u64 {
    time.duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}

const LIMIT: u64 = 512 * 1024;

// A hook can truncate, replace or create the file between samples. Check the
// current path each time and keep a bounded tail, even for long-lived runners.
fn read_log(root: &Path, relative: &str, watch: &mut Watch) -> Result<Option<Vec<u8>>, String> {
    let path = Path::new(relative);
    if relative.is_empty()
        || path.components().any(
            |part| !matches!(part, Component::Normal(name) if !name.eq_ignore_ascii_case(".git")),
        )
    {
        return Err("Choose a log inside this project.".into());
    }
    let path = root.join(path);
    let meta = match fs::metadata(&path) {
        Ok(meta) => meta,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            watch.stamp = None;
            return Ok(Some(Vec::new()));
        }
        Err(e) => return Err(e.to_string()),
    };
    if !meta.is_file() {
        return Err("Choose a regular log file.".into());
    }
    let stamp = (meta.modified().map_err(|e| e.to_string())?, meta.len());
    if Some(stamp) == watch.stamp && !(watch.summary.phase == Phase::Running && stale(stamp.0)) {
        return Ok(None);
    }
    let canonical = dunce::canonicalize(path).map_err(|e| e.to_string())?;
    if !canonical.starts_with(dunce::canonicalize(root).map_err(|e| e.to_string())?) {
        return Err("Choose a log inside this project.".into());
    }
    let mut file = File::open(canonical).map_err(|e| e.to_string())?;
    file.seek(SeekFrom::Start(meta.len().saturating_sub(LIMIT)))
        .map_err(|e| e.to_string())?;
    let mut bytes = Vec::new();
    file.take(LIMIT)
        .read_to_end(&mut bytes)
        .map_err(|e| e.to_string())?;
    if bytes.contains(&0) {
        return Err("Expected a text log.".into());
    }
    watch.stamp = Some(stamp);
    Ok(Some(bytes))
}

impl Watch {
    fn sample(&mut self, source: &Source) -> Option<(Update, bool)> {
        let (bytes, text, mut result) = match read_log(&source.root, &source.settings.path, self) {
            Ok(None) => return None,
            Ok(Some(bytes)) => {
                let text = plain(&bytes);
                let markers = source.settings.markers.as_ref();
                // Reuse complete lines on append. Reparse an unfinished line,
                // replacement or truncated file so a partial count cannot stick.
                let result = if self.previous.ends_with(b"\n")
                    && self.tail_offset == 0
                    && bytes.starts_with(&self.previous)
                    && self.summary.phase != Phase::Incomplete
                {
                    parser::parse_more(
                        &text[self.parsed..],
                        markers,
                        self.summary.clone(),
                        self.parsed,
                    )
                } else {
                    parse(&text, markers)
                };
                (bytes, text, result)
            }
            Err(message) => {
                self.stamp = None;
                (
                    message.as_bytes().to_owned(),
                    message,
                    ResultSummary {
                        phase: Phase::Error,
                        ..Default::default()
                    },
                )
            }
        };
        if self.initialized
            && bytes == self.previous
            && self.stamp.is_none()
            && self.summary.phase == result.phase
        {
            return None;
        }
        let modified = self.stamp.map_or(0, |(time, _)| millis(time));
        if result.phase == Phase::Running && self.stamp.is_some_and(|(time, _)| stale(time)) {
            result.phase = Phase::Incomplete;
        }
        let offset = self.stamp.map_or(0, |(_, len)| len.saturating_sub(LIMIT));
        // With a sliding tail the same summary moves to the left on every
        // append. Compare overlapping output before treating it as a rerun.
        let slid = offset.saturating_sub(self.tail_offset) as usize;
        let same_run = if slid > 0 && slid < self.previous.len() {
            // File sizes refer to the raw file, parser offsets to normalized
            // output. ANSI escapes and CRLF take different amounts of space.
            let dropped = plain(&self.previous[..slid]).len();
            bytes.starts_with(&self.previous[slid..])
                && self.summary.start.saturating_sub(dropped) == result.start
        } else {
            self.summary.start == result.start && bytes.starts_with(&self.previous)
        };
        self.tail_offset = offset;
        let new_run = !self.initialized
            || !same_run
            || self.summary.phase == Phase::Waiting && result.phase != Phase::Waiting;
        if new_run {
            self.run = modified.max(self.run + 1);
        }
        let alert = self.initialized
            && (new_run || result.phase != self.summary.phase)
            && match source.settings.notifications.as_str() {
                "all" => matches!(result.phase, Phase::Passed | Phase::Failed),
                "failures" => result.phase == Phase::Failed,
                _ => false,
            };
        self.initialized = true;
        self.summary = result.clone();
        self.parsed = text.len();
        let detail = &text[result.detail..];
        let mut start = detail.len().saturating_sub(48 * 1024);
        while !detail.is_char_boundary(start) {
            start += 1;
        }
        let output = detail[start..].trim().to_owned();
        self.previous = bytes;
        Some((
            Update {
                project: source.id.clone(),
                result,
                run: self.run,
                modified,
                output,
            },
            alert,
        ))
    }
}

// Webviews can suspend timers when minimized. Keep detection and notifications
// on the native side and only sample projects with a configured log.
#[tauri::command]
pub fn watch_tests(
    app: AppHandle,
    monitor: State<Monitor>,
    projects: Vec<Source>,
    channel: Channel<Update>,
) {
    let token = Arc::new(());
    let current = Arc::downgrade(&token);
    *monitor.0.lock().unwrap() = Some(token);
    if projects.is_empty() {
        return;
    }
    thread::spawn(move || {
        let mut sources: Vec<_> = projects
            .into_iter()
            .map(|source| (source, Watch::default()))
            .collect();
        loop {
            for (source, watch) in &mut sources {
                if current.strong_count() == 0 {
                    return;
                }
                if let Some((update, alert)) = watch.sample(source) {
                    if current.strong_count() == 0 {
                        return;
                    }
                    if alert {
                        let failed = update.result.phase == Phase::Failed;
                        let mut body = if failed {
                            "Tests failed"
                        } else {
                            "Tests passed"
                        }
                        .to_string();
                        if update.result.blocked {
                            body.push_str(" · Commit blocked");
                        }
                        if let Some(count) = update.result.failed {
                            body.push_str(&format!(" · {count} failed"));
                        }
                        if let Some(passed) = update.result.passed {
                            body.push_str(&format!(" · {passed} passed"));
                        }
                        let _ = app
                            .notification()
                            .builder()
                            .title(&source.name)
                            .body(body)
                            .show();
                    }
                    if channel.send(update).is_err() {
                        return;
                    }
                }
            }
            thread::sleep(Duration::from_millis(800));
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    fn source(dir: &Path) -> Source {
        Source {
            id: "one".into(),
            name: "Example".into(),
            root: dir.to_owned(),
            settings: Settings {
                path: "tests.log".into(),
                only_active: false,
                notifications: "failures".into(),
                markers: None,
            },
        }
    }

    #[test]
    fn follows_external_writes_and_replacement_without_alerting_on_history() {
        let dir = tempfile::tempdir().unwrap();
        let mut source = source(dir.path());
        let file = dir.path().join("tests.log");
        let mut watch = Watch::default();
        assert_eq!(
            watch.sample(&source).unwrap().0.result.phase,
            Phase::Waiting
        );
        assert!(!file.exists());
        fs::write(&file, "🧪 Running Unit/Feature tests (parallel)...\n").unwrap();
        let (first, alert) = watch.sample(&source).unwrap();
        assert_eq!(first.result.phase, Phase::Running);
        assert!(!alert);
        let append = |msg: &str| {
            writeln!(
                fs::OpenOptions::new().append(true).open(&file).unwrap(),
                "{msg}"
            )
            .unwrap()
        };
        append("FAILED Example\nTests: 1 failed, 15 passed");
        let (result, alert) = watch.sample(&source).unwrap();
        assert!(alert);
        assert_eq!(result.run, first.run);
        assert!(result.output.contains("FAILED Example"));
        assert!(watch.sample(&source).is_none());
        append("❌ UNIT/FEATURE TESTS FAILED - COMMIT BLOCKED");
        let (blocked, alert) = watch.sample(&source).unwrap();
        assert!(blocked.result.blocked && !alert);
        assert!(!Watch::default().sample(&source).unwrap().1);
        fs::write(&file, "Running tests\nTests: 5 passed").unwrap();
        let (second, alert) = watch.sample(&source).unwrap();
        assert!(!alert);
        assert_eq!(second.result.phase, Phase::Passed);
        assert_ne!(first.run, second.run);
        source.settings.notifications = "all".into();
        fs::rename(&file, dir.path().join("old.log")).unwrap();
        fs::write(&file, "Tests: 12 passed").unwrap();
        assert!(watch.sample(&source).unwrap().1);
    }

    #[test]
    fn one_commit_has_one_timer_and_one_alert_across_stages() {
        let dir = tempfile::tempdir().unwrap();
        let mut source = source(dir.path());
        source.settings.notifications = "all".into();
        let mut watch = Watch::default();
        let file = dir.path().join("tests.log");
        watch.sample(&source).unwrap();
        let mut log=String::from("⚛️  Running Vitest (React/TS unit tests)...\n RUN v5.0.1\n Tests 3 passed (3)\n✅ Vitest tests passed!\n");
        fs::write(&file, &log).unwrap();
        let (first, alert) = watch.sample(&source).unwrap();
        assert_eq!(first.result.phase, Phase::Running);
        assert!(!alert);
        log.push_str("🧪 Running Unit/Feature tests (parallel)...\nTests: 2 failed, 7 passed\n❌ UNIT/FEATURE TESTS FAILED - COMMIT BLOCKED\n");
        fs::write(&file, &log).unwrap();
        let (second, alert) = watch.sample(&source).unwrap();
        assert!(alert && second.result.blocked);
        assert_eq!(first.run, second.run);
        assert_eq!(second.result.passed, Some(7));
    }

    #[test]
    fn stale_or_sliding_logs_do_not_keep_running_or_repeat_alerts() {
        let dir = tempfile::tempdir().unwrap();
        let source = source(dir.path());
        let mut watch = Watch::default();
        let path = dir.path().join("tests.log");
        fs::write(&path, "Running tests\n").unwrap();
        File::options()
            .write(true)
            .open(&path)
            .unwrap()
            .set_modified(SystemTime::now() - Duration::from_secs(2000))
            .unwrap();
        assert_eq!(
            watch.sample(&source).unwrap().0.result.phase,
            Phase::Incomplete
        );
        fs::write(
            &path,
            format!(
                "{}\nRunning tests\nTests: 1 failed\n",
                "..\r\n".repeat(LIMIT as usize / 4)
            ),
        )
        .unwrap();
        let (failure, alert) = watch.sample(&source).unwrap();
        assert!(alert);
        writeln!(
            fs::OpenOptions::new().append(true).open(&path).unwrap(),
            "time taken"
        )
        .unwrap();
        let (later, alert) = watch.sample(&source).unwrap();
        assert!(!alert);
        assert_eq!(failure.run, later.run);
    }

    #[test]
    fn reads_only_regular_text_logs_under_the_project() {
        let dir = tempfile::tempdir().unwrap();
        let mut watch = Watch::default();
        let root = dir.path();
        fs::write(root.join("binary"), b"a\0b").unwrap();
        for path in ["../outside", ".git/config", "binary", "."] {
            assert!(read_log(root, path, &mut watch).is_err());
        }
        #[cfg(unix)]
        {
            let file = tempfile::NamedTempFile::new().unwrap();
            std::os::unix::fs::symlink(file.path(), root.join("link")).unwrap();
            assert!(read_log(root, "link", &mut watch).is_err());
        }
    }
}
