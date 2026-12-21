use super::{read_manifest, Manifest, Script};
use serde_json::Value;
use std::path::Path;

pub(super) fn discover(dir: &Path, directory: &str, result: &mut Vec<Manifest>) {
    let has_vscode = dir
        .join(".vscode")
        .symlink_metadata()
        .is_ok_and(|m| m.is_dir());
    for file in [".vscode/tasks.json", ".vscode/.tasks.json", ".tasks.json"] {
        if !has_vscode && file.starts_with(".vscode/") {
            continue;
        }
        let Some(bytes) = read_manifest(&dir.join(file)) else {
            continue;
        };
        let Ok(config) = serde_json_lenient::from_slice::<Value>(
            bytes.strip_prefix(b"\xef\xbb\xbf").unwrap_or(&bytes),
        ) else {
            continue;
        };
        let platform = if cfg!(windows) { "windows" } else { "osx" };
        let Some(tasks) = config[platform]
            .get("tasks")
            .unwrap_or(&config["tasks"])
            .as_array()
        else {
            continue;
        };
        let scripts: Vec<_> = tasks
            .iter()
            .filter_map(|task| script(task, &config, dir, directory, platform))
            .collect();
        if !scripts.is_empty() {
            result.push(Manifest {
                directory: directory.into(),
                file: file.into(),
                runner: None,
                scripts,
            });
        }
    }
}

fn quote(value: &str, windows: bool) -> String {
    if !value.is_empty()
        && value
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || b"._:/-".contains(&c))
    {
        return value.into();
    }
    let escape = if windows { "''" } else { "'\\''" };
    format!("'{}'", value.replace('\'', escape))
}

fn executable(path: &str, windows: bool) -> String {
    let word = quote(path, windows);
    if windows && word.starts_with('\'') {
        format!("& {word}")
    } else {
        word
    }
}

// Quote the whole expanded path once, including any suffix after the variable.
fn shell_command(mut command: &str, root: &str, windows: bool) -> Option<String> {
    let mut body = String::new();
    while let Some((before, after)) = command.split_once("${workspaceFolder}") {
        let (prefix, suffix) = if let Some(mark @ ('"' | '\'')) = before.chars().next_back() {
            let (suffix, rest) = after.split_once(mark)?;
            command = rest;
            (&before[..before.len() - 1], suffix)
        } else {
            let end = after
                .find(|c: char| c.is_whitespace() || ";&|<>".contains(c))
                .unwrap_or(after.len());
            command = &after[end..];
            (before, &after[..end])
        };
        if !prefix.is_empty() && !prefix.ends_with(char::is_whitespace) {
            return None;
        }
        body.push_str(prefix);
        let path = format!("{root}{suffix}");
        if body.is_empty() {
            body.push_str(&executable(&path, windows));
        } else {
            body.push_str(&quote(&path, windows));
        }
    }
    body.push_str(command);
    Some(body)
}

fn script(
    task: &Value,
    config: &Value,
    dir: &Path,
    directory: &str,
    platform: &str,
) -> Option<Script> {
    let windows = platform == "windows";
    let layers = [&task[platform], task, &config[platform], config];
    let field = |key: &str| layers.iter().find_map(|layer| layer.get(key));
    let option = |key: &str| layers.iter().find_map(|layer| layer["options"].get(key));
    // Do not silently drop prerequisites or run a task with a different environment.
    if field("dependsOn").is_some() || option("env").is_some() || option("shell").is_some() {
        return None;
    }
    let kind = field("type").map_or(Some("shell"), Value::as_str)?;
    let label = task["label"]
        .as_str()
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let root = dir.to_str()?;
    let expand = |s: &str| s.replace("${workspaceFolder}", root);
    let (name, mut body) = match kind {
        "npm" => {
            let key = field("script")?.as_str()?.trim();
            if key.is_empty() || key.starts_with('-') {
                return None;
            }
            (
                label.unwrap_or(key),
                format!("npm run {}", quote(key, windows)),
            )
        }
        "shell" | "process" => {
            let command = field("command")?.as_str()?.trim();
            if command.is_empty() {
                return None;
            }
            let body = if kind == "process" {
                executable(&expand(command), windows)
            } else {
                shell_command(command, root, windows)?
            };
            (label?, body)
        }
        _ => return None,
    };
    if let Some(args) = field("args") {
        for arg in args.as_array()? {
            body.push(' ');
            body.push_str(&quote(&expand(arg.as_str()?), windows));
        }
    }
    let cwd = option("cwd").or_else(|| if kind == "npm" { field("path") } else { None });
    let mut working = directory.to_owned();
    if let Some(cwd) = cwd {
        let cwd = cwd.as_str()?;
        let relative = cwd
            .strip_prefix("${workspaceFolder}")
            .filter(|s| s.is_empty() || s.starts_with(['/', '\\']));
        let path = relative
            .map(|s| s.trim_start_matches(['/', '\\']))
            .unwrap_or(cwd);
        if !path.is_empty() && path != "." {
            working = Path::new(directory).join(path).to_str()?.replace('\\', "/");
        }
    }
    if [name, &body, &working]
        .iter()
        .any(|s| s.contains('\0') || s.contains("${"))
    {
        return None;
    }
    Some(Script(
        name.into(),
        body,
        (working != directory).then_some(working),
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::fs;

    #[test]
    fn scans_jsonc_in_workspace_folders_without_running_tasks() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path();
        fs::create_dir_all(root.join("apps/web/.vscode")).unwrap();
        fs::write(root.join("apps/web/.vscode/tasks.json"), r#"{
            // These tasks share a source but run in different folders.
            "version": "2.0.0",
            "tasks": [
                {"label":"Dev","type":"shell","command":"touch never-run","runOptions":{"runOn":"folderOpen"}},
                {"label":"Test","type":"process","command":"node","args":["test suite.js",],
                 "options":{"cwd":"${workspaceFolder}/client"}},
                {"type":"npm","script":"lint","path":"api"},
                {"label":"Compound","dependsOn":["Dev","Test"]},
                {"type":"shell","label":"Prompt","command":"echo ${input:answer}"},
                {"label":"Bad","command":"node","args":[42]},
            ],
        }"#).unwrap();
        let catalog = super::super::scan(root.into(), None);
        assert_eq!(catalog.len(), 1);
        assert_eq!(
            serde_json::to_value(&catalog[0]).unwrap(),
            json!({
                "file":".vscode/tasks.json", "directory":"apps/web", "runner":null,
                "scripts":[["Dev","touch never-run"],["Test","node 'test suite.js'","apps/web/client"],
                           ["lint","npm run lint","apps/web/api"]]
            })
        );
        assert!(!root.join("apps/web/never-run").exists());
    }

    #[test]
    fn malformed_files_do_not_hide_other_sources_or_dotfiles() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path();
        fs::create_dir(root.join(".vscode")).unwrap();
        fs::write(root.join(".vscode/tasks.json"), "{").unwrap();
        for file in [".tasks.json", ".vscode/.tasks.json"] {
            fs::write(
                root.join(file),
                r#"{"tasks":[{"label":"Build","command":"npm run build"}]}"#,
            )
            .unwrap();
        }
        fs::write(
            root.join("package.json"),
            r#"{"scripts":{"build":"vite build"}}"#,
        )
        .unwrap();
        let catalog = super::super::scan(root.into(), None);
        assert_eq!(
            catalog.iter().map(|m| m.file.as_str()).collect::<Vec<_>>(),
            [".vscode/.tasks.json", ".tasks.json", "package.json"]
        );
    }

    #[test]
    fn expands_quoted_workspace_paths_once() {
        assert_eq!(
            shell_command(
                r#"cd "${workspaceFolder}/my app" && npm test"#,
                "/my project",
                false
            )
            .unwrap(),
            "cd '/my project/my app' && npm test"
        );
        assert_eq!(
            shell_command(
                r#"${workspaceFolder}\tools\build.exe --watch"#,
                r#"C:\My Project"#,
                true
            )
            .unwrap(),
            r#"& 'C:\My Project\tools\build.exe' --watch"#
        );
    }

    #[test]
    fn uses_the_current_platform_and_quotes_process_arguments() {
        let task = json!({
            "label":"Build", "type":"process", "command":"build", "args":["default"],
            "windows":{"command":"C:\\Program Files\\Build.exe","args":["it's here","--watch",""]},
            "osx":{"args":["${workspaceFolder}/it's here"]},
        });
        let config = json!({"windows":{"options":{"cwd":"${workspaceFolder}\\src"}}});
        let dir = Path::new("/my project");
        let win = script(&task, &config, dir, "", "windows").unwrap();
        assert_eq!(
            win.1,
            r#"& 'C:\Program Files\Build.exe' 'it''s here' --watch ''"#
        );
        assert_eq!(win.2.as_deref(), Some("src"));
        let mac = script(&task, &config, dir, "", "osx").unwrap();
        assert_eq!(mac.1, r#"build '/my project/it'\''s here'"#);
        assert_eq!(mac.2, None);
    }
}
