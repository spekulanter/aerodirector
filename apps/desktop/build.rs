/// Every user-facing app command. `register_media_dev` is deliberately absent:
/// it is a test-only seeding hook the UI never calls, so the app ACL leaves it
/// uncallable from the WebView. `permissions_match_registered_commands` (main.rs)
/// keeps this list, the capability and the registered commands in sync.
const APP_COMMANDS: &[&str] = &[
    "project_new",
    "project_open",
    "project_save",
    "project_save_as",
    "project_close",
    "get_state",
    "project_settings",
    "apply_edit",
    "apply_batch",
    "undo",
    "redo",
    "media_relink",
    "media_check_exist",
    "media_batch_relink",
    "import_media",
    "render_preview",
    "export_preset",
    "one_tap",
    "regenerate_tail",
    "regenerate_unprotected",
    "cancel_job",
    "job_status",
    "reveal_in_explorer",
];

fn main() {
    tauri_build::try_build(
        tauri_build::Attributes::new()
            .app_manifest(tauri_build::AppManifest::new().commands(APP_COMMANDS)),
    )
    .expect("build Tauri application manifest");
}
