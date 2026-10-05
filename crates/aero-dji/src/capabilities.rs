use crate::{Claim, ColorProfile, Confidence, Field, Value, claim};

/// Capability-table step after model resolution. The caller passes its resolved
/// model; raw model extractors never emit a capability color decision.
/// Stronger recorded color/user claims still win in the future color resolver.
pub fn capability_claims(resolved_model: &Claim) -> Vec<Claim> {
    if resolved_model.field != Field::DroneModel
        || resolved_model.confidence == Confidence::Guess
        || resolved_model.value != Value::Text("DJI Mini 3".into())
    {
        return Vec::new();
    }
    vec![claim(
        Field::ColorProfile,
        Value::Color(ColorProfile::Normal),
        Confidence::High,
        "dji.capabilities",
        "resolved DJI Mini 3; https://www.dji.com/mini-3/specs (2026-10-05), Normal only".into(),
        None,
    )]
}
