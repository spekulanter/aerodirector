//! SubRip (`.srt`) subtitle parsing and placement onto the title track.
//!
//! Parsing is strict and all-or-nothing: the first malformed cue fails the
//! whole import with a line number, so a half-read file never reaches the
//! timeline. Placement is pure integer arithmetic: cue times are milliseconds,
//! converted to flicks exactly and snapped to the sequence frame grid.
use aero_core::time::{FLICKS_PER_SECOND, FrameRate, MAX_SEQUENCE_FLICKS};
use serde::{Deserialize, Serialize};

/// Largest subtitle file accepted, in bytes.
pub const MAX_SRT_BYTES: u64 = 4 * 1024 * 1024;
/// Upper bound on cues per import (a feature film is roughly 1,500).
pub const MAX_SRT_CUES: usize = 5_000;
const FLICKS_PER_MS: i64 = FLICKS_PER_SECOND / 1000;

#[derive(Clone, Debug, PartialEq, Eq, thiserror::Error)]
pub enum SrtError {
    #[error("line {line}: {message}")]
    Malformed { line: usize, message: String },
    #[error("the subtitle file contains no captions")]
    NoCues,
    #[error("the subtitle file has {count} captions; the limit is {max}")]
    TooManyCues { count: usize, max: usize },
    #[error("caption {index} ends after the 24-hour timeline limit")]
    TooLong { index: usize },
    #[error("the file is not UTF-8 or UTF-16 text; re-save the subtitles as UTF-8")]
    Encoding,
    #[error("the file is {size} bytes; subtitle files up to {max} bytes are supported")]
    FileTooLarge { size: u64, max: u64 },
    #[error("the title track already has titles in the subtitle time range; remove them first")]
    TitleTrackOccupied,
}

/// One parsed caption. Times are milliseconds from the start of the file.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SrtCue {
    pub start_ms: i64,
    pub end_ms: i64,
    /// Display lines joined with `\n`; markup stripped, never empty.
    pub text: String,
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct ParsedSrt {
    pub cues: Vec<SrtCue>,
    /// Cues whose text was empty after markup removal.
    pub skipped_empty: u32,
}

/// What an import did, for user feedback.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
pub struct SrtImportReport {
    pub imported: u32,
    /// Cues with no visible text, left out.
    pub skipped_empty: u32,
    /// Cues cut short because the next caption starts before they end.
    pub trimmed_overlaps: u32,
    /// Cues that share a start frame with the previous one and were merged
    /// into it as extra lines.
    pub merged: u32,
}

/// A caption placed on the frame grid, as frame indices `[start, end)`.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PlacedCue {
    pub start_frame: i64,
    pub end_frame: i64,
    pub text: String,
}

/// Decode a subtitle file: UTF-8 (BOM optional) or BOM-marked UTF-16.
pub fn decode_srt_bytes(bytes: &[u8]) -> Result<String, SrtError> {
    let utf16 = |rest: &[u8], le: bool| -> Result<String, SrtError> {
        if !rest.len().is_multiple_of(2) {
            return Err(SrtError::Encoding);
        }
        let units: Vec<u16> = rest
            .as_chunks::<2>()
            .0
            .iter()
            .map(|c| {
                if le {
                    u16::from_le_bytes([c[0], c[1]])
                } else {
                    u16::from_be_bytes([c[0], c[1]])
                }
            })
            .collect();
        String::from_utf16(&units).map_err(|_| SrtError::Encoding)
    };
    match bytes {
        [0xFF, 0xFE, rest @ ..] => utf16(rest, true),
        [0xFE, 0xFF, rest @ ..] => utf16(rest, false),
        _ => String::from_utf8(bytes.to_vec()).map_err(|_| SrtError::Encoding),
    }
}

pub fn parse_srt(input: &str) -> Result<ParsedSrt, SrtError> {
    let input = input.strip_prefix('\u{feff}').unwrap_or(input);
    let lines: Vec<&str> = input.lines().collect();
    let mut parsed = ParsedSrt::default();
    let mut i = 0;
    while i < lines.len() {
        if lines[i].trim().is_empty() {
            i += 1;
            continue;
        }
        let block_start = i;
        let mut end = i;
        while end < lines.len() && !lines[end].trim().is_empty() {
            end += 1;
        }
        let block = &lines[block_start..end];
        i = end;

        // Optional numeric cue index, then the timing line.
        let mut at = 0;
        let first = block[0].trim();
        if !first.is_empty() && first.bytes().all(|b| b.is_ascii_digit()) && block.len() > 1 {
            at = 1;
        }
        let timing_line = block_start + at + 1;
        let timing = block[at].trim();
        let (start_ms, end_ms) = parse_timing(timing).map_err(|message| SrtError::Malformed {
            line: timing_line,
            message,
        })?;
        if end_ms <= start_ms {
            return Err(SrtError::Malformed {
                line: timing_line,
                message: "the caption ends before or when it starts".into(),
            });
        }
        let text = block[at + 1..]
            .iter()
            .map(|l| clean_line(l))
            .filter(|l| !l.is_empty())
            .collect::<Vec<_>>()
            .join("\n");
        if text.is_empty() {
            parsed.skipped_empty += 1;
            continue;
        }
        if parsed.cues.len() == MAX_SRT_CUES {
            return Err(SrtError::TooManyCues {
                count: MAX_SRT_CUES + 1,
                max: MAX_SRT_CUES,
            });
        }
        parsed.cues.push(SrtCue {
            start_ms,
            end_ms,
            text,
        });
    }
    if parsed.cues.is_empty() {
        return Err(SrtError::NoCues);
    }
    Ok(parsed)
}

fn parse_timing(line: &str) -> Result<(i64, i64), String> {
    const HINT: &str = "expected a timing line like 00:00:01,000 --> 00:00:03,500";
    let Some((left, right)) = line.split_once("-->") else {
        return Err(HINT.into());
    };
    // Anything after the end time (position coordinates) is ignored.
    let right = right.split_whitespace().next().unwrap_or("");
    let start = parse_timestamp(left.trim()).ok_or_else(|| HINT.to_string())?;
    let end = parse_timestamp(right).ok_or_else(|| HINT.to_string())?;
    Ok((start, end))
}

/// `H:MM:SS,mmm` (also `.` as separator; 1-3 fractional digits).
fn parse_timestamp(s: &str) -> Option<i64> {
    let (hms, frac) = s.split_once([',', '.'])?;
    let mut parts = hms.split(':');
    let h = digits(parts.next()?, 1, 3)?;
    let m = digits(parts.next()?, 1, 2)?;
    let sec = digits(parts.next()?, 1, 2)?;
    if parts.next().is_some() || m >= 60 || sec >= 60 {
        return None;
    }
    let frac_digits = digits(frac, 1, 3)?;
    let ms = frac_digits * 10_i64.pow(3 - frac.len() as u32);
    Some(((h * 60 + m) * 60 + sec) * 1000 + ms)
}

fn digits(s: &str, min: usize, max: usize) -> Option<i64> {
    if s.len() < min || s.len() > max || !s.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    s.parse().ok()
}

/// Drop `<i>`-style and `{\an8}`-style markup and control characters.
fn clean_line(line: &str) -> String {
    let mut out = String::with_capacity(line.len());
    let mut chars = line.chars().peekable();
    while let Some(c) = chars.next() {
        match c {
            '<' => {
                // Only strip something that closes; a lone "<" is text.
                let rest: String = chars.clone().collect();
                if let Some(close) = rest.find('>') {
                    for _ in 0..=rest[..close].chars().count() {
                        chars.next();
                    }
                } else {
                    out.push(c);
                }
            }
            '{' if chars.peek() == Some(&'\\') => {
                let rest: String = chars.clone().collect();
                if let Some(close) = rest.find('}') {
                    for _ in 0..=rest[..close].chars().count() {
                        chars.next();
                    }
                } else {
                    out.push(c);
                }
            }
            c if c.is_control() => out.push(' '),
            c => out.push(c),
        }
    }
    out.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// Snap cues to the frame grid and resolve overlaps for the single title
/// track: a cue is cut at the next cue's start, and cues starting on the same
/// frame are merged into one multi-line caption.
pub fn place_cues(
    parsed: &ParsedSrt,
    frame_rate: FrameRate,
) -> Result<(Vec<PlacedCue>, SrtImportReport), SrtError> {
    let frame = frame_rate.frame_flicks();
    let snap = |ms: i64| {
        (i128::from(ms) * i128::from(FLICKS_PER_MS) + i128::from(frame) / 2) / i128::from(frame)
    };
    let mut cues: Vec<&SrtCue> = parsed.cues.iter().collect();
    cues.sort_by_key(|c| (c.start_ms, c.end_ms));

    let mut report = SrtImportReport {
        skipped_empty: parsed.skipped_empty,
        ..SrtImportReport::default()
    };
    let mut placed: Vec<PlacedCue> = Vec::with_capacity(cues.len());
    for (index, cue) in cues.iter().enumerate() {
        let start = snap(cue.start_ms);
        let end = snap(cue.end_ms).max(start + 1);
        let (Ok(start), Ok(end)) = (i64::try_from(start), i64::try_from(end)) else {
            return Err(SrtError::TooLong { index: index + 1 });
        };
        if end
            .checked_mul(frame)
            .is_none_or(|flicks| flicks > MAX_SEQUENCE_FLICKS)
        {
            return Err(SrtError::TooLong { index: index + 1 });
        }
        if let Some(prev) = placed.last_mut() {
            if start == prev.start_frame {
                prev.text.push('\n');
                prev.text.push_str(&cue.text);
                prev.end_frame = prev.end_frame.max(end);
                report.merged += 1;
                continue;
            }
            if start < prev.end_frame {
                prev.end_frame = start;
                report.trimmed_overlaps += 1;
            }
        }
        placed.push(PlacedCue {
            start_frame: start,
            end_frame: end,
            text: cue.text.clone(),
        });
    }
    report.imported = u32::try_from(placed.len()).unwrap_or(u32::MAX);
    Ok((placed, report))
}

#[cfg(test)]
mod tests {
    use super::*;
    use aero_core::time::FrameRate;

    const BASIC: &str = "1\n00:00:01,000 --> 00:00:03,500\nHello <i>world</i>\n\n2\n00:00:04,000 --> 00:00:05,000\nLine one\nLine two\n";

    #[test]
    fn parses_basic_file_and_strips_markup() {
        let p = parse_srt(BASIC).unwrap();
        assert_eq!(p.cues.len(), 2);
        assert_eq!(p.cues[0].start_ms, 1_000);
        assert_eq!(p.cues[0].end_ms, 3_500);
        assert_eq!(p.cues[0].text, "Hello world");
        assert_eq!(p.cues[1].text, "Line one\nLine two");
    }

    #[test]
    fn tolerates_bom_crlf_dot_separator_and_missing_index() {
        let src = "\u{feff}1\r\n0:00:01.5 --> 0:00:02.25 X1:10 X2:20\r\n{\\an8}Top\r\n\r\n00:00:03,000 --> 00:00:04,000\r\nNo index\r\n";
        let p = parse_srt(src).unwrap();
        assert_eq!(p.cues[0].start_ms, 1_500);
        assert_eq!(p.cues[0].end_ms, 2_250);
        assert_eq!(p.cues[0].text, "Top");
        assert_eq!(p.cues[1].text, "No index");
    }

    #[test]
    fn decodes_utf8_utf16_and_rejects_other_encodings() {
        assert_eq!(
            decode_srt_bytes("é\u{feff}x".as_bytes()).unwrap(),
            "é\u{feff}x"
        );
        let mut le = vec![0xFF, 0xFE];
        le.extend("hé".encode_utf16().flat_map(u16::to_le_bytes));
        assert_eq!(decode_srt_bytes(&le).unwrap(), "hé");
        let mut be = vec![0xFE, 0xFF];
        be.extend("hé".encode_utf16().flat_map(u16::to_be_bytes));
        assert_eq!(decode_srt_bytes(&be).unwrap(), "hé");
        // Windows-1252 "é".
        assert_eq!(decode_srt_bytes(&[b'h', 0xE9]), Err(SrtError::Encoding));
    }

    #[test]
    fn keeps_unusual_text_verbatim() {
        let src = "1\n00:00:00,000 --> 00:00:01,000\n100% a < b: it's \\ done\n";
        let p = parse_srt(src).unwrap();
        assert_eq!(p.cues[0].text, "100% a < b: it's \\ done");
    }

    #[test]
    fn malformed_timing_reports_line_number() {
        let src = "1\n00:00:01,000 --> 00:00:02,000\nok\n\n2\n00:00:03,000 -> 00:00:04,000\nbad\n";
        let err = parse_srt(src).unwrap_err();
        assert!(matches!(err, SrtError::Malformed { line: 6, .. }), "{err}");
        assert!(err.to_string().starts_with("line 6:"));
    }

    #[test]
    fn rejects_backwards_and_out_of_range_times() {
        let back = "1\n00:00:05,000 --> 00:00:02,000\nx\n";
        assert!(matches!(
            parse_srt(back),
            Err(SrtError::Malformed { line: 2, .. })
        ));
        let range = "1\n00:61:00,000 --> 00:62:00,000\nx\n";
        assert!(matches!(
            parse_srt(range),
            Err(SrtError::Malformed { line: 2, .. })
        ));
    }

    #[test]
    fn rejects_empty_or_non_srt_input() {
        assert_eq!(parse_srt("").unwrap_err(), SrtError::NoCues);
        assert_eq!(parse_srt("\n\n  \n").unwrap_err(), SrtError::NoCues);
        assert!(matches!(
            parse_srt("just some prose\nover two lines\n"),
            Err(SrtError::Malformed { line: 1, .. })
        ));
    }

    #[test]
    fn empty_text_cues_are_skipped_and_counted() {
        let src =
            "1\n00:00:01,000 --> 00:00:02,000\n<i></i>\n\n2\n00:00:03,000 --> 00:00:04,000\nreal\n";
        let p = parse_srt(src).unwrap();
        assert_eq!((p.cues.len(), p.skipped_empty), (1, 1));
    }

    #[test]
    fn snaps_to_frame_grid_exactly() {
        let rate = FrameRate::Fps25;
        let (placed, report) = place_cues(&parse_srt(BASIC).unwrap(), rate).unwrap();
        // 25 fps: 1.000 s = frame 25, 3.500 s = frame 87.5 -> 88 (half up).
        assert_eq!(placed[0].start_frame, 25);
        assert_eq!(placed[0].end_frame, 88);
        assert_eq!(placed[1].start_frame, 100);
        assert_eq!(report.imported, 2);
    }

    #[test]
    fn overlap_is_trimmed_and_same_start_is_merged() {
        let src = "1\n00:00:01,000 --> 00:00:04,000\nA\n\n2\n00:00:02,000 --> 00:00:03,000\nB\n\n3\n00:00:02,000 --> 00:00:03,000\nC\n";
        let (placed, report) = place_cues(&parse_srt(src).unwrap(), FrameRate::Fps25).unwrap();
        assert_eq!(placed.len(), 2);
        assert_eq!(placed[0].end_frame, 50);
        assert_eq!(placed[1].text, "B\nC");
        assert_eq!((report.trimmed_overlaps, report.merged), (1, 1));
    }

    #[test]
    fn unsorted_input_is_ordered_by_start() {
        let src =
            "1\n00:00:05,000 --> 00:00:06,000\nlate\n\n2\n00:00:01,000 --> 00:00:02,000\nearly\n";
        let (placed, _) = place_cues(&parse_srt(src).unwrap(), FrameRate::Fps25).unwrap();
        assert_eq!(placed[0].text, "early");
    }

    #[test]
    fn sub_frame_cue_gets_one_frame_and_overlong_is_rejected() {
        let tiny = "1\n00:00:01,000 --> 00:00:01,001\nx\n";
        let (placed, _) = place_cues(&parse_srt(tiny).unwrap(), FrameRate::Fps25).unwrap();
        assert_eq!(placed[0].end_frame - placed[0].start_frame, 1);
        let long = "1\n23:59:59,000 --> 24:00:01,000\nx\n";
        assert!(matches!(
            place_cues(&parse_srt(long).unwrap(), FrameRate::Fps25),
            Err(SrtError::TooLong { index: 1 })
        ));
    }
}
