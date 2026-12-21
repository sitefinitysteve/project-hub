mod parser;
use parser::{parse_more, plain, Phase, ResultSummary};
use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    fs::{self, File},
    io::{Read, Seek, SeekFrom},
    path::{Component, Path, PathBuf},
    sync::{mpsc, Mutex},
    thread,
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tauri::{ipc::Channel, AppHandle, State};
use tauri_plugin_notification::NotificationExt;

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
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

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Update {
    project: String,
    #[serde(flatten)]
    result: ResultSummary,
    run: u64,
    modified: u64,
    output: String,
}

type Subscription = (Vec<Source>, Channel<Update>);

#[derive(Default)]
pub struct Monitor(Mutex<Option<mpsc::Sender<Subscription>>>);

#[derive(Default)]
struct Watch {
    stamp: Option<(SystemTime, u64)>,
    anchor: Vec<u8>,
    stream: Stream,
    last: Option<Update>,
}

const LIMIT: u64 = 512 * 1024;
const OUTPUT: usize = 48 * 1024;

fn stale(time: SystemTime) -> bool {
    time.elapsed()
        .is_ok_and(|age| age >= Duration::from_secs(30 * 60))
}

fn millis(time: SystemTime) -> u64 {
    time.duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}

// Only complete lines advance the parser. Preview a partial last line without
// counting it twice if the writer finishes it on a later poll.
#[derive(Default)]
struct Stream {
    summary: ResultSummary,
    pending: Vec<u8>,
    parsed: usize,
    recent: String,
}

fn tail(text: &str) -> &str {
    let mut start = text.len().saturating_sub(OUTPUT);
    while !text.is_char_boundary(start) {
        start += 1;
    }
    &text[start..]
}

impl Stream {
    fn ingest(&mut self, bytes: &[u8], markers: Option<&Markers>) -> (ResultSummary, String) {
        self.pending.extend_from_slice(bytes);
        let split = self
            .pending
            .iter()
            .rposition(|&b| b == b'\n')
            .map_or(0, |n| n + 1);
        if split > 0 {
            let complete = plain(&self.pending[..split]);
            self.summary = parse_more(
                &complete,
                markers,
                std::mem::take(&mut self.summary),
                self.parsed,
            );
            if self.summary.detail >= self.parsed {
                self.recent.clear();
                self.recent
                    .push_str(&complete[self.summary.detail - self.parsed..]);
            } else {
                self.recent.push_str(&complete);
            }
            self.parsed += complete.len();
            self.recent = tail(&self.recent).to_owned();
            self.pending.drain(..split);
        }
        if self.pending.len() > OUTPUT {
            self.pending.drain(..self.pending.len() - OUTPUT);
        }
        let partial = plain(&self.pending);
        let result = parse_more(&partial, markers, self.summary.clone(), self.parsed);
        let mut output = if result.detail == self.parsed {
            String::new()
        } else {
            self.recent.clone()
        };
        output.push_str(&partial);
        (result, tail(&output).trim().to_owned())
    }
}

// Compare raw bytes immediately before the previous EOF. This distinguishes
// appends from a rewritten log without converting raw offsets to UTF-8 offsets.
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
            watch.anchor.clear();
            return Ok(Some(Vec::new()));
        }
        Err(e) => return Err(e.to_string()),
    };
    if !meta.is_file() {
        return Err("Choose a regular log file.".into());
    }
    let stamp = (meta.modified().map_err(|e| e.to_string())?, meta.len());
    if Some(stamp) == watch.stamp {
        if watch
            .last
            .as_ref()
            .is_some_and(|u| u.result.phase == Phase::Running)
            && stale(stamp.0)
        {
            return Ok(Some(Vec::new()));
        }
        return Ok(None);
    }
    let old_len = watch.stamp.map_or(0, |(_, len)| len);
    let canonical = dunce::canonicalize(path).map_err(|e| e.to_string())?;
    if !canonical.starts_with(dunce::canonicalize(root).map_err(|e| e.to_string())?) {
        watch.stamp = Some(stamp);
        return Err("Choose a log inside this project.".into());
    }
    let mut file = File::open(canonical).map_err(|e| e.to_string())?;
    let meta = file.metadata().map_err(|e| e.to_string())?;
    let len = meta.len();
    let mut from = 0;
    if !watch.anchor.is_empty() && len >= old_len {
        file.seek(SeekFrom::Start(old_len - watch.anchor.len() as u64))
            .map_err(|e| e.to_string())?;
        let mut probe = vec![0; watch.anchor.len()];
        if file.read_exact(&mut probe).is_ok() && probe == watch.anchor {
            from = old_len;
        }
    }
    if from == 0 {
        watch.anchor.clear();
        watch.stream = Stream::default();
    }
    let pos = from.max(len.saturating_sub(LIMIT));
    if pos > from {
        watch.stream.pending.clear();
    }
    file.seek(SeekFrom::Start(pos)).map_err(|e| e.to_string())?;
    let mut bytes = vec![0; (len - pos) as usize];
    file.read_exact(&mut bytes).map_err(|e| e.to_string())?;
    watch.stamp = Some((meta.modified().map_err(|e| e.to_string())?, len));
    if bytes.contains(&0) {
        return Err("Expected a text log.".into());
    }
    watch.anchor.extend_from_slice(&bytes);
    watch.anchor = watch.anchor[watch.anchor.len().saturating_sub(2048)..].to_vec();
    Ok(Some(bytes))
}

impl Watch {
    fn sample(&mut self, source: &Source) -> Option<(Update, bool)> {
        let (mut result, output, reset) = match read_log(&source.root, &source.settings.path, self)
        {
            Ok(None) => return None,
            Ok(Some(bytes)) => {
                if self.stamp.is_none() {
                    self.stream = Stream::default();
                }
                let reset = self.stream.parsed == 0 && self.stream.pending.is_empty();
                let (result, output) = self.stream.ingest(&bytes, source.settings.markers.as_ref());
                (result, output, reset)
            }
            Err(message) => {
                self.anchor.clear();
                self.stream = Stream::default();
                (
                    ResultSummary {
                        phase: Phase::Error,
                        ..Default::default()
                    },
                    message,
                    true,
                )
            }
        };
        let modified = self.stamp.map_or(0, |(time, _)| millis(time));
        if result.phase == Phase::Running && self.stamp.is_some_and(|(time, _)| stale(time)) {
            result.phase = Phase::Incomplete;
        }
        let mut run = modified;
        let mut alert = false;
        if let Some(last) = &self.last {
            if last.modified == modified
                && last.output == output
                && last.result.phase == result.phase
            {
                return None;
            }
            let new_run = reset
                || last.result.start != result.start
                || last.result.phase == Phase::Waiting && result.phase != Phase::Waiting;
            run = if new_run {
                modified.max(last.run + 1)
            } else {
                last.run
            };
            alert = (new_run || result.phase != last.result.phase)
                && match source.settings.notifications.as_str() {
                    "all" => matches!(result.phase, Phase::Passed | Phase::Failed),
                    "failures" => result.phase == Phase::Failed,
                    _ => false,
                };
        }
        let update = Update {
            project: source.id.clone(),
            result,
            run,
            modified,
            output,
        };
        self.last = Some(update.clone());
        Some((update, alert))
    }
}

type Sources = HashMap<String, (Source, Watch)>;

fn reconfigure(current: &mut Sources, projects: Vec<Source>) {
    let mut old = std::mem::take(current);
    for source in projects {
        let watch = old
            .remove(&source.id)
            .filter(|(prev, _)| {
                prev.root == source.root
                    && prev.settings.path == source.settings.path
                    && prev.settings.markers == source.settings.markers
            })
            .map(|(_, watch)| watch)
            .unwrap_or_default();
        current.insert(source.id.clone(), (source, watch));
    }
}

// Use one native worker so a minimized webview can suspend its timers.
#[tauri::command]
pub fn watch_tests(
    app: AppHandle,
    monitor: State<Monitor>,
    projects: Vec<Source>,
    channel: Channel<Update>,
) {
    let mut worker = monitor.0.lock().unwrap();
    if projects.is_empty() {
        *worker = None;
        return;
    }
    let (tx, rx) = mpsc::channel();
    let sender = worker.get_or_insert_with(|| {
        thread::spawn(move || monitor_logs(app, rx));
        tx
    });
    let _ = sender.send((projects, channel));
}

fn monitor_logs(app: AppHandle, rx: mpsc::Receiver<Subscription>) {
    let mut sources = Sources::new();
    let mut next = rx.recv().ok();
    while let Some((projects, channel)) = next.take() {
        reconfigure(&mut sources, projects);
        for (_, watch) in sources.values() {
            if let Some(last) = &watch.last {
                let _ = channel.send(last.clone());
            }
        }
        loop {
            for (source, watch) in sources.values_mut() {
                if let Some((update, alert)) = watch.sample(source) {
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
                    let _ = channel.send(update);
                }
            }
            match rx.recv_timeout(Duration::from_millis(800)) {
                Ok(config) => {
                    next = Some(config);
                    break;
                }
                Err(mpsc::RecvTimeoutError::Timeout) => {}
                Err(mpsc::RecvTimeoutError::Disconnected) => return,
            }
        }
    }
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
            "time taken!"
        )
        .unwrap();
        let (later, alert) = watch.sample(&source).unwrap();
        assert!(!alert);
        assert_eq!(failure.run, later.run);
    }

    #[test]
    fn scoped_run_survives_large_writes_partial_lines_and_reconfiguration() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("tests.log");
        let mut projects = Sources::new();
        let mut first = source(dir.path());
        first.settings.notifications = "all".into();
        reconfigure(&mut projects, vec![first]);
        let (config, watch) = projects.get_mut("one").unwrap();
        fs::write(
            &path,
            "🧪 Running scoped tests (parallel): tests/A tests/B\r\n",
        )
        .unwrap();
        let (start, _) = watch.sample(config).unwrap();
        let mut file = fs::OpenOptions::new().append(true).open(&path).unwrap();
        write!(
            file,
            "{}\nTests: 14 pas",
            "\x1b[32m✓\x1b[0m\r\n".repeat(60000)
        )
        .unwrap();
        let (partial, alert) = watch.sample(config).unwrap();
        assert_eq!(partial.result.phase, Phase::Running);
        assert!(!alert);
        let mut renamed = source(dir.path());
        renamed.name = "Renamed".into();
        renamed.settings.notifications = "all".into();
        let mut other = source(dir.path());
        other.id = "two".into();
        reconfigure(&mut projects, vec![other, renamed]);
        let (config, watch) = projects.get_mut("one").unwrap();
        writeln!(file, "sed").unwrap();
        let (still, alert) = watch.sample(config).unwrap();
        assert!(!alert);
        assert_eq!(still.result.phase, Phase::Running);
        assert_eq!(still.result.passed, Some(14));
        assert_eq!(still.run, start.run);
        writeln!(
            file,
            "Tests: 1 failed, 5 passed\n❌ UNIT/FEATURE TESTS FAILED - COMMIT BLOCKED"
        )
        .unwrap();
        let (end, alert) = watch.sample(config).unwrap();
        assert!(alert && end.result.blocked);
        assert_eq!(end.result.passed, Some(19));
        assert_eq!(end.run, start.run);
        assert!(end.output.len() <= OUTPUT);
    }

    #[test]
    fn unchanged_binary_is_not_read_repeatedly_and_can_be_replaced() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("tests.log");
        let mut watch = Watch::default();
        let config = source(dir.path());
        fs::write(&path, [0; 1024]).unwrap();
        assert_eq!(watch.sample(&config).unwrap().0.result.phase, Phase::Error);
        assert!(read_log(dir.path(), "tests.log", &mut watch)
            .unwrap()
            .is_none());
        fs::write(&path, "Tests: 2 passed").unwrap();
        assert_eq!(watch.sample(&config).unwrap().0.result.phase, Phase::Passed);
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
