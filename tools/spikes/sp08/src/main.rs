//! Read-only spike harness. Never creates outputs or launches a process.
use aero_dji::{
    Claim, Field, ReadBudget, ResolveInput, UserOverrides, build_telemetry_series,
    capability_claims, parse_ffprobe_json, parse_moov, parse_text_sample, resolve_summary,
};
use serde::Serialize;
use std::{
    error::Error,
    fs::File,
    io::{Read, Seek, SeekFrom},
};

#[derive(Serialize)]
struct BoxSummary {
    kind: String,
    offset: u64,
    size: u64,
}
#[derive(Serialize)]
struct TrackSummary {
    id: u32,
    handler: String,
    codec: String,
    timescale: u32,
    samples: usize,
    claims: Vec<Claim>,
}
#[derive(Serialize)]
struct Report {
    location_omitted: bool,
    boxes: Vec<BoxSummary>,
    claims: Vec<Claim>,
    tracks: Vec<TrackSummary>,
}
fn main() -> Result<(), Box<dyn Error>> {
    const USAGE: &str = "usage: sp08-dji-inspect FILE [--include-location] \
        [--summary [--ffprobe-json FILE]]";
    let mut args = std::env::args_os().skip(1);
    let path = args.next().ok_or(USAGE)?;
    let (mut include_location, mut summary, mut ffprobe_json) = (false, false, None);
    while let Some(arg) = args.next() {
        match arg.to_str() {
            Some("--include-location") => include_location = true,
            Some("--summary") => summary = true,
            Some("--ffprobe-json") => ffprobe_json = Some(args.next().ok_or(USAGE)?),
            _ => return Err("unknown option".into()),
        }
    }
    if ffprobe_json.is_some() && !summary {
        return Err("--ffprobe-json requires --summary".into());
    }
    if summary && include_location {
        return Err("--summary never contains locations".into());
    }
    let mut file = File::open(path)?;
    let budget = ReadBudget::default();
    let (top, moov, mdats) = read_movie(&mut file, budget)?;
    let movie = parse_moov(&moov, budget)?;
    let mut report = Report {
        location_omitted: !include_location,
        boxes: top,
        claims: movie.claims,
        tracks: Vec::new(),
    };
    // Slice-1 model resolution: the single supported udta model claim.
    if let Some(model) = report.claims.iter().find(|c| c.field == Field::DroneModel) {
        let capabilities = capability_claims(model);
        if capabilities.len() > budget.max_claims.saturating_sub(report.claims.len()) {
            return Err("claim budget exceeded".into());
        }
        report.claims.extend(capabilities);
    }
    let mut timed_claims = Vec::new();
    let mut bytes_left = budget.max_bytes;
    let mut claims_left = budget.max_claims.saturating_sub(report.claims.len());
    for track in movie.tracks {
        let mut claims = Vec::new();
        if track.codec == *b"text" {
            for (i, sample) in track.samples.iter().enumerate() {
                let end = sample
                    .offset
                    .checked_add(u64::from(sample.size))
                    .ok_or("sample overflow")?;
                if !mdats
                    .iter()
                    .any(|&(start, limit)| sample.offset >= start && end <= limit)
                {
                    return Err("sample outside mdat".into());
                }
                let size = sample.size as usize;
                if size > bytes_left {
                    return Err("sample byte budget exceeded".into());
                }
                bytes_left -= size;
                let mut bytes = vec![0; size];
                file.seek(SeekFrom::Start(sample.offset))?;
                file.read_exact(&mut bytes)?;
                let parsed = parse_text_sample(
                    &bytes,
                    sample.time,
                    i,
                    ReadBudget {
                        // One lookahead claim distinguishes truncation from an exact fit.
                        max_claims: claims_left.saturating_add(1),
                        ..budget
                    },
                );
                append_claims(&mut claims, parsed, &mut claims_left)?;
            }
        }
        if summary {
            timed_claims.extend(claims.iter().cloned());
        }
        redact(&mut claims, include_location);
        report.tracks.push(TrackSummary {
            id: track.id,
            handler: fourcc(track.handler),
            codec: fourcc(track.codec),
            timescale: track.timescale,
            samples: track.samples.len(),
            claims,
        });
    }
    if summary {
        // Read-only: the ffprobe JSON is produced by the operator beforehand.
        let facts = match ffprobe_json {
            Some(json) => {
                let mut file = File::open(json)?;
                if file.metadata()?.len() > budget.max_bytes as u64 {
                    return Err("ffprobe JSON exceeds byte budget".into());
                }
                let mut bytes = Vec::new();
                file.read_to_end(&mut bytes)?;
                Some(parse_ffprobe_json(&bytes, budget)?)
            }
            None => None,
        };
        let series = build_telemetry_series(&timed_claims, budget);
        // Slice-1 claims carry the capability step already; the resolver adds
        // its own from the recorded model, and agreeing duplicates are harmless.
        let summary = resolve_summary(ResolveInput {
            claims: &report.claims,
            ffprobe: facts.as_ref(),
            telemetry: Some(&series),
            overrides: &UserOverrides::default(),
        });
        serde_json::to_writer_pretty(std::io::stdout().lock(), &summary)?;
        return Ok(());
    }
    redact(&mut report.claims, include_location);
    serde_json::to_writer_pretty(std::io::stdout().lock(), &report)?;
    Ok(())
}
fn append_claims(
    claims: &mut Vec<Claim>,
    parsed: Vec<Claim>,
    remaining: &mut usize,
) -> Result<(), Box<dyn Error>> {
    if parsed.len() > *remaining {
        return Err("claim budget exceeded".into());
    }
    *remaining -= parsed.len();
    claims.extend(parsed);
    Ok(())
}

fn redact(claims: &mut Vec<Claim>, include_location: bool) {
    if !include_location {
        claims.retain(|c| {
            !matches!(
                c.field,
                Field::Latitude | Field::Longitude | Field::HomeLatitude | Field::HomeLongitude
            )
        });
    }
}
fn fourcc(kind: [u8; 4]) -> String {
    kind.into_iter()
        .map(|b| {
            if b.is_ascii_graphic() {
                char::from(b)
            } else {
                '?'
            }
        })
        .collect()
}
type MovieBytes = (Vec<BoxSummary>, Vec<u8>, Vec<(u64, u64)>);
fn read_movie(file: &mut File, budget: ReadBudget) -> Result<MovieBytes, Box<dyn Error>> {
    let len = file.metadata()?.len();
    let mut pos = 0u64;
    let mut top = Vec::new();
    let mut moov = None;
    let mut mdats = Vec::new();
    while pos < len {
        if top.len() >= budget.max_boxes {
            return Err("box budget exceeded".into());
        }
        if len - pos < 8 {
            return Err("truncated box".into());
        }
        file.seek(SeekFrom::Start(pos))?;
        let mut header = [0; 8];
        file.read_exact(&mut header)?;
        let size = u32::from_be_bytes(header[..4].try_into()?);
        let kind: [u8; 4] = header[4..].try_into()?;
        let (size, head) = match size {
            0 => (len - pos, 8),
            1 => {
                let mut extended = [0; 8];
                file.read_exact(&mut extended)?;
                (u64::from_be_bytes(extended), 16)
            }
            _ => (u64::from(size), 8),
        };
        let end = pos.checked_add(size).ok_or("box overflow")?;
        if size < head || end > len {
            return Err("invalid box size".into());
        }
        top.push(BoxSummary {
            kind: fourcc(kind),
            offset: pos,
            size,
        });
        match &kind {
            b"moov" => {
                if moov.is_some() {
                    return Err("multiple moov boxes".into());
                }
                let count = usize::try_from(size - head)?;
                if count > budget.max_bytes {
                    return Err("moov byte budget exceeded".into());
                }
                let mut bytes = vec![0; count];
                file.read_exact(&mut bytes)?;
                moov = Some(bytes);
            }
            b"mdat" => mdats.push((pos + head, end)),
            b"moof" => return Err("fragmented MP4 unsupported in slice 1".into()),
            _ => {}
        }
        pos = end;
    }
    Ok((top, moov.ok_or("missing moov")?, mdats))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn exact_claim_budget_and_empty_following_sample_succeed() {
        let sample = include_bytes!("../../../../crates/aero-dji/tests/fixtures/mini3-text.bin");
        let time = aero_dji::SourceTime {
            ticks: 0,
            timescale: 30000,
        };
        let budget = ReadBudget::default();
        let expected = parse_text_sample(sample, time, 0, budget).len();
        let mut remaining = expected;
        let mut claims = Vec::new();
        let parsed = parse_text_sample(
            sample,
            time,
            0,
            ReadBudget {
                max_claims: remaining + 1,
                ..budget
            },
        );
        append_claims(&mut claims, parsed, &mut remaining).unwrap();
        assert_eq!(remaining, 0);
        append_claims(&mut claims, Vec::new(), &mut remaining).unwrap();
        assert_eq!(claims.len(), expected);
    }
    #[test]
    fn truncated_sample_claims_are_rejected() {
        let sample = include_bytes!("../../../../crates/aero-dji/tests/fixtures/mini3-text.bin");
        let time = aero_dji::SourceTime {
            ticks: 0,
            timescale: 30000,
        };
        let budget = ReadBudget::default();
        let mut remaining = 1;
        let parsed = parse_text_sample(
            sample,
            time,
            0,
            ReadBudget {
                max_claims: remaining + 1,
                ..budget
            },
        );
        assert_eq!(parsed.len(), 2);
        assert!(append_claims(&mut Vec::new(), parsed, &mut remaining).is_err());
        assert_eq!(remaining, 1);
    }
}
