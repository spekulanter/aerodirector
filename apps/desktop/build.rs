/// Every user-facing app command. `register_media_dev` is deliberately absent:
/// it is a test-only seeding hook the UI never calls, so the app ACL leaves it
/// uncallable from the WebView. `permissions_match_registered_commands` (main.rs)
/// keeps this list, the capability and the registered commands in sync.
const APP_COMMANDS: &[&str] = &[
    "project_new",
    "project_open",
    "project_save",
    "relink_media",
    "project_save_as",
    "project_close",
    "get_state",
    "project_settings",
    "apply_edit",
    "apply_batch",
    "undo",
    "redo",
    "import_media",
    "render_preview",
    "export_preset",
    "one_tap",
    "one_tap_creative",
    "regenerate_tail",
    "regenerate_unprotected",
    "cancel_job",
    "job_status",
    "reveal_in_explorer",
    "show_in_folder",
    "music_options",
    "music_settings",
    "music_set_settings",
    "generate_music",
    "cancel_music",
    "music_waveform",
    "media_waveform",
    "ai_settings",
    "ai_set_settings",
    "ai_direct",
    "ai_cancel",
    "open_music_folder",
    "mcp_status",
    "mcp_set_enabled",
];

fn main() {
    tauri_build::try_build(
        tauri_build::Attributes::new()
            .app_manifest(tauri_build::AppManifest::new().commands(APP_COMMANDS)),
    )
    .expect("build Tauri application manifest");
}
