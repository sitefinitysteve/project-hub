use crate::workspace::{config, write_json};
use serde::{Deserialize, Serialize};
use std::{fs, io::ErrorKind, path::Path};

#[derive(Serialize, Deserialize)]
struct Resume {
    version: String,
    commands: Vec<String>,
}

#[tauri::command]
pub fn save_update_session(
    app: tauri::AppHandle,
    version: String,
    commands: Vec<String>,
) -> Result<(), String> {
    let path = config(&app)?.with_extension("resume.json");
    write_json(&path, &Resume { version, commands })
}

fn take(path: &Path, version: &str) -> Result<Option<Vec<String>>, String> {
    let data = match fs::read(path) {
        Ok(data) => data,
        Err(error) if error.kind() == ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(error.to_string()),
    };
    // Consume before starting anything. A cancelled Windows installer may
    // leave the previous version in place, so check the actual app version.
    fs::remove_file(path).map_err(|e| e.to_string())?;
    let resume: Resume = serde_json::from_slice(&data).map_err(|e| e.to_string())?;
    Ok((resume.version == version).then_some(resume.commands))
}

#[tauri::command]
pub fn take_update_session(app: tauri::AppHandle) -> Result<Option<Vec<String>>, String> {
    take(
        &config(&app)?.with_extension("resume.json"),
        env!("CARGO_PKG_VERSION"),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn session_applies_once_only_to_the_intended_version_even_if_empty() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("test.resume.json");
        for commands in [vec!["manual".to_string()], vec![]] {
            let save = || {
                write_json(
                    &path,
                    &Resume {
                        version: "1.0.4".into(),
                        commands: commands.clone(),
                    },
                )
                .unwrap()
            };
            save();
            assert_eq!(take(&path, "1.0.3").unwrap(), None);
            assert_eq!(take(&path, "1.0.4").unwrap(), None);
            save();
            assert_eq!(take(&path, "1.0.4").unwrap(), Some(commands.clone()));
            assert_eq!(take(&path, "1.0.4").unwrap(), None);
        }
    }
}
