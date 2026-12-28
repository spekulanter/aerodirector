//! ElevenLabs as one more way to get music, with a key of the person's own.
//! Nobody needs it: without a key everything else works as before.
//!
//! The key stays in the settings of this app on this computer. It goes to
//! ElevenLabs with an order and nowhere else, and the screen never gets it back.

use std::sync::atomic::AtomicBool;

use aero_ai::eleven::{Eleven, Trouble};
use serde::Serialize;
use specta::Type;
use tauri::AppHandle;

use super::{
    ApiError,
    film::{aside, fail},
    musicgen,
};

/// A stand-in for the service, for trying the app without an account. Only an
/// address on this computer is taken.
const STAND_IN: &str = "AERODIRECTOR_ELEVENLABS_STAND_IN";

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Type)]
pub struct ElevenCard {
    pub has_key: bool,
    /// The service does not know this key any more.
    pub refused: bool,
    /// An account without a paid plan gets no music over a key.
    pub free: bool,
    /// The last invoice is not paid, so an order may be refused.
    pub unpaid: bool,
    pub used_percent: Option<u8>,
}

fn with_key(key: &str) -> Option<Eleven> {
    match std::env::var(STAND_IN) {
        Ok(address) => Eleven::stand_in(&address, key),
        Err(_) => Eleven::new(key),
    }
}

pub(crate) fn client(app: &AppHandle) -> Result<Eleven, ApiError> {
    musicgen::elevenlabs_key(app)
        .and_then(|key| with_key(&key))
        .ok_or_else(|| api_error(&Trouble::NoKey))
}

pub(crate) fn api_error(trouble: &Trouble) -> ApiError {
    let code = match trouble {
        Trouble::NoKey => "eleven_no_key",
        Trouble::Refused => "eleven_refused",
        Trouble::NotAllowed => "eleven_not_allowed",
        Trouble::Limit => "eleven_limit",
        Trouble::Busy => "eleven_busy",
        Trouble::Words(_) => "eleven_words",
        Trouble::Unreachable => "eleven_unreachable",
        Trouble::Stopped => "stopped",
        Trouble::Failed(_) => "eleven_failed",
    };
    fail(code, trouble.to_string())
}

/// Ask what the key is good for; that costs nothing. A key that cannot be
/// asked about right now is not a wrong one.
fn look(eleven: &Eleven) -> ElevenCard {
    let known = eleven.account(&AtomicBool::new(false));
    let account = known.as_ref().ok().copied().flatten();
    ElevenCard {
        has_key: true,
        refused: known == Err(Trouble::Refused),
        free: account.is_some_and(|a| a.free),
        unpaid: account.is_some_and(|a| a.unpaid),
        used_percent: account.and_then(|a| a.used_percent),
    }
}

pub(crate) fn card(app: &AppHandle) -> ElevenCard {
    client(app).map_or_else(|_| ElevenCard::default(), |eleven| look(&eleven))
}

/// Keep a key, or forget it with an empty one. A key the service refuses is
/// not kept.
#[tauri::command]
#[specta::specta]
pub async fn eleven_set_key(app: AppHandle, key: String) -> Result<ElevenCard, ApiError> {
    aside(move || {
        let key = key.trim();
        if key.is_empty() {
            musicgen::set_elevenlabs_key(&app, "")?;
            return Ok(ElevenCard::default());
        }
        let refused = || api_error(&Trouble::Refused);
        let card = look(&with_key(key).ok_or_else(refused)?);
        if card.refused {
            return Err(refused());
        }
        musicgen::set_elevenlabs_key(&app, key)?;
        Ok(card)
    })
    .await
}
