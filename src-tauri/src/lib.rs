pub mod commands;
pub mod desktop_runtime;
pub mod keychain;
pub mod logging;
pub mod settings;

use commands::{parse_safe_deep_link, AppState};
use directories::ProjectDirs;
use framora_core::db::LocalDatabase;
use framora_skills::manager::SkillManager;
use framora_supervisor::registry::ToolPathsConfig;
use framora_tools::manager::{ToolManager, ToolManagerConfig};
use keychain::OsKeychainStore;
use logging::init_logging;
use settings::load_settings;
use std::sync::Mutex;
use tauri::{
    menu::{Menu, MenuItem, PredefinedMenuItem, Submenu},
    Emitter, Manager,
};

pub fn run() {
    let proj_dirs = ProjectDirs::from("app", "framora", "FRAMORA")
        .expect("Could not resolve OS application data directory");
    let data_dir = proj_dirs.data_local_dir().to_path_buf();
    let projects_dir = data_dir.join("projects");
    let log_dir = data_dir.join("logs");
    let settings_path = data_dir.join("settings.json");
    let db_path = data_dir.join("framora_local.sqlite");

    let _ = init_logging(&log_dir);
    let local_db =
        LocalDatabase::open(&db_path).expect("Could not initialize local SQLite database");
    let initial_settings = load_settings(&settings_path);
    tracing::info!(
        version = env!("CARGO_PKG_VERSION"),
        os = std::env::consts::OS,
        arch = std::env::consts::ARCH,
        "FRAMORA desktop starting"
    );

    let tools_root = std::env::var_os("FRAMORA_TOOLS_DIR")
        .filter(|v| !v.is_empty())
        .map(std::path::PathBuf::from)
        .unwrap_or_else(|| data_dir.join("tools"));
    let discovered = ToolPathsConfig::discover_from_env_and_path(&data_dir);
    let tool_manager = ToolManager::new(ToolManagerConfig::new(tools_root, discovered.python_exe));
    let skill_manager = SkillManager::new(data_dir.join("skills"));

    let app_state = AppState {
        data_dir,
        projects_dir,
        settings_path,
        log_dir,
        resource_dir: Mutex::new(None),
        db: Mutex::new(local_db),
        settings: Mutex::new(initial_settings),
        keychain: Box::new(OsKeychainStore),
        tool_manager,
        skill_manager,
        engine_cache: Mutex::new(None),
    };

    tauri::Builder::default()
        // single-instance MUST be registered first so secondary launches forward deep links cleanly
        .plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.show();
                let _ = window.set_focus();
                for arg in args {
                    if let Some(payload) = parse_safe_deep_link(&arg) {
                        let _ = window.emit("framora://deep-link", payload);
                    }
                }
            }
        }))
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_opener::init())
        .manage(app_state)
        .setup(|app| {
            if let Ok(res_dir) = app.path().resource_dir() {
                let state = app.state::<AppState>();
                let _ = state
                    .resource_dir
                    .lock()
                    .map(|mut guard| *guard = Some(res_dir));
            }
            // Build minimal native application menu
            let about = MenuItem::with_id(app, "about", "About FRAMORA", true, None::<&str>)?;
            let quit = PredefinedMenuItem::quit(app, Some("Exit"))?;
            let file_menu = Submenu::with_items(app, "File", true, &[&about, &quit])?;
            let edit_menu = Submenu::with_items(
                app,
                "Edit",
                true,
                &[
                    &PredefinedMenuItem::undo(app, None)?,
                    &PredefinedMenuItem::redo(app, None)?,
                    &PredefinedMenuItem::separator(app)?,
                    &PredefinedMenuItem::cut(app, None)?,
                    &PredefinedMenuItem::copy(app, None)?,
                    &PredefinedMenuItem::paste(app, None)?,
                    &PredefinedMenuItem::select_all(app, None)?,
                ],
            )?;
            let menu = Menu::with_items(app, &[&file_menu, &edit_menu])?;
            app.set_menu(menu)?;

            app.on_menu_event(|app_handle, event| {
                if event.id() == "about" {
                    if let Some(window) = app_handle.get_webview_window("main") {
                        let _ = window.emit("framora://menu-about", ());
                    }
                }
            });

            tracing::info!("FRAMORA desktop shell initialized");
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::app_info,
            commands::get_settings,
            commands::update_settings,
            commands::keychain_set,
            commands::keychain_has,
            commands::keychain_delete,
            commands::open_system_browser_signin,
            commands::log_frontend_event,
            commands::export_redacted_diagnostics,
            commands::project_create,
            commands::project_list,
            commands::project_disk_usage,
            commands::project_purge_cache,
            commands::project_create_backup,
            commands::update_status,
            commands::tools_list_catalog,
            commands::tools_list_installed,
            commands::tools_preview_store_install,
            commands::tools_preview_command_install,
            commands::tools_approve_preview,
            commands::tools_execute_install,
            commands::tools_uninstall,
            commands::tools_read_install_log,
            commands::desktop_capabilities,
            commands::project_open,
            commands::project_recover_autosave,
            commands::project_import_asset,
            commands::project_export_zip,
            commands::project_import_zip,
            commands::skills_list_curated,
            commands::skills_list_installed,
            commands::skills_preview_tier2_install,
            commands::skills_approve_tier2_install,
            commands::skills_execute_tier2_install,
            commands::skills_revoke,
            commands::skills_uninstall,
            commands::skills_preview_patch,
            commands::skills_approve_and_apply_patch,
            commands::skills_rollback_patch,
            commands::desktop_render_project,
            commands::desktop_reverse_analyze_file,
        ])
        .run(tauri::generate_context!())
        .expect("error while running FRAMORA desktop shell");
}
