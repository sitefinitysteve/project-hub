use super::Script;
use rusqlite::{Connection, OpenFlags};
use serde_json::Value;
use std::{path::Path, time::Duration};

pub(super) fn scripts(home: &Path, root: &Path) -> Option<Vec<Script>> {
    let data = home.join("userdata");
    // The old database can remain after migration. Never mix in its stale commands.
    let path = ["statev2.sqlite", "state.sqlite"]
        .map(|name| data.join(name))
        .into_iter()
        .find(|path| path.is_file())?;
    let db = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY).ok()?;
    db.busy_timeout(Duration::from_millis(150)).ok()?;

    let canonical = dunce::canonicalize(root).ok();
    let roots = [root, canonical.as_deref().unwrap_or(root)].map(|path| {
        let path = path.to_string_lossy();
        if cfg!(windows) {
            path.replace('\\', "/").trim_end_matches('/').to_owned()
        } else {
            path.trim_end_matches('/').to_owned()
        }
    });
    let column = if cfg!(windows) {
        "rtrim(replace(workspace_root, '\\', '/'), '/') COLLATE NOCASE"
    } else {
        "rtrim(workspace_root, '/')"
    };
    let sql = format!(
        "SELECT scripts_json FROM projection_projects
         WHERE deleted_at IS NULL AND {column} IN (?1, ?2)
         ORDER BY updated_at DESC LIMIT 1"
    );
    let json: String = db.query_row(&sql, roots, |row| row.get(0)).ok()?;
    let entries: Vec<Value> = serde_json::from_str(&json).ok()?;
    let mut scripts = vec![];
    for entry in entries {
        let (Some(name), Some(command)) = (entry["name"].as_str(), entry["command"].as_str())
        else {
            continue;
        };
        if !name.trim().is_empty() && !command.trim().is_empty() && !command.contains('\0') {
            scripts.push(Script(name.trim().to_owned(), command.to_owned(), None));
        }
    }
    (!scripts.is_empty()).then_some(scripts)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::fs;

    #[test]
    fn discovers_only_panel_scripts_for_this_root_without_running_them() {
        let home = tempfile::tempdir().unwrap();
        let data = home.path().join("userdata");
        let root = home.path().join("Steve's Project");
        fs::create_dir(&data).unwrap();
        fs::create_dir(&root).unwrap();
        assert!(scripts(home.path(), &root).is_none());
        assert_eq!(fs::read_dir(&data).unwrap().count(), 0);

        let legacy = data.join("state.sqlite");
        let db = Connection::open(&legacy).unwrap();
        db.execute_batch(
            "CREATE TABLE projection_projects (
            workspace_root TEXT, scripts_json TEXT, deleted_at TEXT, updated_at TEXT
        )",
        )
        .unwrap();
        let body = "touch never-run\necho 'done'";
        let panel = json!([
            {"name":"Build & Run","command":body,"runOnWorktreeCreate":true,"runOnSettle":true},
            {"name":"Build & Run","command":"npm test"},
            {"name":"Empty","command":" "}, null, {"command":42}
        ]);
        db.execute(
            "INSERT INTO projection_projects VALUES (?1, ?2, NULL, '1')",
            (root.to_str(), panel.to_string()),
        )
        .unwrap();
        db.execute("INSERT INTO projection_projects VALUES (?1, '[]', 'deleted', '3'), (?2, '[]', NULL, '4')",
            (root.to_str(), root.join("other").to_str())).unwrap();
        drop(db);
        let expected = vec![
            Script("Build & Run".into(), body.into(), None),
            Script("Build & Run".into(), "npm test".into(), None),
        ];
        assert_eq!(scripts(home.path(), &root).unwrap(), expected);
        assert!(scripts(home.path(), home.path()).is_none());

        let current = data.join("statev2.sqlite");
        fs::copy(&legacy, &current).unwrap();
        let db = Connection::open(&current).unwrap();
        db.execute_batch("PRAGMA journal_mode=WAL;").unwrap();
        let results = super::super::scan(root.clone(), Some(home.path()));
        assert_eq!(results.len(), 1);
        assert_eq!(results[0].file, "T3 Code");
        assert_eq!(results[0].runner, None);
        assert_eq!(results[0].scripts, expected);
        assert!(!root.join("never-run").exists());

        db.execute(
            "UPDATE projection_projects SET scripts_json = 'invalid'",
            [],
        )
        .unwrap();
        fs::write(root.join("package.json"), r#"{"scripts":{"dev":"test"}}"#).unwrap();
        let results = super::super::scan(root, Some(home.path()));
        assert_eq!(results.len(), 1);
        assert_eq!(results[0].file, "package.json");
    }
}
