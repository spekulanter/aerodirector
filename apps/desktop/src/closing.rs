//! Closing the window, which ends the app.
//!
//! The window first hands over what it has not saved yet. Work that would be
//! lost, such as an export, is asked about. Videos that are being prepared are
//! not: they go on when the film is opened again.

use std::{
    sync::atomic::{AtomicBool, Ordering},
    time::Duration,
};

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, State, Window, WindowEvent};

use super::{AppState, crew, jobs};

/// How long the window may take to hand over the last change.
const PATIENCE: Duration = Duration::from_secs(3);

#[derive(Default)]
pub struct ClosingState {
    /// The window was told; the next answer or press decides.
    asked: AtomicBool,
}

#[derive(Clone, Copy, Serialize)]
struct Closing {
    /// Something would be lost.
    work: bool,
}

pub(crate) fn heard(window: &Window, event: &WindowEvent) {
    if window.label() != "main" {
        return;
    }
    let app = window.app_handle();
    match event {
        WindowEvent::CloseRequested { api, .. } => {
            let state = app.state::<ClosingState>();
            // Pressed again: the person means it, or the window does not answer.
            if state.asked.swap(true, Ordering::AcqRel) {
                return;
            }
            let work = jobs::would_be_lost(&app.state::<AppState>()) || crew::at_work(&app.state());
            if app.emit("closing", Closing { work }).is_err() {
                return;
            }
            api.prevent_close();
            if !work {
                let app = app.clone();
                std::thread::spawn(move || {
                    std::thread::sleep(PATIENCE);
                    app.exit(0);
                });
            }
        }
        // Without its window the app would stay behind unseen, and a second
        // start would only look for that window.
        WindowEvent::Destroyed => app.exit(0),
        _ => {}
    }
}

/// The answer of the window: everything is saved and the app may end, or the
/// person stays.
#[tauri::command]
#[specta::specta]
pub fn app_close(app: AppHandle, state: State<'_, ClosingState>, now: bool) {
    if now {
        app.exit(0);
    } else {
        state.asked.store(false, Ordering::Release);
    }
}
