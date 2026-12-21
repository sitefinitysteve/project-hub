use super::Markers;
use regex::Regex;
use serde::Serialize;
use std::sync::LazyLock;

#[derive(Debug, Default, PartialEq, Eq, Clone, Copy, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) enum Phase {
    #[default]
    Waiting,
    Running,
    Passed,
    Failed,
    Incomplete,
    Error,
}

#[derive(Clone, Default, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct ResultSummary {
    pub phase: Phase,
    pub suite: &'static str,
    pub passed: Option<u32>,
    pub failed: Option<u32>,
    pub blocked: bool,
    pub duration: Option<String>,
    #[serde(skip)]
    pub start: usize,
    #[serde(skip)]
    pub detail: usize,
}

static ANSI: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"\x1b(?:c|\[[0-?]*[ -/]*[@-~]|\][^\x07\x1b\n]*(?:\x07|\x1b\\)|[()][0-9A-B])")
        .unwrap()
});
static WATCH_FOOTER: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"^(?:PASS\s+Waiting|FAIL\s+Tests failed\. Watching) for file changes").unwrap()
});
static START: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)^(?:[🧪⚛️ ]*Running (Unit/Feature tests|scoped tests|Vitest|tests)\b|RERUN\b|(?:RUN|DEV)\s+v\d+\.|PHPUnit \d+\.|(?:PASS|FAIL)\s+\S+)").unwrap()
});
static SUMMARY: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"^(?:Tests\s*:?\s+\d+\s+(?:passed|failed|skipped|todo|pending|incomplete|risky)|test result: (?:ok|FAILED)\. \d+ passed;|(?:=+ )?\d+ (?:passed|failed)(?:, [^=]+)? in [\d.]+s|OK \(\d+ tests?,|Tests: \d+, Assertions:)").unwrap()
});
static NODE_OR_BUN: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^(?:(?:ℹ|#) (pass|fail) (\d+)|(\d+) (pass|fail))$").unwrap());
static COUNTS: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(\d+) (passed|failed|tests?)\b|(?:Errors|Failures): (\d+)").unwrap()
});
static DURATION: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"^(?:Duration\s*:?|Time:)\s+([\d.:]+\s*(?:ms|s|seconds)?)").unwrap()
});

pub(super) fn plain(bytes: &[u8]) -> String {
    ANSI.replace_all(&String::from_utf8_lossy(bytes), "")
        .replace("\r\n", "\n")
        .replace('\r', "\n")
}

#[cfg(test)]
pub(super) fn parse(text: &str, custom: Option<&Markers>) -> ResultSummary {
    parse_more(text, custom, ResultSummary::default(), 0)
}

pub(super) fn parse_more(
    text: &str,
    custom: Option<&Markers>,
    mut run: ResultSummary,
    mut offset: usize,
) -> ResultSummary {
    use Phase::*;
    for raw in text.split_inclusive('\n') {
        let line = raw.trim();
        let pos = offset;
        offset += raw.len();
        if line.is_empty() {
            continue;
        }
        if let Some(markers) = custom {
            if !markers.start.is_empty() && line.contains(&markers.start) {
                run = ResultSummary {
                    phase: Running,
                    start: pos,
                    detail: pos,
                    ..Default::default()
                };
            }
            if !markers.failed.is_empty() && line.contains(&markers.failed) {
                run.phase = Failed;
            } else if !markers.passed.is_empty() && line.contains(&markers.passed) {
                run.phase = Passed;
            }
            continue;
        }
        // Vitest prints PASS or FAIL again while it waits for the next edit.
        if WATCH_FOOTER.is_match(line) {
            continue;
        }
        if let Some(m) = START.captures(line) {
            let suite = match m.get(1).map(|s| s.as_str()) {
                Some("Unit/Feature tests") => "Unit & feature",
                Some("scoped tests") => "Scoped",
                Some("Vitest") => "Vitest",
                _ if line.starts_with("PHPUnit") => "PHPUnit",
                _ => "",
            };
            // The hook runs Vitest and PHP in a single commit attempt. Keep
            // one timer and dismissal while showing only the current suite.
            let next_stage = run.suite == "Vitest" && matches!(suite, "Scoped" | "Unit & feature");
            let nested = matches!(run.suite, "Scoped" | "Unit & feature")
                && (run.phase == Running || run.suite == "Scoped" && run.phase == Failed)
                && m.get(1).is_none();
            if !nested && (run.phase != Running || !suite.is_empty() || line.starts_with("RERUN")) {
                run = ResultSummary {
                    phase: Running,
                    start: if next_stage { run.start } else { pos },
                    detail: pos,
                    suite,
                    ..Default::default()
                };
            }
        } else if let Some(count) = NODE_OR_BUN.captures(line) {
            let (kind, value) = if let Some(kind) = count.get(1) {
                (kind.as_str(), &count[2])
            } else {
                (&count[4], &count[3])
            };
            if kind == "pass" {
                run.passed = value.parse().ok();
            } else {
                run.failed = value.parse().ok();
                run.phase = match run.failed {
                    Some(0) if run.passed.unwrap_or(0) > 0 => Passed,
                    Some(0) | None => Incomplete,
                    Some(_) => Failed,
                };
            }
        } else if SUMMARY.is_match(line) {
            for c in COUNTS.captures_iter(line) {
                let (counter, count) = if let Some(count) = c.get(3) {
                    (&mut run.failed, count.as_str())
                } else if &c[2] == "failed" {
                    (&mut run.failed, &c[1])
                } else {
                    (&mut run.passed, &c[1])
                };
                *counter = Some(
                    counter
                        .unwrap_or(0)
                        .saturating_add(count.parse().unwrap_or(0)),
                );
            }
            // A scoped hook can run several test paths in sequence. Only the
            // hook's closing message confirms that all of them passed.
            run.phase = if run.failed.unwrap_or(0) > 0 {
                Failed
            } else if matches!(run.suite, "Scoped" | "Vitest") {
                Running
            } else if run.passed.unwrap_or(0) > 0 {
                Passed
            } else {
                Incomplete
            };
        } else if line.contains("TESTS FAILED") && line.contains("COMMIT BLOCKED") {
            run.phase = Failed;
            run.blocked = true;
        } else if run.phase != Failed
            && (line
                .trim_start_matches(['✅', ' '])
                .starts_with("All tests passed!")
                || line
                    .trim_start_matches(['✅', ' '])
                    .starts_with("Scoped tests passed")
                || (run.suite == "Vitest" && line.contains("Pre-commit checks passed!")))
        {
            if line.contains("Scoped tests passed") {
                run.suite = "Scoped";
            }
            run.phase = Passed;
        } else if let Some(m) = DURATION.captures(line) {
            run.duration = Some(m[1].trim().to_string());
        }
    }
    run
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn terminal_links_preserve_only_the_visible_text() {
        assert_eq!(
            plain(b"\x1b]8;;file:///tmp/a.ts\x1b\\a.ts:10\x1b]8;;\x07\x1b(B\x1b[0m"),
            "a.ts:10"
        );
    }

    #[test]
    fn distinguishes_consecutive_suites_and_reports_a_blocked_commit() {
        let text = plain("⚛️  Running Vitest (React/TS unit tests)...\n RUN  v5.0.1\n Tests  32 passed (32)\n✅ Vitest tests passed!\n🧪 Running Unit/Feature tests (parallel)...\r\n......\nFAILED  Tests\\Feature\\Example\n\x1b[31mTests:    1 failed, 5744 passed (52178 assertions)\x1b[0m\nDuration: 288.86s\n❌ UNIT/FEATURE TESTS FAILED - COMMIT BLOCKED\n".as_bytes());
        let run = parse(&text, None);
        assert_eq!(run.phase, Phase::Failed);
        assert_eq!(run.suite, "Unit & feature");
        assert_eq!((run.passed, run.failed), (Some(5744), Some(1)));
        assert_eq!(run.duration, Some("288.86s".into()));
        assert!(run.blocked);
        assert!(text[run.detail..].starts_with("🧪"));
        assert_eq!(run.start, 0);
    }

    #[test]
    fn scoped_pass_requires_the_final_marker() {
        let partial = "🧪 Running scoped tests (parallel): tests/A tests/B\nTests: 12 passed\n";
        assert_eq!(parse(partial, None).phase, Phase::Running);
        let run = parse(
            &format!("{partial}Tests: 3 passed\n✅ Scoped tests passed (full suite NOT run here)"),
            None,
        );
        assert_eq!(run.phase, Phase::Passed);
        assert_eq!(run.passed, Some(15));
        assert_eq!(run.suite, "Scoped");
    }

    #[test]
    fn later_scoped_success_does_not_mask_a_failure() {
        let run = parse(
            "Running scoped tests (parallel): tests/A tests/B\nTests: 1 failed\nTests: 3 passed\n",
            None,
        );
        assert_eq!(run.phase, Phase::Failed);
        assert_eq!(run.failed, Some(1));
        assert_eq!(run.passed, Some(3));
    }

    #[test]
    fn matches_runner_summaries_and_ignores_other_checks() {
        for (log, phase, passed, failed) in [
            (
                "ℹ tests 1\nℹ pass 1\nℹ fail 0",
                Phase::Passed,
                Some(1),
                Some(0),
            ),
            ("# pass 8\n# fail 2", Phase::Failed, Some(8), Some(2)),
            ("  12 pass\n  0 fail", Phase::Passed, Some(12), Some(0)),
            (
                "=== 2 failed, 8 passed in 1.30s ===",
                Phase::Failed,
                Some(8),
                Some(2),
            ),
            (
                "PHPUnit 12.0.1\nOK (10 tests, 21 assertions)",
                Phase::Passed,
                Some(10),
                None,
            ),
            (
                "Tests: 8, Assertions: 10, Errors: 2, Failures: 1.",
                Phase::Failed,
                None,
                Some(3),
            ),
            (
                "FAIL src/cart.test.ts\nTests:  1 failed, 3 skipped, 7 passed, 11 total",
                Phase::Failed,
                Some(7),
                Some(1),
            ),
            (
                " RUN  v5.0.1\n Test Files  1 passed (1)\n Tests  4 passed (4)",
                Phase::Passed,
                Some(4),
                None,
            ),
            (
                "Skipping PHP tests\nLint failed - COMMIT BLOCKED",
                Phase::Waiting,
                None,
                None,
            ),
            ("Tests: 1 skipped", Phase::Incomplete, None, None),
        ] {
            let run = parse(log, None);
            assert_eq!(
                (run.phase, run.passed, run.failed),
                (phase, passed, failed),
                "{log}"
            );
        }
    }

    #[test]
    fn custom_messages_are_literal_and_replace_default_rules() {
        let markers = Markers {
            start: "begin.*".into(),
            passed: "complete!".into(),
            failed: "broken?".into(),
        };
        let run = |s| parse(s, Some(&markers)).phase;
        assert_eq!(run("begin...\nTests: 1 passed"), Phase::Waiting);
        assert_eq!(run("begin.*\ncomplete!"), Phase::Passed);
        assert_eq!(run("begin.*\nbroken?"), Phase::Failed);
        assert_eq!(run("begin.*\ncomplete!\nbegin.*"), Phase::Running);
    }
}
