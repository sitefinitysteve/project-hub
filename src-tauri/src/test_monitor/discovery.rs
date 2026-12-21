use regex::Regex;
use std::{
    fs::{self, File},
    io::Read,
    path::Path,
    sync::LazyLock,
    time::SystemTime,
};

// Only literal test log names are candidates. Never run a hook, expand shell
// variables, or walk the repository looking for arbitrary log files.
const HOOKS: &[&str] = &[
    ".husky/pre-commit",
    ".githooks/pre-commit",
    ".git/hooks/pre-commit",
];
const LOGS: &[&str] = &[
    "storage/logs/tests.log",
    "storage/logs/test.log",
    "logs/tests.log",
    "logs/test.log",
    "test-results/tests.log",
    "tests.log",
    "test.log",
    "vitest.log",
    "jest.log",
    "phpunit.log",
    "pest.log",
];
static LOG_PATH: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r#"(?i)(?:^|[\s="'<>])(?:\./)?((?:[\w.-]+/)*[\w.-]+\.log)(?:$|[\s"';|&])"#).unwrap()
});

fn updated(root: &Path, path: &str) -> Option<SystemTime> {
    let file = root.join(path);
    let meta = fs::symlink_metadata(&file).ok()?;
    if !meta.is_file() || !dunce::canonicalize(file).ok()?.starts_with(root) {
        return None;
    }
    meta.modified().ok()
}

fn hook_log(root: &Path, hook: &str) -> Option<String> {
    updated(root, hook)?;
    let hook_name = Path::new(hook).file_name()?;
    let mut script = String::new();
    File::open(root.join(hook))
        .ok()?
        .take(64 * 1024)
        .read_to_string(&mut script)
        .ok()?;
    for line in script
        .lines()
        .filter(|line| !line.trim_start().starts_with('#'))
    {
        for capture in LOG_PATH.captures_iter(line) {
            let path = &capture[1];
            // A hook may mirror its output to a file named after itself.
            // Only use that convention if the project explicitly references it.
            let stem = Path::new(path).file_stem()?;
            if (stem == hook_name || LOGS.contains(&path))
                && super::valid_path(path)
                && updated(root, path).is_some()
            {
                return Some(path.to_owned());
            }
        }
    }
    None
}

pub(super) fn detect(root: &Path) -> Option<String> {
    let root = dunce::canonicalize(root).ok()?;
    HOOKS
        .iter()
        .find_map(|hook| hook_log(&root, hook))
        .or_else(|| {
            LOGS.iter()
                .filter_map(|path| Some((updated(&root, path)?, *path)))
                .max_by_key(|(time, _)| *time)
                .map(|(_, path)| path.to_owned())
        })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn prefers_the_hook_over_newer_logs_and_ignores_comments() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        fs::create_dir_all(root.join("storage/logs/gate")).unwrap();
        fs::create_dir(root.join(".husky")).unwrap();
        let gate = "storage/logs/gate/pre-commit.log";
        let other = "storage/logs/pre-commit.log";
        fs::write(root.join(gate), "Running tests").unwrap();
        File::options()
            .write(true)
            .open(root.join(gate))
            .unwrap()
            .set_modified(SystemTime::UNIX_EPOCH + std::time::Duration::from_secs(10000))
            .unwrap();
        fs::write(root.join(other), "Tests: 5 passed").unwrap();
        assert_eq!(detect(root), None);
        let hook = root.join(".husky/pre-commit");
        fs::write(
            &hook,
            format!("# tee {other}\nPRECOMMIT_LOG=\"{gate}\"\ntouch never-run"),
        )
        .unwrap();
        assert_eq!(detect(root).as_deref(), Some(gate));
        assert!(!root.join("never-run").exists());
        fs::write(hook, format!("check 2>&1 | tee -a {other}")).unwrap();
        assert_eq!(detect(root).as_deref(), Some(other));
    }

    #[test]
    fn ignores_unrelated_files_dynamic_paths_and_paths_outside_the_project() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("project");
        fs::create_dir_all(root.join(".githooks")).unwrap();
        fs::write(dir.path().join("tests.log"), "Tests: 8 passed").unwrap();
        fs::write(root.join("app.log"), "Tests: 1 failed").unwrap();
        fs::write(
            root.join(".githooks/pre-commit"),
            "tee ../tests.log\ntee $LOGS/tests.log\ntee app.log",
        )
        .unwrap();
        #[cfg(unix)]
        std::os::unix::fs::symlink(dir.path(), root.join("logs")).unwrap();
        assert_eq!(detect(&root), None);
    }
}
