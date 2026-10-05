use crate::{
    Claim, ColorProfile, Confidence, Field, Rational, ReadBudget, SourceTime, Unit, Value, claim,
    number,
};
use serde::Serialize;

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct SrtCue {
    pub index: u64,
    pub start: SourceTime,
    pub end: SourceTime,
    pub claims: Vec<Claim>,
}
/// Recover valid cues, ignoring malformed cues. All timestamps are exact ms.
/// Time comes from the cue, never from assumed frame rate or a local date line.
pub fn parse_srt(text: &str, budget: ReadBudget) -> Vec<SrtCue> {
    if text.len() > budget.max_bytes {
        return Vec::new();
    }
    let mut cues = Vec::new();
    let mut claims_left = budget.max_claims;
    let normalized = text.replace("\r\n", "\n").replace('\r', "\n");
    // Stream cue blocks: a newline-dense input must not allocate one fat
    // pointer per line. Only the current cue's text is accumulated.
    let mut lines = normalized.trim_start_matches('\u{feff}').lines();
    loop {
        if cues.len() >= budget.max_samples || claims_left == 0 {
            break;
        }
        let mut block = lines.by_ref().take_while(|line| !line.trim().is_empty());
        let Some(first) = block.next() else {
            if lines.clone().next().is_none() {
                break;
            }
            continue;
        };
        let cue = parse_cue(first, &mut block, claims_left, budget);
        // Invalid headers still consume their entire block so payload lines
        // cannot be mistaken for a new cue without a blank separator.
        block.for_each(drop);
        let Some(SrtCue {
            index,
            start,
            end,
            claims,
        }) = cue
        else {
            continue;
        };
        claims_left -= claims.len();
        cues.push(SrtCue {
            index,
            start,
            end,
            claims,
        });
    }
    cues
}
fn parse_cue<'a>(
    first: &str,
    lines: &mut impl Iterator<Item = &'a str>,
    claims_left: usize,
    budget: ReadBudget,
) -> Option<SrtCue> {
    let index = first.trim().parse::<u64>().ok()?;
    let (start, end) = lines.next()?.split_once("-->")?;
    let start = timestamp(start.trim())?;
    let end = end.split_whitespace().next().and_then(timestamp)?;
    if end < start {
        return None;
    }
    let start = SourceTime {
        ticks: start,
        timescale: 1000,
    };
    let end = SourceTime {
        ticks: end,
        timescale: 1000,
    };
    let mut text = String::new();
    for line in lines {
        if !text.is_empty() {
            text.push(' ');
        }
        text.push_str(line);
    }
    let claims = parse_telemetry_text(
        &text,
        start,
        &format!("SRT cue {index}"),
        ReadBudget {
            max_claims: claims_left,
            ..budget
        },
    );
    Some(SrtCue {
        index,
        start,
        end,
        claims,
    })
}
fn timestamp(s: &str) -> Option<i64> {
    let mut parts = s.split([':', ',', '.']);
    let h = parts.next()?.parse::<i64>().ok()?;
    let m = parts.next()?.parse::<i64>().ok()?;
    let sec = parts.next()?.parse::<i64>().ok()?;
    let millis = parts.next()?;
    if millis.len() != 3 || parts.next().is_some() {
        return None;
    }
    let ms = millis.parse::<i64>().ok()?;
    if h < 0 || !(0..60).contains(&m) || !(0..60).contains(&sec) || !(0..1000).contains(&ms) {
        return None;
    }
    h.checked_mul(3_600_000)?
        .checked_add(m * 60_000)?
        .checked_add(sec * 1000)?
        .checked_add(ms)
}
/// DJI legacy `text` sample: big-endian u16 byte length, padded with NULs.
/// Caller provides the sample's native track PTS (not a frame counter).
pub fn parse_text_sample(
    bytes: &[u8],
    time: SourceTime,
    sample_index: usize,
    budget: ReadBudget,
) -> Vec<Claim> {
    if bytes.len() > budget.max_bytes || time.timescale == 0 {
        return Vec::new();
    }
    let Some(len) = bytes
        .get(..2)
        .map(|b| usize::from(u16::from_be_bytes([b[0], b[1]])))
    else {
        return Vec::new();
    };
    let Some(text) = bytes
        .get(2..2 + len)
        .and_then(|b| std::str::from_utf8(b).ok())
    else {
        return Vec::new();
    };
    let mut claims = parse_telemetry_text(
        text.trim_end_matches('\0'),
        time,
        &format!("text sample {sample_index}"),
        budget,
    );
    for c in &mut claims {
        c.provenance.extractor = "dji.text";
        if c.field == Field::GpsAltitude {
            c.field = Field::GpsThird;
            if let Value::Number { unit, .. } = &mut c.value {
                *unit = Unit::Scalar;
            }
        }
    }
    claims
}
/// Families 1/2/2b/2c/3/3b; no model is inferred from the SRT family.
/// Unlabelled GPS altitude and H remain ambiguous recorded quantities.
pub fn parse_telemetry_text(
    text: &str,
    time: SourceTime,
    location: &str,
    budget: ReadBudget,
) -> Vec<Claim> {
    if text.len() > budget.max_bytes || time.timescale == 0 {
        return Vec::new();
    }
    let mut clean = String::with_capacity(text.len());
    let mut html = false;
    for c in text.chars() {
        match c {
            '<' => {
                html = true;
                clean.push(' ');
            }
            '>' => {
                html = false;
                clean.push(' ');
            }
            _ if !html => clean.push(c),
            _ => {}
        }
    }
    let mut tokens = clean
        .split(|c: char| c.is_whitespace() || "[]:,()=;\0".contains(c))
        .filter(|s| !s.is_empty());
    let single_line =
        tokens.clone().any(|s| s.starts_with("F/")) || tokens.clone().any(|s| s == "SS");
    let modern = tokens.clone().any(|s| s == "FrameCnt");
    let legacy_mini = tokens.clone().any(|s| s == "DZOOM");
    let mut out = Vec::new();
    while let Some(token) = tokens.next() {
        // At most three borrowed tokens are needed for GPS/attitude tuples.
        let mut lookahead = tokens.clone();
        let following = [lookahead.next(), lookahead.next(), lookahead.next()];
        if out.len() >= budget.max_claims {
            break;
        }
        let field_unit = match token {
            "latitude" => Some((Field::Latitude, Unit::Degrees)),
            "longitude" => Some((Field::Longitude, Unit::Degrees)),
            "rel_alt" => Some((Field::RelativeAltitude, Unit::Meters)),
            "abs_alt" => Some((Field::AbsoluteAltitude, Unit::Meters)),
            "iso" | "ISO" => Some((Field::Iso, Unit::Scalar)),
            "shutter" => Some((Field::Shutter, Unit::Seconds)),
            "fnum" => Some((Field::FNumber, Unit::Scalar)),
            "ev" | "EV" => Some((Field::Ev, Unit::Scalar)),
            "ct" => Some((Field::ColorTemperature, Unit::Kelvin)),
            "tint" => Some((Field::Tint, Unit::Scalar)),
            "focal_len" => Some((Field::FocalLength, Unit::Millimeters)),
            "H" | "BAROMETER" => Some((Field::Height, Unit::Meters)),
            "D" => Some((Field::DistanceHome, Unit::Meters)),
            "H.S" => Some((Field::HorizontalSpeed, Unit::MetersPerSecond)),
            "V.S" => Some((Field::VerticalSpeed, Unit::MetersPerSecond)),
            "SS" => Some((Field::Shutter, Unit::Seconds)),
            _ => None,
        };
        if let Some((field, unit)) = field_unit
            && let Some(mut v) = following[0].and_then(Rational::decimal)
        {
            let normalized = if token == "SS" && !following[0].is_some_and(|s| s.contains('/')) {
                if v.numerator <= 0 {
                    None
                } else {
                    Rational::new(
                        i64::try_from(v.denominator).ok().unwrap_or(0),
                        v.numerator as u64,
                    )
                }
            } else if field == Field::FNumber && !v.within(i64::MIN, 30) {
                v.divided_by(100)
            } else if field == Field::FocalLength && !modern {
                v.divided_by(10)
            } else {
                Some(v)
            };
            if let Some(n) = normalized {
                v = n;
            } else {
                continue;
            }
            push_number(&mut out, field, v, unit, location, time, token);
        }
        if let Some(v) = token.strip_prefix("F/").and_then(Rational::decimal) {
            push_number(
                &mut out,
                Field::FNumber,
                v,
                Unit::Scalar,
                location,
                time,
                "F",
            );
        }
        if matches!(token, "GPS" | "HOME" | "F.PRY" | "G.PRY") {
            let fields = match token {
                "GPS" if single_line && legacy_mini => {
                    [Field::Longitude, Field::Latitude, Field::GpsThird]
                }
                "GPS" if single_line => [Field::Longitude, Field::Latitude, Field::GpsAltitude],
                "GPS" => [Field::Latitude, Field::Longitude, Field::GpsAltitude],
                "HOME" if single_line => [
                    Field::HomeLongitude,
                    Field::HomeLatitude,
                    Field::HomeAltitude,
                ],
                "HOME" => [
                    Field::HomeLatitude,
                    Field::HomeLongitude,
                    Field::HomeAltitude,
                ],
                "F.PRY" => [Field::DronePitch, Field::DroneRoll, Field::DroneYaw],
                _ => [Field::GimbalPitch, Field::GimbalRoll, Field::GimbalYaw],
            };
            for (j, field) in fields.into_iter().enumerate() {
                if let Some(v) = following[j].and_then(Rational::decimal) {
                    let unit = if matches!(field, Field::GpsAltitude | Field::HomeAltitude) {
                        Unit::Meters
                    } else {
                        if field == Field::GpsThird {
                            Unit::Scalar
                        } else {
                            Unit::Degrees
                        }
                    };
                    push_number(&mut out, field, v, unit, location, time, token);
                }
            }
        }
        if token == "color_md" {
            let mode = match following[0] {
                Some("default" | "normal") => Some(ColorProfile::Normal),
                Some("hlg") => Some(ColorProfile::Hlg),
                Some("dlog_m") => Some(ColorProfile::DLogM),
                Some("dlog") => Some(ColorProfile::DLog),
                Some("d_cinelike") => Some(ColorProfile::DCinelike),
                _ => None,
            };
            if let Some(mode) = mode {
                out.push(claim(
                    Field::ColorProfile,
                    Value::Color(mode),
                    Confidence::Certain,
                    "dji.srt",
                    format!("{location} color_md"),
                    Some(time),
                ));
            }
        }
    }
    out.truncate(budget.max_claims);
    out
}
fn push_number(
    out: &mut Vec<Claim>,
    field: Field,
    v: Rational,
    unit: Unit,
    location: &str,
    time: SourceTime,
    key: &str,
) {
    let valid = match field {
        Field::Latitude | Field::HomeLatitude => v.within(-90, 90),
        Field::Longitude | Field::HomeLongitude => v.within(-180, 180),
        Field::Iso => v.within(1, 1_000_000) && v.denominator == 1,
        Field::Shutter => v.numerator > 0 && v.within(0, 3600),
        Field::FNumber => v.numerator > 0 && v.within(0, 64),
        _ => true,
    };
    if valid {
        out.push(number(
            field,
            v,
            unit,
            "dji.srt",
            format!("{location} {key}"),
            Some(time),
        ));
    }
}
