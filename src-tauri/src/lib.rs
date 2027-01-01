pub mod commands;
pub mod desktop_runtime;
pub mod keychain;
pub mod logging;
pub mod settings;
pub mod startup;
pub mod storage_paths;

use commands::{parse_safe_deep_link, AppState};
use desktop_runtime::cleanup_incomplete_workspace_temps;
use framora_core::db::LocalDatabase;
use framora_skills::manager::SkillManager;
use framora_tools::manager::{ToolManager, ToolManagerConfig};
use keychain::OsKeychainStore;
use logging::init_logging;
use settings::load_settings;
use startup::StartupTracker;
use std::sync::{Arc, Mutex};
use storage_paths::{migrate_legacy_data_if_needed, MigrationStatus, RuntimePaths};
use tauri::{
    menu::{Menu, MenuItem, PredefinedMenuItem, Submenu},
    webview::PageLoadEvent,
    Emitter, Manager,
};

pub fn run() {
    let paths = RuntimePaths::resolve_system();
    let cold_webview_profile = !paths.app_root.join("EBWebView").exists();
    let startup = Arc::new(StartupTracker::new(cold_webview_profile));

    let migration_result = migrate_legacy_data_if_needed(&paths);
    startup.mark_migration_done();

    let _ = init_logging(&paths.log_dir);
    tracing::info!(
        version = env!("CARGO_PKG_VERSION"),
        os = std::env::consts::OS,
        arch = std::env::consts::ARCH,
        app_root_dir = storage_paths::APP_IDENTIFIER_DIR,
        cold_webview_profile,
        "FRAMORA desktop starting"
    );

    match &migration_result {
        Ok(outcome) => match outcome.status {
            MigrationStatus::Migrated => tracing::info!(
                copied_files = outcome.copied_files,
                migrated_projects = outcome.migrated_projects,
                migrated_tools = outcome.migrated_tools,
                integrity_ok = outcome.integrity_ok,
                cleaned_interrupted = outcome.cleaned_interrupted_staging,
                has_backup = outcome.backup_dir.is_some(),
                "migrated legacy runtime data directory safely"
            ),
            MigrationStatus::SkippedConflict => tracing::warn!(
                cleaned_interrupted = outcome.cleaned_interrupted_staging,
                "legacy and target data directories both contain data; kept target untouched"
            ),
            MigrationStatus::AlreadyMigrated | MigrationStatus::NotNeeded => {
                if outcome.cleaned_interrupted_staging > 0 {
                    tracing::warn!(
                        cleaned_interrupted = outcome.cleaned_interrupted_staging,
                        "cleaned interrupted legacy migration staging directories"
                    );
                }
            }
        },
        Err(err) => {
            tracing::error!(error = %err, "legacy data migration failed safely without overwriting target");
            panic!("Legacy data migration aborted to protect user files: {err}");
        }
    }

    let local_db =
        LocalDatabase::open(&paths.db_path).expect("Could not initialize local SQLite database");
    startup.mark_db_ready();
    let _ = cleanup_incomplete_workspace_temps(&paths.projects_dir);
    let initial_settings = load_settings(&paths.settings_path);

    let tool_manager = ToolManager::new(
        ToolManagerConfig::new(paths.tools_dir, None).with_lazy_python_discovery(),
    );
    let skill_manager = SkillManager::new(paths.skills_dir);

    let app_state = AppState {
        data_dir: paths.data_dir,
        projects_dir: paths.projects_dir,
        settings_path: paths.settings_path,
        log_dir: paths.log_dir,
        resource_dir: Mutex::new(None),
        db: Mutex::new(local_db),
        settings: Mutex::new(initial_settings),
        keychain: Box::new(OsKeychainStore),
        tool_manager,
        skill_manager,
        engine_cache: Mutex::new(None),
        startup: Arc::clone(&startup),
    };
    startup.mark_backend_ready();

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
            let state = app.state::<AppState>();
            state.startup.mark_setup_enter();
            if let Ok(res_dir) = app.path().resource_dir() {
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

            let setup_state = app.state::<AppState>();
            setup_state.startup.mark_shell_initialized();
            let snap = setup_state.startup.snapshot();
            tracing::info!(
                cold_webview_profile = snap.cold_webview_profile,
                migration_done_ms = snap.migration_done_ms,
                db_ready_ms = snap.db_ready_ms,
                backend_ready_ms = snap.backend_ready_ms,
                setup_enter_ms = snap.setup_enter_ms,
                shell_initialized_ms = snap.shell_initialized_ms,
                "FRAMORA desktop shell initialized"
            );
            Ok(())
        })
        .on_page_load(|webview, payload| {
            if webview.label() != "main" {
                return;
            }
            let state = webview.state::<AppState>();
            match payload.event() {
                PageLoadEvent::Started => state.startup.mark_page_load_started(),
                PageLoadEvent::Finished => {
                    state.startup.mark_page_load_finished();
                    let snap = state.startup.snapshot();
                    tracing::info!(
                        cold_webview_profile = snap.cold_webview_profile,
                        page_load_started_ms = snap.page_load_started_ms,
                        page_load_finished_ms = snap.page_load_finished_ms,
                        "FRAMORA WebView2 page load finished"
                    );
                }
            }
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
            commands::project_update_metadata,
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
            commands::tools_revoke,
            commands::tools_read_install_log,
            commands::desktop_capabilities,
            commands::project_open,
            commands::project_save_autosave,
            commands::project_recover_autosave,
            commands::project_verify_integrity,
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
            commands::get_startup_metrics,
            commands::report_frontend_startup_metrics,
        ])
        .run(tauri::generate_context!())
        .expect("error while running FRAMORA desktop shell");
}
