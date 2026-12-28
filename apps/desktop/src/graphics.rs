//! Moving graphics that hold their place in the picture.

use aero_core::graphic::Graphic;
use aero_studio::Held;
use tauri::{AppHandle, Manager};

use super::{
    ApiError, AppState,
    film::{aside, fail, with_project},
    mcp,
};

/// Where the places of a graphic are while its shot plays. It is not changed;
/// the interface puts the answer into the film.
#[tauri::command]
#[specta::specta]
pub async fn graphic_hold(app: AppHandle, graphic: Graphic) -> Result<Held, ApiError> {
    if !graphic.is_valid() {
        return Err(fail("invalid_graphic", "the graphic is not complete"));
    }
    aside(move || {
        let media = with_project(&app.state::<AppState>(), |p| {
            Ok(p.session.media_list().to_vec())
        })?;
        mcp::studio(&app)?
            .hold(&media, &graphic)
            .map_err(|e| fail("hold_failed", e))
    })
    .await
}
