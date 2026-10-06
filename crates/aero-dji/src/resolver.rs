//! Pure resolver: claims + ffprobe facts + user overrides -> one summary.
//!
//! Precedence per field (DJI_MEDIA §4): permanent user override > Certain
//! source claims > High source claims > capability claims > guesses. Equal
//! rank with different values is a conflict and the field stays unknown;
//! nothing is ever guessed to break a tie. Every resolved field keeps its
//! confidence and provenance.
use crate::{
    Claim, ColorProfile, Confidence, FfprobeFacts, Field, Provenance, Rational, TelemetrySeries,
    Value, capability_claims,
};
use serde::Serialize;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
pub enum Origin {
    UserOverride,
    /// Recorded in the file (udta, SRT/text samples) or probed (ffprobe).
    Source,
    Capability,
    Heuristic,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct Resolved<T> {
    pub value: T,
    pub confidence: Confidence,
    pub origin: Origin,
    /// Where the winning value came from (first such claim).
    pub provenance: Provenance,
    /// Lower-ranked candidates that disagreed with the winner.
    pub superseded: usize,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
pub struct Resolution {
    pub width: u32,
    pub height: u32,
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct Codec {
    pub name: String,
    pub profile: Option<String>,
}
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
pub enum TelemetryAvailability {
    /// No telemetry was read (nothing to say).
    Unknown,
    /// Telemetry was read and holds no samples.
    Absent,
    Present {
        samples: usize,
        gps_fixes: usize,
    },
}
/// Several top-ranked candidates disagreed; the field is left unknown.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
pub struct Conflict {
    pub field: &'static str,
    pub candidates: usize,
}

/// Permanent user interpretation overrides; they beat every other source and
/// are never produced by re-probing, analysis or an agent.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct UserOverrides {
    pub model: Option<String>,
    pub color_profile: Option<ColorProfile>,
}

#[derive(Clone, Copy, Debug)]
pub struct ResolveInput<'a> {
    pub claims: &'a [Claim],
    pub ffprobe: Option<&'a FfprobeFacts>,
    pub telemetry: Option<&'a TelemetrySeries>,
    pub overrides: &'a UserOverrides,
}

/// The media-card fields. `None` means unknown, never a default.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct MediaSummary {
    /// Raw `©mdl` code, e.g. `FC3682`.
    pub model_code: Option<Resolved<String>>,
    /// Friendly name; capability data is applied to the recorded model only.
    pub model: Option<Resolved<String>>,
    pub resolution: Option<Resolved<Resolution>>,
    /// Exact frames per second (`r_frame_rate`, else `avg_frame_rate`).
    pub frame_rate: Option<Resolved<Rational>>,
    pub codec: Option<Resolved<Codec>>,
    pub bit_depth: Option<Resolved<u8>>,
    pub color_profile: Option<Resolved<ColorProfile>>,
    /// Seconds; the video stream's, else the container's.
    pub duration: Option<Resolved<Rational>>,
    pub bit_rate: Option<Resolved<u64>>,
    pub creation_time: Option<Resolved<String>>,
    pub telemetry: TelemetryAvailability,
    pub conflicts: Vec<Conflict>,
}

struct Candidate<T> {
    value: T,
    confidence: Confidence,
    origin: Origin,
    provenance: Provenance,
}

impl<T> Candidate<T> {
    fn rank(&self) -> u8 {
        match (self.origin, self.confidence) {
            (Origin::UserOverride, _) => 0,
            (Origin::Source, Confidence::Certain) => 1,
            (Origin::Source, Confidence::High) => 2,
            (Origin::Capability, c) if c != Confidence::Guess => 3,
            _ => 4,
        }
    }
}

fn from_claim<T>(claim: &Claim, value: T) -> Candidate<T> {
    let origin = if claim.confidence == Confidence::Guess {
        Origin::Heuristic
    } else if claim.provenance.extractor == "dji.capabilities" {
        Origin::Capability
    } else {
        Origin::Source
    };
    Candidate {
        value,
        confidence: claim.confidence,
        origin,
        provenance: claim.provenance.clone(),
    }
}

fn probed<T>(value: T, location: &str) -> Candidate<T> {
    Candidate {
        value,
        confidence: Confidence::Certain,
        origin: Origin::Source,
        provenance: Provenance {
            extractor: "ffprobe",
            version: 1,
            location: location.into(),
            time: None,
        },
    }
}

fn overridden<T>(value: T, location: &str) -> Candidate<T> {
    Candidate {
        value,
        confidence: Confidence::Certain,
        origin: Origin::UserOverride,
        provenance: Provenance {
            extractor: "user.override",
            version: 1,
            location: location.into(),
            time: None,
        },
    }
}

fn pick<T: Clone + PartialEq>(
    field: &'static str,
    candidates: Vec<Candidate<T>>,
    conflicts: &mut Vec<Conflict>,
) -> Option<Resolved<T>> {
    let best = candidates.iter().map(Candidate::rank).min()?;
    let top: Vec<&Candidate<T>> = candidates.iter().filter(|c| c.rank() == best).collect();
    let winner = top[0];
    if top.iter().any(|c| c.value != winner.value) {
        conflicts.push(Conflict {
            field,
            candidates: top.len(),
        });
        return None;
    }
    Some(Resolved {
        value: winner.value.clone(),
        confidence: winner.confidence,
        origin: winner.origin,
        provenance: winner.provenance.clone(),
        superseded: candidates
            .iter()
            .filter(|c| c.value != winner.value)
            .count(),
    })
}

/// A fact with exactly one source cannot conflict.
fn sole<T>(c: Option<Candidate<T>>) -> Option<Resolved<T>> {
    c.map(|c| Resolved {
        value: c.value,
        confidence: c.confidence,
        origin: c.origin,
        provenance: c.provenance,
        superseded: 0,
    })
}

fn text_candidates(claims: &[Claim], field: Field) -> Vec<Candidate<String>> {
    claims
        .iter()
        .filter(|c| c.field == field)
        .filter_map(|c| match &c.value {
            Value::Text(t) => Some(from_claim(c, t.clone())),
            _ => None,
        })
        .collect()
}

pub fn resolve_summary(input: ResolveInput<'_>) -> MediaSummary {
    let mut conflicts = Vec::new();
    let claims = input.claims;
    let facts = input.ffprobe;

    let model_code = pick(
        "model_code",
        text_candidates(claims, Field::ModelCode),
        &mut conflicts,
    );

    // Recorded model first: capability claims derive only from it.
    let recorded_model = pick(
        "model",
        text_candidates(claims, Field::DroneModel),
        &mut conflicts,
    );
    let mut color = Vec::new();
    for claim in claims.iter().filter(|c| c.field == Field::ColorProfile) {
        if let Value::Color(profile) = claim.value {
            color.push(from_claim(claim, profile));
        }
    }
    if let Some(m) = &recorded_model {
        let model_claim = Claim {
            field: Field::DroneModel,
            value: Value::Text(m.value.clone()),
            confidence: m.confidence,
            provenance: m.provenance.clone(),
        };
        for claim in capability_claims(&model_claim) {
            if let Value::Color(profile) = claim.value {
                color.push(from_claim(&claim, profile));
            }
        }
    }
    // VUI is only trusted for HLG; BT.709 tags prove nothing (D-Log M is
    // tagged BT.709) and PQ is a post-processed file, not a camera mode.
    if let Some(f) = facts
        && f.color_transfer.as_deref() == Some("arib-std-b67")
    {
        let mut c = probed(ColorProfile::Hlg, "streams[video].color_transfer");
        c.confidence = Confidence::High;
        color.push(c);
    }

    let mut model = text_candidates(claims, Field::DroneModel);
    let mut color_final = color;
    if let Some(name) = &input.overrides.model {
        model.push(overridden(name.clone(), "model interpretation override"));
    }
    if let Some(profile) = input.overrides.color_profile {
        color_final.push(overridden(profile, "color interpretation override"));
    }
    let model = pick("model", model, &mut Vec::new());
    if input.overrides.model.is_some() {
        // The recorded disagreement is moot: the user's choice is permanent.
        conflicts.retain(|c| c.field != "model");
    }
    let color_profile = pick("color_profile", color_final, &mut conflicts);

    let (mut resolution, mut frame_rate, mut codec, mut bit_depth) = (None, None, None, None);
    let (mut duration, mut bit_rate, mut creation_time) = (None, None, None);
    if let Some(f) = facts {
        if let (Some(width), Some(height)) = (f.width, f.height) {
            resolution = Some(probed(
                Resolution { width, height },
                "streams[video].width/height",
            ));
        }
        frame_rate = f
            .r_frame_rate
            .map(|r| probed(r, "streams[video].r_frame_rate"))
            .or_else(|| {
                f.avg_frame_rate
                    .map(|r| probed(r, "streams[video].avg_frame_rate"))
            });
        codec = Some(probed(
            Codec {
                name: f.codec_name.clone(),
                profile: f.profile.clone(),
            },
            "streams[video].codec_name/profile",
        ));
        bit_depth = f.bit_depth.map(|b| probed(b, "streams[video].pix_fmt"));
        // The video stream's own figures; the container's also cover the data
        // and subtitle tracks, so they are only a fallback.
        duration = f
            .video_duration
            .map(|d| probed(d, "streams[video].duration"))
            .or_else(|| f.container_duration.map(|d| probed(d, "format.duration")));
        bit_rate = f
            .video_bit_rate
            .map(|b| probed(b, "streams[video].bit_rate"))
            .or_else(|| f.container_bit_rate.map(|b| probed(b, "format.bit_rate")));
        creation_time = f
            .creation_time
            .clone()
            .map(|t| probed(t, "format.tags.creation_time"));
    }
    MediaSummary {
        model_code,
        model,
        resolution: sole(resolution),
        frame_rate: sole(frame_rate),
        codec: sole(codec),
        bit_depth: sole(bit_depth),
        color_profile,
        duration: sole(duration),
        bit_rate: sole(bit_rate),
        creation_time: sole(creation_time),
        telemetry: match input.telemetry {
            None => TelemetryAvailability::Unknown,
            Some(t) if t.samples.is_empty() => TelemetryAvailability::Absent,
            Some(t) => TelemetryAvailability::Present {
                samples: t.samples.len(),
                gps_fixes: t.fix_count(),
            },
        },
        conflicts,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        ReadBudget, SourceTime, Unit, build_telemetry_series, claim, number, parse_ffprobe_json,
    };

    fn text(field: Field, v: &str, conf: Confidence, extractor: &'static str) -> Claim {
        claim(
            field,
            Value::Text(v.into()),
            conf,
            extractor,
            "loc".into(),
            None,
        )
    }
    fn color(p: ColorProfile, conf: Confidence, t: i64) -> Claim {
        claim(
            Field::ColorProfile,
            Value::Color(p),
            conf,
            "dji.srt",
            format!("cue {t}"),
            Some(SourceTime {
                ticks: t,
                timescale: 1000,
            }),
        )
    }
    fn mini3() -> Vec<Claim> {
        vec![
            text(Field::ModelCode, "FC3682", Confidence::Certain, "dji.udta"),
            text(
                Field::DroneModel,
                "DJI Mini 3",
                Confidence::High,
                "dji.udta",
            ),
        ]
    }
    fn resolve(claims: &[Claim], overrides: &UserOverrides) -> MediaSummary {
        resolve_summary(ResolveInput {
            claims,
            ffprobe: None,
            telemetry: None,
            overrides,
        })
    }
    const NONE: UserOverrides = UserOverrides {
        model: None,
        color_profile: None,
    };
    const BUDGET: ReadBudget = ReadBudget {
        max_bytes: 1 << 20,
        max_samples: 1000,
        max_claims: 1000,
        max_boxes: 100,
    };

    #[test]
    fn empty_input_is_all_unknown() {
        let s = resolve(&[], &NONE);
        assert_eq!(s.model_code, None);
        assert_eq!(s.model, None);
        assert_eq!(s.color_profile, None);
        assert_eq!(s.codec, None);
        assert_eq!(s.telemetry, TelemetryAvailability::Unknown);
        assert!(s.conflicts.is_empty());
    }
    #[test]
    fn mini3_capability_gives_normal_high_not_certain() {
        let s = resolve(&mini3(), &NONE);
        assert_eq!(s.model_code.as_ref().unwrap().value, "FC3682");
        assert_eq!(s.model.as_ref().unwrap().value, "DJI Mini 3");
        let c = s.color_profile.unwrap();
        assert_eq!(c.value, ColorProfile::Normal);
        assert_eq!(c.confidence, Confidence::High);
        assert_eq!(c.origin, Origin::Capability);
        assert_eq!(c.provenance.extractor, "dji.capabilities");
    }
    #[test]
    fn certain_srt_claim_beats_capability_and_counts_the_loser() {
        let mut claims = mini3();
        claims.push(color(ColorProfile::DLogM, Confidence::Certain, 0));
        claims.push(color(ColorProfile::DLogM, Confidence::Certain, 1000));
        let c = resolve(&claims, &NONE).color_profile.unwrap();
        assert_eq!(
            (c.value, c.confidence, c.origin),
            (ColorProfile::DLogM, Confidence::Certain, Origin::Source)
        );
        assert_eq!(c.provenance.location, "cue 0");
        assert_eq!(c.superseded, 1); // the capability Normal
    }
    #[test]
    fn user_override_beats_everything_and_is_permanent() {
        let mut claims = mini3();
        claims.push(color(ColorProfile::Hlg, Confidence::Certain, 0));
        let over = UserOverrides {
            model: Some("Custom".into()),
            color_profile: Some(ColorProfile::DLog),
        };
        let s = resolve(&claims, &over);
        let c = s.color_profile.unwrap();
        assert_eq!(
            (c.value, c.origin, c.confidence),
            (
                ColorProfile::DLog,
                Origin::UserOverride,
                Confidence::Certain
            )
        );
        assert_eq!(c.provenance.extractor, "user.override");
        let m = s.model.unwrap();
        assert_eq!(
            (m.value.as_str(), m.origin),
            ("Custom", Origin::UserOverride)
        );
        // The raw code is a recorded fact and is not overridden.
        assert_eq!(s.model_code.unwrap().value, "FC3682");
        // Re-resolving with more claims never changes it.
        claims.push(color(ColorProfile::Normal, Confidence::Certain, 5000));
        assert_eq!(
            resolve(&claims, &over).color_profile.unwrap().value,
            ColorProfile::DLog
        );
    }
    #[test]
    fn equal_rank_disagreement_is_a_conflict_and_stays_unknown() {
        let claims = vec![
            color(ColorProfile::Hlg, Confidence::Certain, 0),
            color(ColorProfile::Normal, Confidence::Certain, 1000),
        ];
        let s = resolve(&claims, &NONE);
        assert_eq!(s.color_profile, None);
        assert_eq!(
            s.conflicts,
            vec![Conflict {
                field: "color_profile",
                candidates: 2
            }]
        );
        // An override resolves it.
        let over = UserOverrides {
            color_profile: Some(ColorProfile::Hlg),
            ..NONE
        };
        assert!(resolve(&claims, &over).conflicts.is_empty());
        // Conflicting models give no model and no capability color.
        let claims = vec![
            text(
                Field::DroneModel,
                "DJI Mini 3",
                Confidence::High,
                "dji.udta",
            ),
            text(
                Field::DroneModel,
                "DJI Mini 4 Pro",
                Confidence::High,
                "dji.udta",
            ),
        ];
        let s = resolve(&claims, &NONE);
        assert_eq!((s.model, s.color_profile), (None, None));
        assert_eq!(s.conflicts.len(), 1);
    }
    #[test]
    fn guess_never_beats_capability_and_stays_marked() {
        let mut claims = mini3();
        claims.push(color(ColorProfile::DLogM, Confidence::Guess, 0));
        let c = resolve(&claims, &NONE).color_profile.unwrap();
        assert_eq!(c.value, ColorProfile::Normal);
        let c = resolve(&[color(ColorProfile::DLogM, Confidence::Guess, 0)], &NONE)
            .color_profile
            .unwrap();
        assert_eq!(
            (c.confidence, c.origin),
            (Confidence::Guess, Origin::Heuristic)
        );
    }
    #[test]
    fn unknown_model_gets_no_capability_color() {
        let claims = vec![text(
            Field::ModelCode,
            "FC9999",
            Confidence::Certain,
            "dji.udta",
        )];
        let s = resolve(&claims, &NONE);
        assert_eq!(s.model_code.unwrap().value, "FC9999");
        assert_eq!((s.model, s.color_profile), (None, None));
        let guess = vec![text(
            Field::DroneModel,
            "DJI Mini 3",
            Confidence::Guess,
            "dji.filename",
        )];
        assert_eq!(resolve(&guess, &NONE).color_profile, None);
    }
    fn facts(json: &str) -> FfprobeFacts {
        parse_ffprobe_json(json.as_bytes(), BUDGET).unwrap()
    }
    const HEVC_HLG: &str = r#"{"streams":[{"codec_type":"video","codec_name":"hevc","profile":"Main 10",
        "width":3840,"height":2160,"pix_fmt":"yuv420p10le","r_frame_rate":"50/1","avg_frame_rate":"50/1",
        "color_transfer":"arib-std-b67"}],"format":{"duration":"102.04","bit_rate":"100000000",
        "tags":{"creation_time":"2000-01-01T00:00:00Z"}}}"#;
    const H264_709: &str = r#"{"streams":[{"codec_type":"video","codec_name":"h264","profile":"High",
        "width":1920,"height":1080,"pix_fmt":"yuv420p","r_frame_rate":"0/0","avg_frame_rate":"30000/1001",
        "color_transfer":"bt709"}],"format":{}}"#;

    #[test]
    fn ffprobe_fields_and_vui_hlg_outranks_capability() {
        let f = facts(HEVC_HLG);
        let claims = mini3();
        let s = resolve_summary(ResolveInput {
            claims: &claims,
            ffprobe: Some(&f),
            telemetry: None,
            overrides: &NONE,
        });
        let res = s.resolution.unwrap();
        assert_eq!(
            (res.value, res.confidence, res.provenance.extractor),
            (
                Resolution {
                    width: 3840,
                    height: 2160
                },
                Confidence::Certain,
                "ffprobe"
            )
        );
        assert_eq!(s.frame_rate.unwrap().value, Rational::new(50, 1).unwrap());
        let codec = s.codec.unwrap().value;
        assert_eq!(
            (codec.name.as_str(), codec.profile.as_deref()),
            ("hevc", Some("Main 10"))
        );
        assert_eq!(s.bit_depth.unwrap().value, 10);
        assert_eq!(s.duration.unwrap().value, Rational::new(2551, 25).unwrap());
        assert_eq!(s.bit_rate.unwrap().value, 100_000_000);
        assert_eq!(s.creation_time.unwrap().value, "2000-01-01T00:00:00Z");
        let c = s.color_profile.unwrap();
        assert_eq!(
            (c.value, c.confidence),
            (ColorProfile::Hlg, Confidence::High)
        );
        assert_eq!(c.provenance.extractor, "ffprobe");
        assert_eq!(c.superseded, 1);
    }
    #[test]
    fn video_stream_duration_and_bit_rate_beat_the_container_values() {
        let f = facts(
            r#"{"streams":[{"codec_type":"video","codec_name":"h264","duration":"81.147733",
            "bit_rate":"100044910"},{"codec_type":"subtitle","duration":"82.000000"}],
            "format":{"duration":"82.000000","bit_rate":"99036380"}}"#,
        );
        let s = resolve_summary(ResolveInput {
            claims: &[],
            ffprobe: Some(&f),
            telemetry: None,
            overrides: &NONE,
        });
        let d = s.duration.unwrap();
        assert_eq!(d.value, Rational::new(81_147_733, 1_000_000).unwrap());
        assert_eq!(d.provenance.location, "streams[video].duration");
        let b = s.bit_rate.unwrap();
        assert_eq!(b.value, 100_044_910);
        assert_eq!(b.provenance.location, "streams[video].bit_rate");
        // Fallback keeps its own, accurate provenance.
        let s = resolve_summary(ResolveInput {
            claims: &[],
            ffprobe: Some(&facts(HEVC_HLG)),
            telemetry: None,
            overrides: &NONE,
        });
        assert_eq!(s.duration.unwrap().provenance.location, "format.duration");
        assert_eq!(s.bit_rate.unwrap().provenance.location, "format.bit_rate");
    }
    #[test]
    fn bt709_tag_proves_nothing_and_rate_falls_back_to_average() {
        let f = facts(H264_709);
        let s = resolve_summary(ResolveInput {
            claims: &[],
            ffprobe: Some(&f),
            telemetry: None,
            overrides: &NONE,
        });
        assert_eq!(s.color_profile, None);
        assert_eq!(
            s.frame_rate.unwrap().value,
            Rational::new(30000, 1001).unwrap()
        );
        assert_eq!(
            (s.duration, s.bit_rate, s.creation_time),
            (None, None, None)
        );
        // SRT Certain D-Log M beats a BT.709 VUI tag, as DJI_MEDIA says.
        let claims = [color(ColorProfile::DLogM, Confidence::Certain, 0)];
        let s = resolve_summary(ResolveInput {
            claims: &claims,
            ffprobe: Some(&f),
            telemetry: None,
            overrides: &NONE,
        });
        assert_eq!(s.color_profile.unwrap().value, ColorProfile::DLogM);
    }
    #[test]
    fn certain_srt_color_beats_vui_hlg() {
        let f = facts(HEVC_HLG);
        let claims = [color(ColorProfile::DLogM, Confidence::Certain, 0)];
        let s = resolve_summary(ResolveInput {
            claims: &claims,
            ffprobe: Some(&f),
            telemetry: None,
            overrides: &NONE,
        });
        assert_eq!(s.color_profile.unwrap().value, ColorProfile::DLogM);
    }
    #[test]
    fn telemetry_availability_states() {
        let empty = TelemetrySeries::default();
        let s = resolve_summary(ResolveInput {
            claims: &[],
            ffprobe: None,
            telemetry: Some(&empty),
            overrides: &NONE,
        });
        assert_eq!(s.telemetry, TelemetryAvailability::Absent);
        let t = SourceTime {
            ticks: 0,
            timescale: 1000,
        };
        let claims: Vec<Claim> = [(Field::Latitude, "48.1"), (Field::Longitude, "17.1")]
            .into_iter()
            .map(|(f, v)| {
                number(
                    f,
                    Rational::decimal(v).unwrap(),
                    Unit::Degrees,
                    "t",
                    "t".into(),
                    Some(t),
                )
            })
            .chain([number(
                Field::Iso,
                Rational::new(100, 1).unwrap(),
                Unit::Scalar,
                "t",
                "t".into(),
                Some(SourceTime {
                    ticks: 1000,
                    timescale: 1000,
                }),
            )])
            .collect();
        let series = build_telemetry_series(&claims, BUDGET);
        let s = resolve_summary(ResolveInput {
            claims: &[],
            ffprobe: None,
            telemetry: Some(&series),
            overrides: &NONE,
        });
        assert_eq!(
            s.telemetry,
            TelemetryAvailability::Present {
                samples: 2,
                gps_fixes: 1
            }
        );
    }
}
