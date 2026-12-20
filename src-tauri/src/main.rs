#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
mod git;
mod terminal;
mod workspace;
use tauri::Manager;
use tauri_plugin_opener::OpenerExt;
#[tauri::command]
fn show_folder(app: tauri::AppHandle, path: String) -> Result<(), String> {
    if !std::path::Path::new(&path).is_dir() {
        return Err("Folder unavailable".into());
    }
    app.opener()
        .open_path(path, None::<&str>)
        .map_err(|e| e.to_string())
}
fn main() {
    tauri::Builder::default()
        .manage(terminal::Sessions::default())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![
            workspace::load,
            workspace::save,
            workspace::folders,
            workspace::discover,
            workspace::icon,
            show_folder,
            git::status,
            git::diff,
            git::markdown,
            git::toggle,
            terminal::start,
            terminal::input,
            terminal::resize,
            terminal::stop
        ])
        .build(tauri::generate_context!())
        .expect("Could not open Project Hub")
        .run(|app, event| {
            if matches!(event, tauri::RunEvent::Exit) {
                app.state::<terminal::Sessions>().shutdown()
            }
        });
}
