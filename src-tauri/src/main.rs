#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
mod agents;
mod backup;
mod builds;
mod explorer;
mod git;
mod open_in;
mod terminal;
mod test_monitor;
mod update_session;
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
        .manage(agents::Bridge::default())
        .manage(builds::Monitor::default())
        .manage(test_monitor::Monitor::default())
        .manage(terminal::Sessions::default())
        .manage(workspace::ProjectCache::default())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .invoke_handler(tauri::generate_handler![
            agents::agent_bridge,
            builds::watch_builds,
            test_monitor::watch_tests,
            builds::clean_build,
            builds::clean_dependencies,
            agents::agent_reply,
            agents::agent_path,
            agents::health_check,
            update_session::save_update_session,
            update_session::take_update_session,
            workspace::load,
            workspace::save,
            backup::import_configuration,
            backup::export_configuration,
            workspace::folders,
            workspace::discover,
            workspace::icon,
            show_folder,
            open_in::open_project,
            open_in::installed_editors,
            explorer::list_folders,
            explorer::read_text,
            explorer::save_text,
            git::explorer_status,
            git::status,
            git::stats::line_stats,
            git::diff,
            git::hunk::toggle_hunk,
            git::markdown,
            git::toggle,
            git::publish::stage_all,
            git::publish::commit,
            git::publish::push_target,
            git::publish::push,
            terminal::start,
            terminal::input,
            terminal::resize,
            terminal::stop
        ])
        .build(tauri::generate_context!())
        .expect("Could not open Project Hub")
        .run(|app, event| {
            if matches!(event, tauri::RunEvent::Exit) {
                app.state::<agents::Bridge>().shutdown();
                app.state::<terminal::Sessions>().shutdown()
            }
        });
}
