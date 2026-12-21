//! Only subscribe to recognized test commands. Ordinary PTYs never copy output
//! here. Parsing stays on the monitor worker, outside the PTY reader lock.
use super::{millis, Phase, Source, Stream, Update, OUTPUT};
use regex::Regex;
use std::{
    collections::{HashMap, VecDeque},
    path::{Path, PathBuf},
    sync::{Arc, LazyLock, Mutex, Weak},
    time::SystemTime,
};

static TEST: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(
        r#"(?ix)^
        (?:[a-z_]\w*=[\w./:-]+\s+)*
        (?:npm\s+t
        |(?:npm|pnpm|yarn|bun|composer)\s+(?:run(?:-script)?\s+)?['"]?tests?(?:[:_-][\w:-]+)?['"]?
        |(?:cargo|go|dotnet|deno)\s+test
        |(?:herd\s+)?php\s+artisan\s+test
        |(?:\./)?(?:vendor/bin/)?sail\s+(?:artisan\s+)?test
        |node\s+--test
        |(?:(?:uv|poetry)\s+run\s+)?(?:python3?\s+-m\s+)?(?:pytest|unittest)
        |(?:(?:npx|bunx|(?:pnpm|yarn)(?:\s+exec)?)\s+)?(?:\./)?(?:node_modules/\.bin/)?(?:vitest|jest)
        |(?:php\s+)?(?:\./)?(?:vendor/bin/)?(?:pest|phpunit))
        (?:\s|$)"#,
    )
    .unwrap()
});

fn recognized(script: &str) -> bool {
    let script = script.trim();
    let script = script.strip_suffix(" 2>&1").unwrap_or(script);
    !script.contains([';', '&', '|', '\n', '\r']) && TEST.is_match(script)
}

fn watch_mode(script: &str) -> bool {
    script.split_whitespace().any(|arg| {
        let arg = arg.trim_matches(['\'', '"']);
        matches!(
            arg,
            "--watch" | "--watchAll" | "--watch=true" | "--watchAll=true" | "watch"
        ) || arg.ends_with(":watch")
    })
}

#[derive(Default)]
struct Buffer {
    name: String,
    started: u64,
    changed: bool,
    output: VecDeque<u8>,
    exit: Option<u32>,
    stopped: bool,
    watching: bool,
    truncated: bool,
}

type Slot = Arc<Mutex<Buffer>>;
#[derive(Clone, Default)]
pub(crate) struct Registry(Arc<Mutex<HashMap<PathBuf, Option<Slot>>>>);

impl Registry {
    pub(super) fn configure(&self, sources: &[Source]) {
        let mut slots = self.0.lock().unwrap();
        let mut old = std::mem::take(&mut *slots);
        for source in sources.iter().filter(|s| !s.settings.disabled) {
            slots.insert(source.root.clone(), old.remove(&source.root).flatten());
        }
    }

    pub(crate) fn begin(&self, root: &Path, name: String, script: &str) -> Option<Capture> {
        if !recognized(script) {
            return None;
        }
        let mut slots = self.0.lock().unwrap();
        let slot = slots.get_mut(root)?;
        let buffer = slot.insert(Arc::new(Mutex::new(Buffer {
            name,
            watching: watch_mode(script),
            started: millis(SystemTime::now()),
            changed: true,
            ..Default::default()
        })));
        Some(Capture(Arc::downgrade(buffer)))
    }
}

#[derive(Default)]
pub(super) struct CommandWatch {
    stream: Stream,
    pub last: Option<Update>,
    current: Weak<Mutex<Buffer>>,
    watching: bool,
}

impl CommandWatch {
    pub(super) fn sample(
        &mut self,
        registry: &Registry,
        source: &Source,
        path: &str,
    ) -> Option<(Update, bool)> {
        let slot = registry.0.lock().unwrap().get(&source.root)?.clone()?;
        let mut buffer = slot.lock().unwrap();
        if !std::mem::take(&mut buffer.changed) {
            return None;
        }
        let started = buffer.started;
        let name = buffer.name.clone();
        let exit = buffer.exit;
        let stopped = buffer.stopped;
        let watching = buffer.watching;
        let truncated = std::mem::take(&mut buffer.truncated);
        let bytes = std::mem::take(&mut buffer.output);
        drop(buffer);

        let current = Arc::downgrade(&slot);
        if !self.current.ptr_eq(&current) {
            self.current = current;
            self.watching = watching;
            self.last = None;
            self.stream = Stream::default();
        }
        if truncated {
            self.stream.pending.clear();
        }
        let (mut result, output) = self.stream.ingest(&Vec::from(bytes), None);
        self.watching |= output.contains("Waiting for file changes")
            || output.contains("Watching for file changes")
            || output.contains("DEV  v")
            || output.contains("Watch Usage")
            || output.contains("Press w to show more");
        result.phase = match exit {
            Some(130 | 0xc000013a) => Phase::Incomplete,
            Some(_) if stopped => Phase::Incomplete,
            Some(code) if code != 0 => Phase::Failed,
            Some(_) if result.phase != Phase::Failed => Phase::Passed,
            None if !self.watching || result.phase == Phase::Waiting => Phase::Running,
            _ => result.phase,
        };
        let modified = millis(SystemTime::now());
        let prior = self.last.as_ref();
        let rerun = prior.is_some_and(|last| {
            last.result.phase != Phase::Running && last.result.start != result.start
        });
        let run = match prior {
            Some(last) if rerun => modified.max(last.run + 1),
            Some(last) => last.run,
            None => started,
        };
        let alert = (rerun || prior.is_none_or(|last| last.result.phase != result.phase))
            && source.alerts(result.phase);
        let update = Update {
            project: source.id.clone(),
            command: Some(name),
            path: path.to_owned(),
            result,
            run,
            modified,
            output,
        };
        self.last = Some(update.clone());
        Some((update, alert))
    }
}

// Disabling monitoring, project removal, or a newer run drops the registry's strong reference.
#[derive(Clone)]
pub(crate) struct Capture(Weak<Mutex<Buffer>>);

impl Capture {
    pub(crate) fn output(&self, chunk: &[u8]) {
        if let Some(slot) = self.0.upgrade() {
            let mut buffer = slot.lock().unwrap();
            let bytes = &chunk[chunk.len().saturating_sub(OUTPUT)..];
            let excess = (buffer.output.len() + bytes.len()).saturating_sub(OUTPUT);
            buffer.truncated |= excess > 0 || chunk.len() > OUTPUT;
            buffer.output.drain(..excess);
            buffer.output.extend(bytes);
            buffer.changed = true;
        }
    }

    pub(crate) fn stop(&self) {
        if let Some(slot) = self.0.upgrade() {
            slot.lock().unwrap().stopped = true;
        }
    }

    pub(crate) fn finish(&self, code: u32) {
        if let Some(slot) = self.0.upgrade() {
            let mut buffer = slot.lock().unwrap();
            buffer.exit = Some(code);
            buffer.changed = true;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn recognizes_runner_commands_without_matching_dev_servers_or_shell_text() {
        for script in [
            "npm test",
            "npm t",
            "CI=1 npm test 2>&1",
            "APP_ENV=testing php artisan test",
            "herd php artisan test",
            "./vendor/bin/sail artisan test",
            "pnpm vitest",
            "yarn jest",
            "uv run pytest",
            "bun test --watch",
            "pnpm run 'test:unit'",
            "php artisan test --parallel",
            "php vendor/bin/phpunit",
            "./vendor/bin/pest",
            "npx jest",
            "vitest run",
            "cargo test --workspace",
            "python -m pytest",
            "node --test",
            "go test ./...",
            "dotnet test",
        ] {
            assert!(recognized(script), "{script}");
        }
        for script in [
            "php artisan dev",
            "npm run dev",
            "echo npm test",
            "npm run contest",
            "cargo build",
            "npm test && npm run dev",
            "tail -f tests.log",
        ] {
            assert!(!recognized(script), "{script}");
        }
    }
}
