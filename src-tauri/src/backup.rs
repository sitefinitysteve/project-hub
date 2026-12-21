use crate::workspace::{config, write_json, Project};
use serde::{Deserialize, Serialize};
use std::{collections::HashSet, fs, path::Path};
use tauri::{Manager, WebviewWindow};
use tauri_plugin_dialog::DialogExt;

#[derive(Serialize, Deserialize)]
#[serde(untagged)]
pub enum Configuration {
    Projects(Vec<Project>),
    #[serde(rename_all = "camelCase")]
    Backup {
        version: u32,
        projects: Vec<Project>,
        sidebar_width: f64,
        diff_view: String,
        hardware_acceleration: bool,
    },
}

fn read_backup(path: &Path) -> Result<Configuration, String> {
    let bytes = fs::read(path).map_err(|e| e.to_string())?;
    let data = serde_json::from_slice(&bytes)
        .map_err(|_| "Choose a valid Project Hub configuration or projects.json file.")?;
    let projects = match &data {
        Configuration::Projects(projects) => projects,
        Configuration::Backup {
            version: 1,
            projects,
            ..
        } => projects,
        Configuration::Backup { .. } => {
            return Err("Unsupported Project Hub backup version.".into())
        }
    };

    // Projects and commands share one selection namespace. Sessions are keyed by command ID.
    let mut ids = HashSet::new();
    for project in projects {
        if project.id.trim().is_empty()
            || !ids.insert(&project.id)
            || project.path.trim().is_empty()
        {
            return Err("Each project needs a unique ID and a folder path.".into());
        }
        for command in &project.commands {
            if command.id.trim().is_empty()
                || !ids.insert(&command.id)
                || command.script.trim().is_empty()
                || command.name.trim().is_empty()
                || !matches!(command.notifications.as_str(), "All" | "Important" | "None")
            {
                return Err(format!("Invalid or duplicate command in {}.", project.path));
            }
        }
    }
    Ok(data)
}

#[tauri::command]
pub async fn import_configuration(window: WebviewWindow) -> Result<Option<Configuration>, String> {
    let Some(file) = window
        .dialog()
        .file()
        .set_parent(&window)
        .set_title("Import Configuration")
        .add_filter("Project Hub configuration", &["json"])
        .blocking_pick_file()
    else {
        return Ok(None);
    };
    let path = file.into_path().map_err(|e| e.to_string())?;
    read_backup(&path).map(Some)
}

#[tauri::command]
pub async fn export_configuration(
    window: WebviewWindow,
    projects: Vec<Project>,
    sidebar_width: f64,
    diff_view: String,
    hardware_acceleration: bool,
) -> Result<bool, String> {
    let Some(file) = window
        .dialog()
        .file()
        .set_parent(&window)
        .set_title("Export Configuration")
        .set_file_name("project-hub.json")
        .add_filter("Project Hub configuration", &["json"])
        .blocking_save_file()
    else {
        return Ok(false);
    };
    let path = file.into_path().map_err(|e| e.to_string())?;
    let live = config(window.app_handle())?;
    if path == live
        || path
            .canonicalize()
            .is_ok_and(|p| Some(p) == live.canonicalize().ok())
    {
        return Err("Choose a location other than Project Hub’s active settings file.".into());
    }
    write_json(
        &path,
        &Configuration::Backup {
            version: 1,
            projects,
            sidebar_width,
            diff_view,
            hardware_acceleration,
        },
    )?;
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn round_trip_preserves_every_setting_and_accepts_plain_projects() {
        let folder = tempfile::tempdir().unwrap();
        let backup = folder.path().join("project-hub.json");
        let legacy = folder.path().join("projects.json");
        let projects = json!([
            {
                "id": "p", "path": folder.path(), "alias": "My App", "iconPath": "icon.png",
                "testMonitor": {"disabled":true,"path":"","onlyActive":false,"notifications":"failures"},
                "editorApp": "/Applications/Editor.app", "fileManagerApp": "/Applications/Bloom.app",
                "commands": [{
                    "id": "c", "name": "Watch", "script": "touch never-run", "directory": "src",
                    "autoStart": true, "autoRestart": true, "notifications": "All", "patterns": ["**/*.ts"]
                }]
            },
            {"id": "other", "path": "D:\\Dev\\App", "alias": null, "iconPath": null, "commands": []}
        ]);
        write_json(&legacy, &projects).unwrap();
        let Configuration::Projects(list) = read_backup(&legacy).unwrap() else {
            panic!("Expected a plain project list");
        };
        let data = Configuration::Backup {
            version: 1,
            projects: list,
            sidebar_width: 271.5,
            diff_view: "Full File".into(),
            hardware_acceleration: false,
        };
        write_json(&backup, &data).unwrap();
        assert_eq!(
            serde_json::to_value(read_backup(&backup).unwrap()).unwrap(),
            json!({"version": 1, "projects": projects, "sidebarWidth": 271.5, "diffView": "Full File", "hardwareAcceleration": false})
        );
        assert!(!folder.path().join("never-run").exists());
    }

    #[test]
    fn rejects_malformed_backups_and_conflicting_ids() {
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("import.json");
        let project = json!({"id": "p", "path": "folder", "commands": []});
        for bad in [
            json!({"projects": []}),
            json!({"version": 2, "projects": [], "sidebarWidth": 274, "diffView": "Split", "hardwareAcceleration": true}),
            json!([project, project]),
            json!([{"id": "p", "path": "folder", "commands": [{
                "id": "p", "name": "Test", "script": "test", "directory": "",
                "autoStart": false, "autoRestart": false, "notifications": "None", "patterns": []
            }]}]),
        ] {
            write_json(&path, &bad).unwrap();
            assert!(read_backup(&path).is_err());
        }
    }
}
