use crate::test_monitor::{
    command::{Capture, Registry},
    Monitor,
};
use crate::workspace::Command;
use base64::{engine::general_purpose::STANDARD, Engine};
use globset::{GlobBuilder, GlobSetBuilder};
use notify::{RecommendedWatcher, RecursiveMode, Watcher};
use portable_pty::{native_pty_system, CommandBuilder, MasterPty, PtySize};
use serde::Serialize;
use std::{
    collections::HashMap,
    io::{Read, Write},
    path::{Path, PathBuf},
    sync::{Arc, Mutex, RwLock},
    thread,
    time::{Duration, Instant},
};
use tauri::{ipc::Channel, State};

struct Session {
    project: PathBuf,
    directory: PathBuf,
    master: Box<dyn MasterPty + Send>,
    input: std::sync::mpsc::SyncSender<String>,
    pid: u32,
    tests: Option<Capture>,
    _watch: Option<RecommendedWatcher>,
}
#[derive(Clone, Default)]
pub struct Sessions {
    running: Arc<Mutex<HashMap<String, Session>>>,
    startup: Arc<RwLock<()>>,
}
#[derive(Clone, Serialize)]
#[serde(tag = "event", content = "data", rename_all = "camelCase")]
pub enum Event {
    Output(String),
    Exit(u32),
    Changed,
    Warning(String),
}

fn watch(
    dir: &Path,
    patterns: &[String],
    channel: Channel<Event>,
) -> Result<RecommendedWatcher, String> {
    let root = dir.canonicalize().map_err(|e| e.to_string())?;
    let mut builder = GlobSetBuilder::new();
    for pattern in patterns {
        builder.add(
            GlobBuilder::new(pattern)
                .literal_separator(true)
                .build()
                .map_err(|e| e.to_string())?,
        );
    }
    let matcher = builder.build().map_err(|e| e.to_string())?;
    let base = root.clone();
    let last_sent = Mutex::new(None::<Instant>);
    let mut watcher = notify::recommended_watcher(move |event: notify::Result<notify::Event>| {
        if let Ok(event) = event {
            if !event.kind.is_access()
                && event
                    .paths
                    .iter()
                    .filter_map(|p| p.strip_prefix(&base).ok())
                    .any(|p| !p.starts_with(".git") && matcher.is_match(p))
            {
                let mut guard = last_sent.lock().unwrap();
                let now = Instant::now();
                if guard.is_none_or(|prev| now.duration_since(prev) >= Duration::from_millis(100)) {
                    *guard = Some(now);
                    let _ = channel.send(Event::Changed);
                }
            }
        }
    })
    .map_err(|e| e.to_string())?;
    watcher
        .watch(&root, RecursiveMode::Recursive)
        .map_err(|e| e.to_string())?;
    Ok(watcher)
}
fn size(cols: u16, rows: u16) -> PtySize {
    PtySize {
        rows: rows.max(2),
        cols: cols.max(2),
        pixel_width: 0,
        pixel_height: 0,
    }
}
fn shell(dir: &Path, script: &str) -> CommandBuilder {
    #[cfg(windows)]
    let mut cmd = {
        let mut c = CommandBuilder::new("powershell.exe");
        c.args(["-NoLogo", "-Command", script]);
        c
    };
    #[cfg(unix)]
    let mut cmd = {
        let mut c = CommandBuilder::new("/bin/zsh");
        let path = dir.to_string_lossy().replace('\'', "'\"'\"'");
        c.args([
            "-lic",
            &format!("unsetopt monitor\nbuiltin cd -- '{path}' || exit 1\n{script}"),
        ]);
        c
    };
    cmd.cwd(dir);
    cmd.env("TERM", "xterm-256color");
    cmd.env("COLORTERM", "truecolor");
    cmd
}

#[tauri::command]
pub async fn start(
    sessions: State<'_, Sessions>,
    monitor: State<'_, Monitor>,
    folder: PathBuf,
    command: Command,
    cols: u16,
    rows: u16,
    channel: Channel<Event>,
) -> Result<(), String> {
    let sessions = sessions.inner().clone();
    let tests = monitor.commands.clone();
    tauri::async_runtime::spawn_blocking(move || {
        spawn(sessions, tests, folder, command, cols, rows, channel)
    })
    .await
    .map_err(|e| e.to_string())?
}

fn spawn(
    sessions: Sessions,
    tests: Registry,
    folder: PathBuf,
    command: Command,
    cols: u16,
    rows: u16,
    channel: Channel<Event>,
) -> Result<(), String> {
    // Reserve startup through registration so cleanup cannot miss an in-flight spawn.
    let starting = sessions
        .startup
        .try_read()
        .map_err(|_| "Storage cleanup in progress.")?;
    let id = command.id;
    let dir = if let Some(suffix) = command.directory.strip_prefix("~/") {
        std::env::home_dir()
            .ok_or("Home directory unavailable")?
            .join(suffix)
    } else {
        folder.join(&command.directory)
    };
    if !dir.is_dir() {
        return Err(format!("Working directory unavailable: {}", dir.display()));
    }
    let watcher = if command.patterns.is_empty() {
        None
    } else {
        watch(&dir, &command.patterns, channel.clone())
            .map_err(|e| channel.send(Event::Warning(format!("Could not watch files: {e}"))))
            .ok()
    };
    if sessions.running.lock().unwrap().contains_key(&id) {
        return Err("Command is already running".into());
    }
    let pair = native_pty_system()
        .openpty(size(cols, rows))
        .map_err(|e| e.to_string())?;
    let mut reader = pair.master.try_clone_reader().map_err(|e| e.to_string())?;
    let input = pair.master.take_writer().map_err(|e| e.to_string())?;
    let mut child = pair
        .slave
        .spawn_command(shell(&dir, &command.script))
        .map_err(|e| e.to_string())?;
    drop(pair.slave);
    let pid = child.process_id().ok_or("No process ID")?;
    let mut map = sessions.running.lock().unwrap();
    if map.contains_key(&id) {
        drop(map);
        let _ = child.kill();
        let _ = child.wait();
        return Err("Command is already running".into());
    }
    // Keep large pastes and a blocked PTY off the UI and session registry locks.
    let (send, receive) = std::sync::mpsc::sync_channel::<String>(512);
    thread::spawn(move || {
        let mut writer = input;
        for data in receive {
            if writer.write_all(data.as_bytes()).is_err() {
                break;
            }
        }
    });
    let capture = tests.begin(&folder, command.name, &command.script);
    map.insert(
        id.clone(),
        Session {
            project: folder,
            directory: dir,
            master: pair.master,
            input: send,
            pid,
            tests: capture.clone(),
            _watch: watcher,
        },
    );
    drop(map);
    drop(starting);
    let output = channel.clone();
    let (done, drained) = std::sync::mpsc::channel();
    // Coalesce bursty PTY reads into bounded frames to cut IPC and base64 overhead.
    let (chunk_tx, chunk_rx) = std::sync::mpsc::sync_channel::<Vec<u8>>(64);
    thread::spawn(move || {
        let mut buf = [0u8; 32768];
        while let Ok(n) = reader.read(&mut buf) {
            if n == 0 || chunk_tx.send(buf[..n].to_vec()).is_err() {
                break;
            }
        }
    });
    thread::spawn(move || {
        const MAX_BATCH: usize = 65536;
        const COALESCE_WINDOW: Duration = Duration::from_millis(8);
        let mut batch = Vec::with_capacity(MAX_BATCH);
        while let Ok(first) = chunk_rx.recv() {
            batch.clear();
            batch.extend_from_slice(&first);
            let deadline = Instant::now() + COALESCE_WINDOW;
            while batch.len() < MAX_BATCH {
                let remaining = deadline.saturating_duration_since(Instant::now());
                if remaining.is_zero() {
                    break;
                }
                match chunk_rx.recv_timeout(remaining) {
                    Ok(more) => batch.extend_from_slice(&more),
                    Err(_) => break,
                }
            }
            if let Some(tests) = &capture {
                tests.output(&batch);
            }
            if output.send(Event::Output(STANDARD.encode(&batch))).is_err() {
                break;
            }
        }
        let _ = done.send(());
    });
    thread::spawn(move || {
        let code = child.wait().map(|s| s.exit_code()).unwrap_or(1);
        let session = sessions.running.lock().unwrap().remove(&id);
        let tests = session.and_then(|s| s.tests);
        let _ = drained.recv_timeout(Duration::from_millis(400));
        if let Some(tests) = tests {
            tests.finish(code);
        }
        let _ = channel.send(Event::Exit(code));
    });
    Ok(())
}
#[tauri::command]
pub fn input(sessions: State<Sessions>, id: String, data: String) -> Result<(), String> {
    if let Some(s) = sessions.running.lock().unwrap().get_mut(&id) {
        s.input
            .try_send(data)
            .map_err(|_| "Terminal input is busy".to_string())?;
    }
    Ok(())
}
#[tauri::command]
pub fn resize(sessions: State<Sessions>, id: String, cols: u16, rows: u16) {
    if let Some(s) = sessions.running.lock().unwrap().get(&id) {
        let _ = s.master.resize(size(cols, rows));
    }
}
#[cfg(unix)]
fn signal(pid: u32, step: usize) {
    let pid = pid as i32;
    // Only signal the group created by this PTY.
    unsafe {
        if pid > 1 && libc::getpgid(pid) == pid {
            libc::kill(-pid, [libc::SIGINT, libc::SIGTERM, libc::SIGKILL][step]);
        }
    }
}
#[cfg(windows)]
fn signal(pid: u32, _: usize) {
    use std::os::windows::process::CommandExt;
    let _ = std::process::Command::new("taskkill.exe")
        .args(["/PID", &pid.to_string(), "/T", "/F"])
        .creation_flags(0x08000000)
        .output();
}
#[tauri::command]
pub fn stop(sessions: State<'_, Sessions>, id: String) {
    let sessions = sessions.inner().clone();
    let pid = sessions.running.lock().unwrap().get(&id).map(|s| {
        if let Some(tests) = &s.tests {
            tests.stop();
        }
        s.pid
    });
    if let Some(pid) = pid {
        thread::spawn(move || {
            for step in 0..3 {
                if !sessions
                    .running
                    .lock()
                    .unwrap()
                    .get(&id)
                    .is_some_and(|s| s.pid == pid)
                {
                    break;
                }
                signal(pid, step);
                if cfg!(windows) {
                    break;
                }
                thread::sleep(Duration::from_secs(1));
            }
        });
    }
}
fn overlaps(root: &Path, path: &Path) -> bool {
    match dunce::canonicalize(path) {
        Ok(path) => path.starts_with(root) || root.starts_with(&path),
        Err(_) => true,
    }
}

impl Sessions {
    pub(crate) fn while_idle<T>(
        &self,
        root: &Path,
        cleanup: impl FnOnce() -> Result<T, String>,
    ) -> Result<T, String> {
        let _exclusive = self
            .startup
            .try_write()
            .map_err(|_| "Another cleanup or command startup is in progress. Try again.")?;
        let paths: Vec<_> = self
            .running
            .lock()
            .unwrap()
            .values()
            .flat_map(|s| [s.project.clone(), s.directory.clone()])
            .collect();
        if paths.iter().any(|p| overlaps(root, p)) {
            return Err(
                "Stop commands in this project and overlapping folders before cleanup.".into(),
            );
        }
        cleanup()
    }

    pub fn shutdown(&self) {
        for s in self.running.lock().unwrap().values() {
            signal(s.pid, 2)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn cleanup_and_spawn_are_mutually_exclusive() {
        let sessions = Sessions::default();
        let dir = tempfile::tempdir().unwrap();
        let starting = sessions.startup.read().unwrap();
        assert!(sessions.while_idle(dir.path(), || Ok(())).is_err());
        drop(starting);
        sessions
            .while_idle(dir.path(), || {
                assert!(sessions.startup.try_read().is_err());
                assert!(sessions.while_idle(dir.path(), || Ok(())).is_err());
                Ok(())
            })
            .unwrap();
        assert!(sessions.startup.try_read().is_ok());
    }

    #[test]
    fn running_commands_protect_their_project_and_working_directory() {
        let temp = tempfile::tempdir().unwrap();
        let base = dunce::canonicalize(temp.path()).unwrap();
        let project = base.join("app");
        let sibling = base.join("app-next");
        let working = base.join("external");
        for path in [project.join("web"), sibling.clone(), working.clone()] {
            std::fs::create_dir_all(path).unwrap();
        }
        let sessions = Sessions::default();
        let pair = native_pty_system().openpty(size(80, 24)).unwrap();
        sessions.running.lock().unwrap().insert(
            "running".into(),
            Session {
                project: project.clone(),
                directory: working.clone(),
                master: pair.master,
                input: std::sync::mpsc::sync_channel(1).0,
                pid: 0,
                tests: None,
                _watch: None,
            },
        );
        for path in [base, project.join("web"), project, working] {
            assert!(sessions.while_idle(&path, || Ok(())).is_err());
        }
        assert!(sessions.while_idle(&sibling, || Ok(())).is_ok());
    }

    #[test]
    fn interactive_pty() {
        let dir = tempfile::tempdir().unwrap();
        let pair = native_pty_system().openpty(size(90, 20)).unwrap();
        let mut output = pair.master.try_clone_reader().unwrap();
        let mut input = pair.master.take_writer().unwrap();
        let script = if cfg!(windows) {
            "[Console]::WriteLine('input-ready'); $line = [Console]::ReadLine(); [Console]::WriteLine('echoed-' + $line)"
        } else {
            "echo input-ready; read line; echo echoed-$line"
        };
        let mut child = pair.slave.spawn_command(shell(dir.path(), script)).unwrap();
        drop(pair.slave);
        let (tx, rx) = std::sync::mpsc::channel();
        thread::spawn(move || {
            let mut chunk = [0; 1024];
            while let Ok(n) = output.read(&mut chunk) {
                if n == 0 || tx.send(chunk[..n].to_vec()).is_err() {
                    break;
                }
            }
        });
        let mut data = String::new();
        let mut sent = false;
        let deadline = std::time::Instant::now() + Duration::from_secs(20);
        while let Ok(chunk) =
            rx.recv_timeout(deadline.saturating_duration_since(std::time::Instant::now()))
        {
            data.push_str(&String::from_utf8_lossy(&chunk));
            if data.contains("echoed-hello") {
                break;
            }
            // ConPTY can request cursor position before the shell accepts input.
            if data.contains("\x1b[6n") {
                input.write_all(b"\x1b[1;1R").unwrap();
                data = data.replace("\x1b[6n", "");
            }
            if !sent && data.contains("input-ready") {
                input.write_all(b"hello\r").unwrap();
                sent = true;
            }
        }
        if !data.contains("echoed-hello") {
            let _ = child.kill();
        }
        let _ = child.wait();
        assert!(
            sent && data.contains("echoed-hello"),
            "PTY output: {data:?}"
        );
    }
}
