pub mod commands;
pub mod cover;
pub mod fingerprint;
pub mod models;
pub mod providers;
pub mod rules;
pub mod scanner;
pub mod scorer;
pub mod settings;
pub mod tag_cleaner;
pub mod updater;
pub mod writer;

use commands::LookupCancelState;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(LookupCancelState::default())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![
            commands::scan_folders,
            commands::reclassify_tracks,
            commands::get_rule_presets,
            commands::save_rule_presets_cmd,
            commands::get_settings,
            commands::save_settings_cmd,
            commands::cancel_batch_lookup,
            commands::lookup_batch_metadata,
            commands::search_online_candidates,
            commands::load_cover_preview,
            commands::load_remote_cover_preview,
            commands::apply_track_changes,
            commands::read_audio_for_preview,
            commands::get_default_dropbox_dir,
            commands::check_for_updates_cmd,
            commands::install_update_cmd,
            commands::exit_app_cmd,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
