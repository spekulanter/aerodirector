//! Pure parsing of `ffprobe -show_streams -show_format -of json` text.
//! No IO and no process: the caller supplies the JSON bytes. Unknown, `N/A`
//! or implausible values become `None`; they are never guessed.
use crate::{Rational, ReadBudget};
use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum FfprobeError {
    /// Input is larger than `ReadBudget::max_bytes`.
    Budget,
    Utf8,
    /// Not JSON of the expected shape. The parser's message is dropped on
    /// purpose: it can quote untrusted input.
    Syntax,
    NoVideoStream,
    MissingCodec,
}
impl std::fmt::Display for FfprobeError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(match self {
            Self::Budget => "ffprobe JSON exceeds the byte budget",
            Self::Utf8 => "ffprobe JSON is not UTF-8",
            Self::Syntax => "ffprobe JSON is malformed",
            Self::NoVideoStream => "no video stream",
            Self::MissingCodec => "video stream has no codec name",
        })
    }
}
impl std::error::Error for FfprobeError {}

/// Facts of the first non-thumbnail video stream plus container values.
/// Rates and duration are exact reduced rationals (seconds / frames per second).
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct FfprobeFacts {
    pub codec_name: String,
    pub profile: Option<String>,
    pub pix_fmt: Option<String>,
    /// From `pix_fmt` (or `bits_per_raw_sample` when the format is absent).
    pub bit_depth: Option<u8>,
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub r_frame_rate: Option<Rational>,
    pub avg_frame_rate: Option<Rational>,
    pub color_primaries: Option<String>,
    pub color_transfer: Option<String>,
    pub color_space: Option<String>,
    /// Video-stream duration in seconds. The container value also covers the
    /// data and subtitle tracks, whose coverage is rounded up to whole seconds.
    pub video_duration: Option<Rational>,
    pub container_duration: Option<Rational>,
    /// Video-stream average bit rate in bits per second; the container rate
    /// also counts the other tracks.
    pub video_bit_rate: Option<u64>,
    pub container_bit_rate: Option<u64>,
    /// Validated `YYYY-MM-DDThh:mm:ss[.f]Z` container tag, text only.
    pub creation_time: Option<String>,
}

#[derive(Deserialize)]
struct Root {
    #[serde(default)]
    streams: Vec<Stream>,
    format: Option<Format>,
}
#[derive(Deserialize)]
struct Stream {
    codec_type: Option<String>,
    codec_name: Option<String>,
    profile: Option<String>,
    pix_fmt: Option<String>,
    width: Option<u32>,
    height: Option<u32>,
    r_frame_rate: Option<String>,
    avg_frame_rate: Option<String>,
    color_primaries: Option<String>,
    color_transfer: Option<String>,
    color_space: Option<String>,
    bits_per_raw_sample: Option<String>,
    duration: Option<String>,
    bit_rate: Option<String>,
    disposition: Option<Disposition>,
}
#[derive(Deserialize)]
struct Disposition {
    attached_pic: Option<u8>,
}
#[derive(Deserialize)]
struct Format {
    duration: Option<String>,
    bit_rate: Option<String>,
    tags: Option<Tags>,
}
#[derive(Deserialize)]
struct Tags {
    creation_time: Option<String>,
}

pub fn parse_ffprobe_json(input: &[u8], budget: ReadBudget) -> Result<FfprobeFacts, FfprobeError> {
    if input.len() > budget.max_bytes {
        return Err(FfprobeError::Budget);
    }
    let text = std::str::from_utf8(input).map_err(|_| FfprobeError::Utf8)?;
    // serde_json's default nesting limit (128) bounds recursion.
    let root: Root = serde_json::from_str(text).map_err(|_| FfprobeError::Syntax)?;
    let stream = root
        .streams
        .iter()
        .find(|s| {
            s.codec_type.as_deref() == Some("video")
                && s.disposition.as_ref().and_then(|d| d.attached_pic) != Some(1)
        })
        .ok_or(FfprobeError::NoVideoStream)?;
    let codec_name = stream
        .codec_name
        .as_deref()
        .and_then(label)
        .ok_or(FfprobeError::MissingCodec)?;
    let format = root.format.as_ref();
    let pix_fmt = stream.pix_fmt.as_deref().and_then(label);
    let bit_depth = pix_fmt.as_deref().and_then(bit_depth_of).or_else(|| {
        let bits = stream.bits_per_raw_sample.as_deref()?.parse::<u8>().ok()?;
        (8..=16).contains(&bits).then_some(bits)
    });
    Ok(FfprobeFacts {
        codec_name,
        profile: stream.profile.as_deref().and_then(label),
        pix_fmt,
        bit_depth,
        width: stream.width.filter(|v| *v > 0),
        height: stream.height.filter(|v| *v > 0),
        r_frame_rate: stream.r_frame_rate.as_deref().and_then(rate),
        avg_frame_rate: stream.avg_frame_rate.as_deref().and_then(rate),
        color_primaries: stream.color_primaries.as_deref().and_then(tag),
        color_transfer: stream.color_transfer.as_deref().and_then(tag),
        color_space: stream.color_space.as_deref().and_then(tag),
        video_duration: stream.duration.as_deref().and_then(seconds),
        container_duration: format.and_then(|f| f.duration.as_deref()).and_then(seconds),
        video_bit_rate: stream.bit_rate.as_deref().and_then(bits_per_second),
        container_bit_rate: format
            .and_then(|f| f.bit_rate.as_deref())
            .and_then(bits_per_second),
        creation_time: format
            .and_then(|f| f.tags.as_ref())
            .and_then(|t| t.creation_time.as_deref())
            .and_then(creation_time),
    })
}

/// Short printable ASCII text only; untrusted strings must stay small.
fn label(s: &str) -> Option<String> {
    (!s.is_empty() && s.len() <= 64 && s.bytes().all(|b| b == b' ' || b.is_ascii_graphic()))
        .then(|| s.to_owned())
}
/// ffprobe spells missing color tags `unknown` (or omits them).
fn tag(s: &str) -> Option<String> {
    label(s).filter(|s| s != "unknown" && s != "unspecified")
}
/// `N/D` or `N`. Zero rates (`0/0`, `0/1`) are "no rate", not 0 fps.
fn rate(s: &str) -> Option<Rational> {
    let (n, d) = s.split_once('/').unwrap_or((s, "1"));
    let (n, d) = (n.parse::<u64>().ok()?, d.parse::<u64>().ok()?);
    if n == 0 || d == 0 {
        return None;
    }
    Rational::new(i64::try_from(n).ok()?, d)
}
fn seconds(s: &str) -> Option<Rational> {
    (!s.is_empty() && s.bytes().all(|b| b.is_ascii_digit() || b == b'.'))
        .then(|| Rational::decimal(s))
        .flatten()
}
fn bits_per_second(s: &str) -> Option<u64> {
    s.parse::<u64>().ok().filter(|v| *v > 0)
}
/// Exact bit depth from the pix_fmt spelling; unknown formats stay unknown.
/// `nv12` ends in digits but is 8-bit, so digits count only after a `p` (or
/// `gray`), as in `yuv420p10le`, `p010le`, `gray12le`.
fn bit_depth_of(pix_fmt: &str) -> Option<u8> {
    let base = pix_fmt
        .strip_suffix("le")
        .or_else(|| pix_fmt.strip_suffix("be"))
        .unwrap_or(pix_fmt);
    let digits = base.len() - base.trim_end_matches(|c: char| c.is_ascii_digit()).len();
    let (head, tail) = base.split_at(base.len() - digits);
    if !tail.is_empty() && (head.ends_with('p') || head == "gray") {
        let bits = tail.parse::<u8>().ok()?;
        return [9, 10, 12, 14, 16].contains(&bits).then_some(bits);
    }
    let planar8 =
        digits == 0 && base.ends_with('p') && (base.starts_with("yuv") || base.starts_with("gbrp"));
    (planar8
        || matches!(
            pix_fmt,
            "nv12" | "nv21" | "rgb24" | "bgr24" | "gray" | "pal8"
        ))
    .then_some(8)
}
fn creation_time(s: &str) -> Option<String> {
    let b = s.as_bytes();
    let digit = |i: usize| b.get(i).is_some_and(u8::is_ascii_digit);
    let shape = b.len() >= 19
        && [0, 1, 2, 3, 5, 6, 8, 9, 11, 12, 14, 15, 17, 18]
            .into_iter()
            .all(digit)
        && b[4] == b'-'
        && b[7] == b'-'
        && matches!(b[10], b'T' | b' ')
        && b[13] == b':'
        && b[16] == b':';
    let rest = s.get(19..)?;
    let frac_ok = match rest.strip_prefix('.') {
        Some(r) => {
            let f = r.strip_suffix('Z').unwrap_or(r);
            (1..=9).contains(&f.len()) && f.bytes().all(|c| c.is_ascii_digit())
        }
        None => rest.is_empty() || rest == "Z",
    };
    let num = |r: std::ops::Range<usize>| s.get(r)?.parse::<u32>().ok();
    let ranges = (1..=12).contains(&num(5..7)?)
        && (1..=31).contains(&num(8..10)?)
        && num(11..13)? < 24
        && num(14..16)? < 60
        && num(17..19)? < 61;
    (shape && frac_ok && ranges).then(|| s.to_owned())
}

#[cfg(test)]
mod tests {
    use super::*;
    const BUDGET: ReadBudget = ReadBudget {
        max_bytes: 1 << 20,
        max_samples: 1000,
        max_claims: 1000,
        max_boxes: 1000,
    };
    fn parse(json: &str) -> Result<FfprobeFacts, FfprobeError> {
        parse_ffprobe_json(json.as_bytes(), BUDGET)
    }
    fn r(n: i64, d: u64) -> Option<Rational> {
        Rational::new(n, d)
    }
    const H264: &str = r#"{"streams":[
      {"codec_type":"video","codec_name":"h264","profile":"High","width":1920,"height":1080,
       "pix_fmt":"yuv420p","r_frame_rate":"30000/1001","avg_frame_rate":"30000/1001",
       "color_space":"bt709","color_transfer":"bt709","color_primaries":"bt709"}],
      "format":{"duration":"10.500000","bit_rate":"50000000",
       "tags":{"creation_time":"2000-01-01T00:00:00.000000Z"}}}"#;
    const HEVC_HLG: &str = r#"{"streams":[
      {"codec_type":"video","codec_name":"hevc","profile":"Main 10","width":3840,"height":2160,
       "pix_fmt":"yuv420p10le","r_frame_rate":"50/1","avg_frame_rate":"50/1",
       "color_space":"bt2020nc","color_transfer":"arib-std-b67","color_primaries":"bt2020"}],
      "format":{"duration":"102.04","bit_rate":"100000000"}}"#;

    #[test]
    fn h264_8bit_29_97() {
        let f = parse(H264).unwrap();
        assert_eq!(
            (f.codec_name.as_str(), f.profile.as_deref()),
            ("h264", Some("High"))
        );
        assert_eq!(f.bit_depth, Some(8));
        assert_eq!((f.width, f.height), (Some(1920), Some(1080)));
        assert_eq!(f.r_frame_rate, r(30000, 1001));
        assert_eq!(f.avg_frame_rate, r(30000, 1001));
        assert_eq!(f.container_duration, r(21, 2));
        assert_eq!(f.container_bit_rate, Some(50_000_000));
        assert_eq!((f.video_duration, f.video_bit_rate), (None, None));
        assert_eq!(f.color_transfer.as_deref(), Some("bt709"));
        assert_eq!(
            f.creation_time.as_deref(),
            Some("2000-01-01T00:00:00.000000Z")
        );
    }
    #[test]
    fn hevc_main10_hlg_reduces_rates() {
        let f = parse(HEVC_HLG).unwrap();
        assert_eq!(f.profile.as_deref(), Some("Main 10"));
        assert_eq!(f.bit_depth, Some(10));
        assert_eq!(f.r_frame_rate, r(50, 1));
        assert_eq!(f.color_transfer.as_deref(), Some("arib-std-b67"));
        assert_eq!(f.container_duration, r(2551, 25));
        assert_eq!(f.creation_time, None);
        let f = parse(&HEVC_HLG.replace("50/1", "100000/2000")).unwrap();
        assert_eq!(f.r_frame_rate, r(50, 1));
    }
    #[test]
    fn thumbnail_stream_and_audio_are_skipped() {
        let j = r#"{"streams":[
          {"codec_type":"audio","codec_name":"aac"},
          {"codec_type":"video","codec_name":"mjpeg","disposition":{"attached_pic":1}},
          {"codec_type":"video","codec_name":"hevc","pix_fmt":"yuv420p"}],"format":{}}"#;
        assert_eq!(parse(j).unwrap().codec_name, "hevc");
    }
    #[test]
    fn odd_values_stay_unknown() {
        let j = r#"{"streams":[{"codec_type":"video","codec_name":"h264","width":0,
          "pix_fmt":"weird","r_frame_rate":"0/0","avg_frame_rate":"1/0",
          "color_space":"unknown","color_primaries":"unspecified"}],
          "format":{"duration":"N/A","bit_rate":"N/A","tags":{"creation_time":"yesterday"}}}"#;
        let f = parse(j).unwrap();
        assert_eq!(f.bit_depth, None);
        assert_eq!(f.width, None);
        assert_eq!((f.r_frame_rate, f.avg_frame_rate), (None, None));
        assert_eq!((f.color_space, f.color_primaries), (None, None));
        assert_eq!(
            (f.container_duration, f.container_bit_rate, f.creation_time),
            (None, None, None)
        );
        assert_eq!((f.video_duration, f.video_bit_rate), (None, None));
    }
    #[test]
    fn video_stream_values_are_kept_apart_from_container_values() {
        // Shape of real DJI output: the subtitle track rounds the container up.
        let j = r#"{"streams":[
          {"codec_type":"video","codec_name":"h264","duration":"81.147733",
           "bit_rate":"100044910","bits_per_raw_sample":"10"},
          {"codec_type":"subtitle","codec_name":"mov_text","duration":"82.000000"}],
          "format":{"duration":"82.000000","bit_rate":"99036380"}}"#;
        let f = parse(j).unwrap();
        assert_eq!(f.video_duration, r(81_147_733, 1_000_000));
        assert_eq!(f.container_duration, r(82, 1));
        assert_eq!(
            (f.video_bit_rate, f.container_bit_rate),
            (Some(100_044_910), Some(99_036_380))
        );
        assert_eq!(f.bit_depth, Some(10)); // bits_per_raw_sample without pix_fmt
    }
    #[test]
    fn bit_depth_table() {
        for (fmt, bits) in [
            ("yuv420p", Some(8)),
            ("yuvj420p", Some(8)),
            ("nv12", Some(8)),
            ("yuv422p10le", Some(10)),
            ("yuv444p12be", Some(12)),
            ("p010le", Some(10)),
            ("gray12le", Some(12)),
            ("rgb24", Some(8)),
            ("yuv420p11le", None),
            ("", None),
            ("mystery", None),
        ] {
            assert_eq!(bit_depth_of(fmt), bits, "{fmt}");
        }
    }
    #[test]
    fn malformed_inputs_give_typed_errors() {
        assert_eq!(parse("not json"), Err(FfprobeError::Syntax));
        assert_eq!(parse(""), Err(FfprobeError::Syntax));
        assert_eq!(parse("[]"), Err(FfprobeError::Syntax));
        assert_eq!(parse(r#"{"streams":"x"}"#), Err(FfprobeError::Syntax));
        assert_eq!(
            parse(r#"{"streams":[{"codec_type":"video","width":"wide"}]}"#),
            Err(FfprobeError::Syntax)
        );
        assert_eq!(parse("{}"), Err(FfprobeError::NoVideoStream));
        assert_eq!(
            parse(r#"{"streams":[{"codec_type":"audio"}]}"#),
            Err(FfprobeError::NoVideoStream)
        );
        assert_eq!(
            parse(r#"{"streams":[{"codec_type":"video"}]}"#),
            Err(FfprobeError::MissingCodec)
        );
        assert_eq!(
            parse(r#"{"streams":[{"codec_type":"video","codec_name":"hé"}]}"#),
            Err(FfprobeError::MissingCodec)
        );
        assert_eq!(
            parse_ffprobe_json(&[0xff, 0xfe], BUDGET),
            Err(FfprobeError::Utf8)
        );
        let small = ReadBudget {
            max_bytes: 10,
            ..BUDGET
        };
        assert_eq!(
            parse_ffprobe_json(H264.as_bytes(), small),
            Err(FfprobeError::Budget)
        );
        let deep = format!("{}{}", "[".repeat(100_000), "]".repeat(100_000));
        assert_eq!(parse(&deep), Err(FfprobeError::Syntax));
    }
}
