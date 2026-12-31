use crate::workspace::{read_projects, Project};
use serde::Deserialize;
use std::path::{Path, PathBuf};

mod editors;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Target {
    EditorApp,
    FileManagerApp,
}

fn application(project: &Project, target: Target) -> Result<PathBuf, String> {
    let custom = match target {
        Target::EditorApp => &project.editor_app,
        Target::FileManagerApp => &project.file_manager_app,
    };
    if let Some(value) = custom {
        let path = Path::new(value);
        let extension = if cfg!(windows) { "exe" } else { "app" };
        if path.is_absolute()
            && path
                .extension()
                .is_some_and(|ext| ext.eq_ignore_ascii_case(extension))
            && (if cfg!(windows) {
                path.is_file()
            } else {
                path.is_dir()
            })
        {
            return Ok(path.into());
        }
        return Err(format!(
            "Application unavailable. Choose another app in Configure Open In… ({value})"
        ));
    }
    default_application(target)
}

fn default_application(target: Target) -> Result<PathBuf, String> {
    match target {
        Target::EditorApp => match editors::installed().into_iter().next() {
            Some(editor) => Ok(editor.path),
            // Launch Services can still find VS Code outside the Applications folders.
            None if !cfg!(windows) => Ok("Visual Studio Code".into()),
            None => Err("No code editor found. Choose one in Configure Open In…".into()),
        },
        #[cfg(not(windows))]
        Target::FileManagerApp => Ok("Finder".into()),
        #[cfg(windows)]
        Target::FileManagerApp => std::env::var_os("WINDIR")
            .map(|dir| PathBuf::from(dir).join("explorer.exe"))
            .ok_or_else(|| "Could not locate Windows Explorer.".into()),
    }
}

#[tauri::command]
pub async fn installed_editors() -> Result<Vec<editors::Editor>, String> {
    tauri::async_runtime::spawn_blocking(editors::installed)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn open_project(app: tauri::AppHandle, id: String, target: Target) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let project = read_projects(&app)?
            .into_iter()
            .find(|p| p.id == id)
            .ok_or("Project unavailable")?;
        let path = Path::new(&project.path);
        if !path.is_absolute() || !path.is_dir() {
            return Err("Folder unavailable".into());
        }
        let program = application(&project, target)?;
        #[cfg(windows)]
        let result = std::process::Command::new(&program)
            .arg(path)
            .spawn()
            .map(|_| ());
        #[cfg(not(windows))]
        let result = tauri_plugin_opener::open_path(path, Some(program.to_string_lossy()));
        result.map_err(|e| format!("Could not open in {}. {e}", program.display()))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::fs;

    #[test]
    fn overrides_are_per_project_and_require_an_application() {
        let root = tempfile::tempdir().unwrap();
        let app = if cfg!(windows) {
            let exe = root.path().join("Example App.exe");
            fs::write(&exe, "").unwrap();
            exe
        } else {
            let bundle = root.path().join("Example App.app");
            fs::create_dir(&bundle).unwrap();
            bundle
        };
        let original: Project = serde_json::from_value(json!({
            "id": "p", "path": root.path(), "commands": []
        }))
        .unwrap();
        let mut custom = original.clone();
        custom.file_manager_app = Some(app.to_string_lossy().into_owned());
        assert_eq!(application(&custom, Target::FileManagerApp).unwrap(), app);
        assert_ne!(application(&original, Target::FileManagerApp).unwrap(), app);
        assert!(custom.editor_app.is_none());
        custom.editor_app = Some("relative.sh".into());
        assert!(application(&custom, Target::EditorApp).is_err());
        custom.editor_app = Some(root.path().to_string_lossy().into_owned());
        assert!(application(&custom, Target::EditorApp).is_err());
    }
}
