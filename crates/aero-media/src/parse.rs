//! Parsers for FFmpeg/ffprobe text output. Pure functions; no IO.
//!
//! FFmpeg output formats are not a stable API, so every parser tolerates
//! CRLF line endings, blank lines, missing headers and unknown extra lines.

use std::collections::{BTreeMap, BTreeSet};

use serde::{Deserialize, Serialize};

/// One `ffmpeg -encoders` entry.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct EncoderEntry {
    /// `V`, `A` or `S`.
    pub kind: char,
    pub description: String,
}

/// Parses `ffmpeg -encoders`. Entries before the `------` separator (the flag
/// legend) are ignored when the separator is present. Lines that do not have
/// a valid six-character flag field followed by a name are skipped.
pub fn parse_encoders(text: &str) -> BTreeMap<String, EncoderEntry> {
    let lines: Vec<&str> = text.lines().collect();
    let body_start = lines
        .iter()
        .position(|l| {
            let t = l.trim();
            !t.is_empty() && t.chars().all(|c| c == '-')
        })
        .map_or(0, |i| i + 1);
    let mut out = BTreeMap::new();
    for line in &lines[body_start..] {
        let mut parts = line.split_whitespace();
        let (Some(flags), Some(name)) = (parts.next(), parts.next()) else {
            continue;
        };
        if !valid_encoder_flags(flags) || !valid_name(name) {
            continue;
        }
        let description = parts.collect::<Vec<_>>().join(" ");
        let kind = flags.chars().next().unwrap_or('.');
        out.insert(name.to_owned(), EncoderEntry { kind, description });
    }
    out
}

fn valid_encoder_flags(flags: &str) -> bool {
    let chars: Vec<char> = flags.chars().collect();
    let allowed: [&[char]; 6] = [
        &['V', 'A', 'S', 'D', 'T'],
        &['F', '.'],
        &['S', '.'],
        &['X', '.'],
        &['B', '.'],
        &['D', '.'],
    ];
    chars.len() == 6
        && chars
            .iter()
            .zip(allowed.iter())
            .all(|(c, set)| set.contains(c))
}

fn valid_name(name: &str) -> bool {
    !name.is_empty()
        && name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
}

/// Parses `ffmpeg -hwaccels`: every bare identifier after the
/// `Hardware acceleration methods:` header (or every identifier line when
/// the header is missing).
pub fn parse_hwaccels(text: &str) -> BTreeSet<String> {
    let lines: Vec<&str> = text.lines().collect();
    let start = lines
        .iter()
        .position(|l| l.trim_start().starts_with("Hardware acceleration methods"))
        .map_or(0, |i| i + 1);
    lines[start..]
        .iter()
        .map(|l| l.trim())
        .filter(|l| valid_name(l))
        .map(str::to_owned)
        .collect()
}

/// Identity and license-relevant flags of the FFmpeg build under test.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct FfmpegBuild {
    /// For example `ffmpeg version 9.0.1-full_build-www.gyan.dev`.
    pub version: String,
    pub enable_gpl: bool,
    pub enable_nonfree: bool,
    pub enable_version3: bool,
}

/// Parses `ffmpeg -version`. Returns `None` without a `ffmpeg version` line.
pub fn parse_version(text: &str) -> Option<FfmpegBuild> {
    let version_line = text
        .lines()
        .map(str::trim)
        .find(|l| l.starts_with("ffmpeg version "))?;
    let version = version_line
        .split(" Copyright")
        .next()
        .unwrap_or(version_line)
        .trim()
        .to_owned();
    let config = text
        .lines()
        .map(str::trim)
        .find(|l| l.starts_with("configuration:"))
        .unwrap_or("");
    let has = |flag: &str| config.split_whitespace().any(|w| w == flag);
    Some(FfmpegBuild {
        version,
        enable_gpl: has("--enable-gpl"),
        enable_nonfree: has("--enable-nonfree"),
        enable_version3: has("--enable-version3"),
    })
}

/// Stream facts read back from an encoded file by ffprobe.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct StreamFacts {
    pub codec_name: Option<String>,
    pub profile: Option<String>,
    pub pix_fmt: Option<String>,
    pub width: Option<u32>,
    pub height: Option<u32>,
    /// Frames actually decoded by ffprobe `-count_frames`.
    pub frames: Option<u64>,
}

#[derive(Deserialize)]
struct ProbeDoc {
    #[serde(default)]
    streams: Vec<ProbeStream>,
}

#[derive(Deserialize)]
struct ProbeStream {
    codec_name: Option<String>,
    profile: Option<String>,
    pix_fmt: Option<String>,
    width: Option<u32>,
    height: Option<u32>,
    nb_read_frames: Option<String>,
}

/// Parses `ffprobe -of json -show_entries stream=...` for the first stream.
pub fn parse_stream_facts(json: &str) -> Result<StreamFacts, String> {
    let doc: ProbeDoc =
        serde_json::from_str(json).map_err(|e| format!("ffprobe JSON is not valid: {e}"))?;
    let s = doc
        .streams
        .into_iter()
        .next()
        .ok_or_else(|| "ffprobe found no video stream".to_owned())?;
    let frames = match s.nb_read_frames {
        None => None,
        Some(n) => Some(
            n.parse::<u64>()
                .map_err(|_| format!("ffprobe frame count {n:?} is not a number"))?,
        ),
    };
    Ok(StreamFacts {
        codec_name: s.codec_name,
        profile: s.profile,
        pix_fmt: s.pix_fmt,
        width: s.width,
        height: s.height,
        frames,
    })
}

/// One decoded frame from FFmpeg's `framemd5` muxer.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct FrameHash {
    pub pts: i64,
    pub size: u64,
    pub md5: String,
}

/// Parses `-f framemd5` output for stream 0. Comment lines start with `#`.
pub fn parse_framemd5(text: &str) -> Result<Vec<FrameHash>, String> {
    let mut out = Vec::new();
    for line in text.lines().map(str::trim) {
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        let fields: Vec<&str> = line.split(',').map(str::trim).collect();
        let [stream, _dts, pts, _duration, size, md5] = fields.as_slice() else {
            return Err(format!("unexpected framemd5 line: {line:?}"));
        };
        if *stream != "0" {
            continue;
        }
        let pts = pts
            .parse()
            .map_err(|_| format!("bad framemd5 pts in {line:?}"))?;
        let size = size
            .parse()
            .map_err(|_| format!("bad framemd5 size in {line:?}"))?;
        if md5.len() != 32 || !md5.chars().all(|c| c.is_ascii_hexdigit()) {
            return Err(format!("bad framemd5 hash in {line:?}"));
        }
        out.push(FrameHash {
            pts,
            size,
            md5: (*md5).to_owned(),
        });
    }
    Ok(out)
}

/// Video time base and per-frame PTS of a file, in presentation order.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PtsList {
    pub time_base: String,
    pub pts: Vec<i64>,
}

#[derive(Deserialize)]
struct PtsDoc {
    #[serde(default)]
    streams: Vec<PtsStream>,
    #[serde(default)]
    frames: Vec<PtsFrame>,
}

#[derive(Deserialize)]
struct PtsStream {
    time_base: Option<String>,
}

#[derive(Deserialize)]
struct PtsFrame {
    pts: Option<i64>,
}

/// Parses `ffprobe -show_entries stream=time_base:frame=pts -of json`.
/// Every frame must carry a PTS.
pub fn parse_pts_json(json: &str) -> Result<PtsList, String> {
    let doc: PtsDoc =
        serde_json::from_str(json).map_err(|e| format!("ffprobe JSON is not valid: {e}"))?;
    let time_base = doc
        .streams
        .into_iter()
        .find_map(|s| s.time_base)
        .ok_or_else(|| "ffprobe reported no video time base".to_owned())?;
    let pts = doc
        .frames
        .iter()
        .enumerate()
        .map(|(i, f)| f.pts.ok_or_else(|| format!("frame {i} has no PTS")))
        .collect::<Result<Vec<_>, _>>()?;
    Ok(PtsList { time_base, pts })
}

/// Extracts the Media Foundation transform name from a verbose `*_mf` log.
pub fn parse_mft_name(stderr: &str) -> Option<String> {
    stderr.lines().find_map(|l| {
        let rest = l.split("MFT name: '").nth(1)?;
        Some(rest.split('\'').next()?.to_owned())
    })
}

/// Extracts `Using device VVVV:DDDD (Name)` hints from verbose hwaccel logs.
pub fn parse_device_hints(stderr: &str) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for l in stderr.lines() {
        if let Some(rest) = l.split("Using device ").nth(1) {
            let hint = rest.trim().trim_end_matches('.').to_owned();
            if !out.contains(&hint) {
                out.push(hint);
            }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    const ENCODERS: &str = "Encoders:\r
 V..... = Video\r
 A..... = Audio\r
 S..... = Subtitle\r
 .F.... = Frame-level multithreading\r
 ------\r
 V....D a64multi             Multicolor charset for Commodore 64 (codec a64_multi)\r
 V....D h264_nvenc           NVIDIA NVENC H.264 encoder (codec h264)\r
 V..... h264_mf              H264 via MediaFoundation (codec h264)\r
\r
 A....D aac                  AAC (Advanced Audio Coding)\r
 garbage line without flags\r
 VZZZZZ bogus                bad flags\r
 V....D\r
 V....D hevc_qsv             HEVC (Intel Quick Sync Video acceleration) (codec hevc)\r
";

    #[test]
    fn encoders_parse_with_crlf_legend_and_garbage() {
        let e = parse_encoders(ENCODERS);
        assert_eq!(
            e.keys().map(String::as_str).collect::<Vec<_>>(),
            ["a64multi", "aac", "h264_mf", "h264_nvenc", "hevc_qsv"]
        );
        assert_eq!(e["aac"].kind, 'A');
        assert_eq!(
            e["h264_nvenc"].description,
            "NVIDIA NVENC H.264 encoder (codec h264)"
        );
        // Legend entries such as "V..... = Video" must not become encoders.
        assert!(!e.contains_key("="));
    }

    #[test]
    fn encoders_parse_without_header_or_separator() {
        let e = parse_encoders(" V....D h264_amf  AMD AMF H.264 Encoder (codec h264)\n");
        assert!(e.contains_key("h264_amf"));
        assert!(parse_encoders("").is_empty());
        assert!(parse_encoders("ffmpeg: command not found\n").is_empty());
    }

    #[test]
    fn hwaccels_parse() {
        let h = parse_hwaccels("Hardware acceleration methods:\r\ncuda\r\nd3d11va\r\n\r\nqsv\r\n");
        assert_eq!(
            h.into_iter().collect::<Vec<_>>(),
            ["cuda", "d3d11va", "qsv"]
        );
        let bare = parse_hwaccels("dxva2\nd3d12va\n");
        assert!(bare.contains("d3d12va"));
        assert!(parse_hwaccels("Hardware acceleration methods:\n").is_empty());
    }

    #[test]
    fn version_and_license_flags() {
        let v = parse_version(
            "ffmpeg version 9.0.1-full_build-www.gyan.dev Copyright (c) 2000-2026 the FFmpeg developers\n\
             built with gcc\nconfiguration: --enable-gpl --enable-version3 --enable-static\n",
        )
        .expect("version");
        assert_eq!(v.version, "ffmpeg version 9.0.1-full_build-www.gyan.dev");
        assert!(v.enable_gpl && v.enable_version3 && !v.enable_nonfree);
        assert_eq!(parse_version("no banner here"), None);
        // --enable-gpl-ish words must not match by prefix.
        let v = parse_version("ffmpeg version x\nconfiguration: --enable-gplv3-not\n").expect("v");
        assert!(!v.enable_gpl);
    }

    #[test]
    fn stream_facts_parse_and_reject() {
        let f = parse_stream_facts(
            r#"{"programs":[],"streams":[{"codec_name":"hevc","profile":"Main 10","width":1280,"height":720,"pix_fmt":"yuv420p10le","nb_read_frames":"30"}]}"#,
        )
        .expect("facts");
        assert_eq!(f.profile.as_deref(), Some("Main 10"));
        assert_eq!(f.frames, Some(30));
        assert!(parse_stream_facts(r#"{"streams":[]}"#).is_err());
        assert!(parse_stream_facts("not json").is_err());
        assert!(parse_stream_facts(r#"{"streams":[{"nb_read_frames":"N/A"}]}"#).is_err());
        let f = parse_stream_facts(r#"{"streams":[{"codec_name":"h264"}]}"#).expect("partial");
        assert_eq!(f.frames, None);
    }

    #[test]
    fn framemd5_parse() {
        let t = "#format: frame checksums\n#version: 2\n#tb 0: 1/30\n\
                 0,          0,          0,        1,  1382400, 0123456789abcdef0123456789abcdef\r\n\
                 1,          0,          0,     1024,     4096, ffffffffffffffffffffffffffffffff\n\
                 0,          1,          1,        1,  1382400, 00000000000000000000000000000000\n";
        let f = parse_framemd5(t).expect("parse");
        assert_eq!(f.len(), 2);
        assert_eq!(f[1].pts, 1);
        assert!(parse_framemd5("0, 0, 0, 1, 10, nothex\n").is_err());
        assert!(parse_framemd5("0, 0\n").is_err());
        assert!(parse_framemd5("").expect("empty").is_empty());
    }

    #[test]
    fn pts_json_parse() {
        let p = parse_pts_json(
            r#"{"frames":[{"pts":0},{"pts":1001},{"pts":2002}],"streams":[{"time_base":"1/30000"}]}"#,
        )
        .expect("pts");
        assert_eq!(p.time_base, "1/30000");
        assert_eq!(p.pts, [0, 1001, 2002]);
        assert!(parse_pts_json(r#"{"frames":[{}],"streams":[{"time_base":"1/30"}]}"#).is_err());
        assert!(parse_pts_json(r#"{"frames":[],"streams":[]}"#).is_err());
    }

    #[test]
    fn mft_and_device_hints() {
        let log = "[h264_mf @ 0x1] MFT name: 'H264 Encoder MFT'\n\
                   [D3D11VA @ 0x2] Using device 8086:a788 (Intel(R) UHD Graphics).\n\
                   [D3D11VA @ 0x3] Using device 8086:a788 (Intel(R) UHD Graphics).\n";
        assert_eq!(parse_mft_name(log).as_deref(), Some("H264 Encoder MFT"));
        assert_eq!(
            parse_device_hints(log),
            ["8086:a788 (Intel(R) UHD Graphics)"]
        );
        assert_eq!(parse_mft_name("nothing"), None);
    }
}
