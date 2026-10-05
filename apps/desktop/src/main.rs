#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use serde::Serialize;
use specta::Type;
use tauri::Manager;

#[derive(Serialize, Type)]
#[serde(rename_all = "camelCase")]
struct ShellInfo {
    version: String,
    core_status: String,
}

#[tauri::command]
#[specta::specta]
fn shell_info(app: tauri::AppHandle) -> ShellInfo {
    let one_second = aero_core::time::SeqTime::from_flicks(aero_core::time::FLICKS_PER_SECOND);
    let info = ShellInfo {
        version: app.package_info().version.to_string(),
        core_status: format!("aero-core linked: one second = {one_second}"),
    };
    // This fixed, bounded marker proves WebView JS reached the permitted command.
    // No user paths or media metadata are logged. WebView2 cache is user data too.
    if let Ok(directory) = app.path().app_log_dir() {
        let _ = std::fs::create_dir_all(&directory);
        let _ = std::fs::write(
            directory.join("startup.log"),
            format!(
                "UI_READY version={} core={}\n",
                info.version, info.core_status
            ),
        );
    }
    info
}

fn commands() -> tauri_specta::Builder<tauri::Wry> {
    tauri_specta::Builder::new().commands(tauri_specta::collect_commands![shell_info])
}

fn main() {
    // TODO(SP-02): verify the coherent LGPL artifact's DLL hashes and ABI, then
    // load only from the application directory + System32 before engine startup.
    // This slice intentionally ships and loads no FFmpeg binaries.
    tauri::Builder::default()
        .invoke_handler(commands().invoke_handler())
        .run(tauri::generate_context!())
        .expect("run AeroDirector");
}

#[cfg(test)]
mod tests {
    #[test]
    fn generated_bindings_match() {
        let generated = super::commands()
            .export_str(specta_typescript::Typescript::default())
            .expect("export TypeScript bindings");
        let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("ui/src/bindings.ts");
        // Explicit generation mode is used only by the typed Windows entry point.
        if std::env::var_os("AERODIRECTOR_GENERATE_BINDINGS").is_some() {
            std::fs::write(&path, &generated).expect("write generated bindings");
        }
        let checked_in = std::fs::read_to_string(path).expect("read checked-in bindings");
        assert_eq!(
            checked_in.replace("\r\n", "\n"),
            generated.replace("\r\n", "\n")
        );
    }
}
