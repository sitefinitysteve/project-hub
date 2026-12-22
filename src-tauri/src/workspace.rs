use base64::{engine::general_purpose::STANDARD, Engine};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    fs,
    path::{Path, PathBuf},
    sync::RwLock,
};
use tauri::Manager;
mod t3;
mod vscode;

#[derive(Default)]
pub struct ProjectCache(RwLock<Option<Vec<Project>>>);

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Project {
    pub id: String,
    pub path: String,
    pub alias: Option<String>,
    pub icon_path: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub editor_app: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub file_manager_app: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub test_monitor: Option<crate::test_monitor::Settings>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub sidebar_order: Vec<String>,
    pub commands: Vec<Command>,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Command {
    pub id: String,
    pub name: String,
    pub script: String,
    pub directory: String,
    pub auto_start: bool,
    pub auto_restart: bool,
    pub notifications: String,
    pub patterns: Vec<String>,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub description: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub service_url: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub health_path: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub ready_text: String,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub dependencies: Vec<String>,
}

pub fn config(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    #[cfg(debug_assertions)]
    if let Some(path) = std::env::var_os("PROJECT_HUB_TEST_CONFIG") {
        return Ok(path.into());
    }
    Ok(app
        .path()
        .app_config_dir()
        .map_err(|e| e.to_string())?
        .join("projects.json"))
}
fn write_config(path: &Path, projects: &[Project]) -> Result<(), String> {
    write_json(path, projects)
}
pub fn write_json(path: &Path, data: &(impl Serialize + ?Sized)) -> Result<(), String> {
    let dir = path.parent().ok_or("Invalid settings path")?;
    fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let mut temp = tempfile::NamedTempFile::new_in(dir).map_err(|e| e.to_string())?;
    serde_json::to_writer_pretty(&mut temp, data).map_err(|e| e.to_string())?;
    temp.persist(path).map_err(|e| e.to_string())?;
    Ok(())
}
fn read_config(path: &Path) -> Result<Vec<Project>, String> {
    serde_json::from_slice(&fs::read(path).map_err(|e| e.to_string())?)
        .map_err(|e| format!("Could not read {}: {e}", path.display()))
}
pub fn read_projects(app: &tauri::AppHandle) -> Result<Vec<Project>, String> {
    if let Some(cache) = app.try_state::<ProjectCache>() {
        if let Some(projects) = cache.0.read().unwrap().as_ref() {
            return Ok(projects.clone());
        }
    }
    let path = config(app)?;
    let projects = if path.try_exists().map_err(|e| e.to_string())? {
        read_config(&path)?
    } else {
        #[cfg(target_os = "macos")]
        {
            if !(cfg!(debug_assertions) && std::env::var_os("PROJECT_HUB_TEST_CONFIG").is_some()) {
                let legacy = app
                    .path()
                    .data_dir()
                    .map_err(|e| e.to_string())?
                    .join("Project Hub/projects.json");
                if legacy.try_exists().map_err(|e| e.to_string())? {
                    let projects = read_config(&legacy)?;
                    write_config(&path, &projects)?;
                    if let Some(cache) = app.try_state::<ProjectCache>() {
                        *cache.0.write().unwrap() = Some(projects.clone());
                    }
                    return Ok(projects);
                }
            }
        }
        vec![]
    };
    if let Some(cache) = app.try_state::<ProjectCache>() {
        *cache.0.write().unwrap() = Some(projects.clone());
    }
    Ok(projects)
}
#[tauri::command]
pub async fn load(app: tauri::AppHandle) -> Result<Vec<Project>, String> {
    tauri::async_runtime::spawn_blocking(move || read_projects(&app))
        .await
        .map_err(|e| e.to_string())?
}
#[tauri::command]
pub async fn save(app: tauri::AppHandle, projects: Vec<Project>) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        write_config(&config(&app)?, &projects)?;
        if let Some(cache) = app.try_state::<ProjectCache>() {
            *cache.0.write().unwrap() = Some(projects);
        }
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())?
}
#[tauri::command]
pub async fn folders(paths: Vec<String>) -> Vec<String> {
    tauri::async_runtime::spawn_blocking(move || {
        paths
            .into_iter()
            .filter(|p| Path::new(p).is_dir())
            .collect()
    })
    .await
    .unwrap_or_default()
}
fn children(dir: &Path) -> Vec<PathBuf> {
    let mut items: Vec<_> = fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .filter(|e| e.file_type().is_ok_and(|t| t.is_dir()))
        .filter(|e| {
            let name = e.file_name();
            let n = name.to_string_lossy();
            !n.starts_with('.')
                && ![
                    "node_modules",
                    "vendor",
                    "Pods",
                    "dist",
                    "build",
                    "target",
                    "coverage",
                    "storage",
                    "public",
                    "DerivedData",
                ]
                .contains(&n.as_ref())
        })
        .map(|e| e.path())
        .collect();
    items.sort();
    items
}

#[derive(Serialize)]
pub struct Manifest {
    directory: String,
    file: String,
    runner: Option<String>,
    scripts: Vec<Script>,
}

// A task may override the working directory of its manifest.
#[derive(Debug, PartialEq, Serialize)]
struct Script(
    String,
    String,
    #[serde(skip_serializing_if = "Option::is_none")] Option<String>,
);

fn read_manifest(path: &Path) -> Option<Vec<u8>> {
    let meta = path.symlink_metadata().ok()?;
    if !meta.is_file() || meta.len() > 4 * 1024 * 1024 {
        return None;
    }
    fs::read(path).ok()
}
fn manager(dir: &Path, manifest: &Value, fallback: &str) -> String {
    if let Some(runner) = manifest["packageManager"]
        .as_str()
        .and_then(|s| s.split('@').next())
    {
        if ["bun", "npm", "pnpm", "yarn"].contains(&runner) {
            return runner.into();
        }
    }
    for (file, runner) in [
        ("bun.lock", "bun"),
        ("bun.lockb", "bun"),
        ("pnpm-lock.yaml", "pnpm"),
        ("yarn.lock", "yarn"),
        ("package-lock.json", "npm"),
        ("npm-shrinkwrap.json", "npm"),
    ] {
        if dir.join(file).is_file() {
            return runner.into();
        }
    }
    fallback.into()
}
#[tauri::command]
pub async fn discover(path: PathBuf) -> Vec<Manifest> {
    let home = std::env::var_os("T3CODE_HOME")
        .filter(|p| !p.is_empty())
        .map(PathBuf::from)
        .or_else(|| dirs::home_dir().map(|p| p.join(".t3")));
    tauri::async_runtime::spawn_blocking(move || scan(path, home.as_deref()))
        .await
        .unwrap_or_default()
}
fn scan(path: PathBuf, t3_home: Option<&Path>) -> Vec<Manifest> {
    let mut dirs = children(&path);
    for name in ["apps", "packages", "services"] {
        let base = path.join(name);
        if dirs.contains(&base) {
            dirs.extend(children(&base))
        }
    }
    dirs.insert(0, path.clone());
    let mut result = Vec::new();
    if let Some(scripts) = t3_home.and_then(|home| t3::scripts(home, &path)) {
        result.push(Manifest {
            directory: String::new(),
            file: "T3 Code".into(),
            runner: None,
            scripts,
        });
    }
    let mut fallback = manager(&path, &Value::Null, "npm");
    for dir in dirs {
        let directory = dir
            .strip_prefix(&path)
            .unwrap()
            .to_string_lossy()
            .replace('\\', "/");
        vscode::discover(&dir, &directory, &mut result);
        for file in ["package.json", "composer.json"] {
            let Some(json) = read_manifest(&dir.join(file))
                .and_then(|b| serde_json::from_slice::<Value>(&b).ok())
            else {
                continue;
            };
            let runner = if file == "composer.json" {
                "composer".into()
            } else {
                manager(&dir, &json, &fallback)
            };
            if dir == path && file == "package.json" {
                fallback = runner.clone()
            }
            let Some(entries) = json["scripts"].as_object() else {
                continue;
            };
            let mut scripts = vec![];
            for (name, value) in entries {
                if name.is_empty() || name.starts_with('-') || name.chars().any(char::is_control) {
                    continue;
                }
                let body = if let Some(s) = value.as_str() {
                    s.to_string()
                } else if runner == "composer" {
                    value
                        .as_array()
                        .into_iter()
                        .flatten()
                        .filter_map(Value::as_str)
                        .collect::<Vec<_>>()
                        .join(" → ")
                } else {
                    continue;
                };
                if !body.trim().is_empty() {
                    scripts.push(Script(name.clone(), body, None))
                }
            }
            if !scripts.is_empty() {
                result.push(Manifest {
                    directory: directory.clone(),
                    file: file.into(),
                    runner: Some(runner),
                    scripts,
                })
            }
        }
    }
    result
}
fn image(path: &Path) -> Option<String> {
    let format = match path.extension()?.to_str()?.to_ascii_lowercase().as_str() {
        "jpg" | "jpeg" => "jpeg",
        "png" => "png",
        "ico" => "x-icon",
        "webp" => "webp",
        "svg" => "svg+xml",
        "gif" => "gif",
        _ => return None,
    };
    let info = path.metadata().ok()?;
    if !info.is_file() || info.len() > 8_000_000 {
        return None;
    }
    Some(format!(
        "data:image/{format};base64,{}",
        STANDARD.encode(fs::read(path).ok()?)
    ))
}
#[tauri::command]
pub async fn icon(path: PathBuf, custom: Option<PathBuf>) -> Option<String> {
    tauri::async_runtime::spawn_blocking(move || find_icon(path, custom))
        .await
        .ok()
        .flatten()
}

fn find_icon(path: PathBuf, custom: Option<PathBuf>) -> Option<String> {
    if let Some(img) = custom.and_then(|p| image(&p)) {
        return Some(img);
    }
    for dir in std::iter::once(path.clone()).chain(children(&path).into_iter().take(20)) {
        for sub in ["public", "", "static", "app", "src/app", "web"] {
            let parent = if sub.is_empty() {
                dir.clone()
            } else {
                let candidate = dir.join(sub);
                if !candidate.is_dir() {
                    continue;
                }
                candidate
            };
            for file in [
                "favicon.svg",
                "favicon-32.png",
                "favicon.png",
                "apple-touch-icon.png",
                "favicon.ico",
                "icon.png",
                "icon.svg",
            ] {
                if let Some(img) = image(&parent.join(file)) {
                    return Some(img);
                }
            }
        }
        for file in [
            "assets/icon.png",
            "assets/images/icon.png",
            "assets/adaptive-icon.png",
            "src-tauri/icons/icon.png",
            "android/app/src/main/res/mipmap-xxxhdpi/ic_launcher.png",
            "App_Resources/Android/src/main/res/mipmap-xxxhdpi/ic_launcher.png",
        ] {
            if let Some(img) = image(&dir.join(file)) {
                return Some(img);
            }
        }
        for sub in [
            "",
            "App_Resources/iOS",
            "ios/Runner",
            "ios/App/App",
            "ios",
            "macOS",
            "assets/AppIcons",
        ] {
            let root = dir.join(sub).join("Assets.xcassets/AppIcon.appiconset");
            if let Some(img) = fs::read_dir(root)
                .into_iter()
                .flatten()
                .flatten()
                .find_map(|e| image(&e.path()))
            {
                return Some(img);
            }
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn import_alias_and_removal_leave_project_intact() {
        let folder = tempfile::tempdir().unwrap();
        let config = tempfile::tempdir().unwrap();
        let settings = config.path().join("projects.json");
        let root = folder.path();
        let manifest = r#"{"packageManager":"pnpm@10","scripts":{"dev":"touch never-run"}}"#;
        fs::write(root.join("package.json"), manifest).unwrap();
        for sub in ["apps/api", "vendor"] {
            fs::create_dir_all(root.join(sub)).unwrap();
            fs::write(
                root.join(sub).join("composer.json"),
                r#"{"scripts":{"test":["one","two"]}}"#,
            )
            .unwrap();
        }
        let catalog = scan(root.into(), Some(config.path()));
        assert_eq!(catalog.len(), 2);
        assert_eq!(catalog[0].runner.as_deref(), Some("pnpm"));
        assert_eq!(catalog[1].directory, "apps/api");
        assert_eq!(catalog[1].scripts[0].1, "one → two");
        fs::write(
            &settings,
            serde_json::to_vec(&serde_json::json!([{"id":"p","path":root,"commands":[]}])).unwrap(),
        )
        .unwrap();
        let mut projects = read_config(&settings).unwrap();
        assert!(projects[0].sidebar_order.is_empty());
        projects[0].sidebar_order = vec!["tests".into(), "changes".into()];
        projects[0].alias = Some("Demo".into());
        write_config(&settings, &projects).unwrap();
        let saved = read_config(&settings).unwrap();
        assert_eq!(saved[0].alias.as_deref(), Some("Demo"));
        assert_eq!(saved[0].sidebar_order, ["tests", "changes"]);
        write_config(&settings, &[]).unwrap();
        assert!(read_config(&settings).unwrap().is_empty());
        assert_eq!(
            fs::read_to_string(root.join("package.json")).unwrap(),
            manifest
        );
        assert!(!root.join("never-run").exists());
    }
}
