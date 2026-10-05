use crate::{
    Claim, Confidence, Field, Rational, ReadBudget, SourceTime, Unit, Value, claim, number,
};
use serde::Serialize;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
pub enum BoxError {
    Truncated,
    InvalidSize,
    Budget,
    UnsupportedTable,
}
impl std::fmt::Display for BoxError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{self:?}")
    }
}
impl std::error::Error for BoxError {}
#[derive(Clone, Copy, Debug)]
pub struct Atom<'a> {
    pub kind: [u8; 4],
    pub offset: usize,
    pub payload: &'a [u8],
}
/// Parse one sibling list, supporting ordinary, extended and to-end box sizes.
pub fn boxes(bytes: &[u8], budget: ReadBudget) -> Result<Vec<Atom<'_>>, BoxError> {
    if bytes.len() > budget.max_bytes {
        return Err(BoxError::Budget);
    }
    let mut out = Vec::new();
    let mut pos = 0;
    while pos < bytes.len() {
        if out.len() >= budget.max_boxes {
            return Err(BoxError::Budget);
        }
        let header = bytes.get(pos..pos + 8).ok_or(BoxError::Truncated)?;
        let size = be32(header, 0)?;
        let kind = [header[4], header[5], header[6], header[7]];
        let (size, head) = match size {
            0 => (bytes.len() - pos, 8),
            1 => (
                usize::try_from(be64(bytes, pos + 8)?).map_err(|_| BoxError::InvalidSize)?,
                16,
            ),
            _ => (size as usize, 8),
        };
        if size < head {
            return Err(BoxError::InvalidSize);
        }
        let end = pos.checked_add(size).ok_or(BoxError::InvalidSize)?;
        let payload = bytes.get(pos + head..end).ok_or(BoxError::Truncated)?;
        out.push(Atom {
            kind,
            offset: pos,
            payload,
        });
        pos = end;
    }
    Ok(out)
}
/// Input is the udta payload, without the box header. Unknown/private tags
/// (notably serials and comments) are deliberately ignored.
pub fn parse_udta(bytes: &[u8], budget: ReadBudget) -> Result<Vec<Claim>, BoxError> {
    let mut out = Vec::new();
    for atom in boxes(bytes, budget)? {
        if out.len() >= budget.max_claims {
            break;
        }
        if atom.kind == *b"\xa9mdl" {
            let code = atom.payload.split(|b| *b == 0).next().unwrap_or_default();
            let Ok(code) = std::str::from_utf8(code) else {
                continue;
            };
            if code.len() < 4
                || code.len() > 10
                || !code.starts_with("FC")
                || !code[2..].bytes().all(|b| b.is_ascii_digit())
            {
                continue;
            }
            out.push(claim(
                Field::ModelCode,
                Value::Text(code.into()),
                Confidence::Certain,
                "dji.udta",
                "moov/udta/©mdl".into(),
                None,
            ));
            if code == "FC3682" {
                // Owner-identified Mini 3 corpus, six independent ©mdl atoms.
                out.push(claim(
                    Field::DroneModel,
                    Value::Text("DJI Mini 3".into()),
                    Confidence::High,
                    "dji.udta",
                    "moov/udta/©mdl FC3682; SP-08 owner-confirmed model map v1".into(),
                    None,
                ));
            }
            continue;
        }
        let field = match &atom.kind {
            b"\xa9gpt" => Some(Field::GimbalPitch),
            b"\xa9gyw" => Some(Field::GimbalYaw),
            b"\xa9grl" => Some(Field::GimbalRoll),
            b"\xa9fpt" => Some(Field::DronePitch),
            b"\xa9fyw" => Some(Field::DroneYaw),
            b"\xa9frl" => Some(Field::DroneRoll),
            _ => None,
        };
        if let Some(field) = field
            && let Some(v) = quicktime_string(atom.payload)
                .and_then(Rational::decimal)
                .filter(|v| v.within(-360, 360))
        {
            let mut c = number(
                field,
                v,
                Unit::Degrees,
                "dji.udta",
                format!(
                    "moov/udta/©{} snapshot",
                    String::from_utf8_lossy(&atom.kind[1..])
                ),
                None,
            );
            c.confidence = Confidence::High;
            out.push(c);
        }
        if atom.kind == *b"\xa9xyz"
            && let Some(s) = quicktime_string(atom.payload)
        {
            // ISO 6709 signed latitude/longitude, optionally altitude.
            let starts = s
                .char_indices()
                .filter(|(_, c)| matches!(c, '+' | '-'))
                .take(4)
                .map(|(i, _)| i)
                .collect::<Vec<_>>();
            if (2..=3).contains(&starts.len()) && starts[0] == 0 {
                let lat = &s[..starts[1]];
                let lon = &s[starts[1]..starts.get(2).copied().unwrap_or(s.len())];
                if let (Some(lat), Some(lon)) = (
                    Rational::decimal(lat),
                    Rational::decimal(lon.trim_end_matches('/')),
                ) && lat.within(-90, 90)
                    && lon.within(-180, 180)
                {
                    out.push(number(
                        Field::Latitude,
                        lat,
                        Unit::Degrees,
                        "dji.udta",
                        "moov/udta/©xyz latitude snapshot".into(),
                        None,
                    ));
                    out.push(number(
                        Field::Longitude,
                        lon,
                        Unit::Degrees,
                        "dji.udta",
                        "moov/udta/©xyz longitude snapshot".into(),
                        None,
                    ));
                }
                // Ignore optional altitude: its datum is not verified in slice 1.
            }
        }
    }
    out.truncate(budget.max_claims);
    Ok(out)
}
fn quicktime_string(bytes: &[u8]) -> Option<&str> {
    let len = usize::from(u16::from_be_bytes(bytes.get(..2)?.try_into().ok()?));
    std::str::from_utf8(bytes.get(4..4 + len)?)
        .ok()
        .map(|s| s.trim_end_matches('\0'))
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct Sample {
    pub offset: u64,
    pub size: u32,
    pub time: SourceTime,
    pub duration: u32,
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct Track {
    pub id: u32,
    pub handler: [u8; 4],
    pub codec: [u8; 4],
    pub timescale: u32,
    /// Metadata sample table only; video offsets are not materialized.
    pub samples: Vec<Sample>,
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct Movie {
    pub claims: Vec<Claim>,
    pub tracks: Vec<Track>,
}
/// Consumes a complete moov payload. Slice-1 reader handles unfragmented MP4,
/// one sample description, native PTS and only identity edit lists. Unsupported
/// timing is rejected rather than silently assigning false source times.
pub fn parse_moov(bytes: &[u8], budget: ReadBudget) -> Result<Movie, BoxError> {
    let mut movie = Movie {
        claims: Vec::new(),
        tracks: Vec::new(),
    };
    let mut remaining = budget.max_samples;
    for atom in boxes(bytes, budget)? {
        match &atom.kind {
            b"udta" => {
                let available = budget.max_claims - movie.claims.len();
                movie.claims.extend(parse_udta(
                    atom.payload,
                    ReadBudget {
                        max_claims: available,
                        ..budget
                    },
                )?);
            }
            b"trak" => {
                let track = parse_track(
                    atom.payload,
                    ReadBudget {
                        max_samples: remaining,
                        ..budget
                    },
                )?;
                remaining -= track.samples.len();
                movie.tracks.push(track);
            }
            _ => {}
        }
    }
    Ok(movie)
}
fn child<'a>(bytes: &'a [u8], kind: &[u8; 4], budget: ReadBudget) -> Result<&'a [u8], BoxError> {
    boxes(bytes, budget)?
        .into_iter()
        .find(|b| &b.kind == kind)
        .map(|b| b.payload)
        .ok_or(BoxError::Truncated)
}
fn parse_track(bytes: &[u8], budget: ReadBudget) -> Result<Track, BoxError> {
    let tkhd = child(bytes, b"tkhd", budget)?;
    let id = be32(tkhd, if version(tkhd)? == 1 { 20 } else { 12 })?;
    let mdia = child(bytes, b"mdia", budget)?;
    let mdhd = child(mdia, b"mdhd", budget)?;
    let timescale = be32(mdhd, if version(mdhd)? == 1 { 20 } else { 12 })?;
    if timescale == 0 {
        return Err(BoxError::InvalidSize);
    }
    let hdlr = child(mdia, b"hdlr", budget)?;
    let handler = hdlr
        .get(8..12)
        .ok_or(BoxError::Truncated)?
        .try_into()
        .map_err(|_| BoxError::Truncated)?;
    let minf = child(mdia, b"minf", budget)?;
    let stbl = child(minf, b"stbl", budget)?;
    let stsd = child(stbl, b"stsd", budget)?;
    if be32(stsd, 4)? != 1 {
        return Err(BoxError::UnsupportedTable);
    }
    let descriptions = boxes(stsd.get(8..).ok_or(BoxError::Truncated)?, budget)?;
    if descriptions.len() != 1 {
        return Err(BoxError::UnsupportedTable);
    }
    let codec = descriptions[0].kind;
    let mut track = Track {
        id,
        handler,
        codec,
        timescale,
        samples: Vec::new(),
    };
    // Other models' opaque djmd/dbgi are enumerated, not misdecoded as Mini 3.
    if !matches!(&codec, b"text" | b"priv") {
        return Ok(track);
    }
    for atom in boxes(bytes, budget)? {
        if atom.kind == *b"edts" {
            let elst = child(atom.payload, b"elst", budget)?;
            let v = version(elst)?;
            if be32(elst, 4)? != 1 {
                return Err(BoxError::UnsupportedTable);
            }
            let (media_time, rate) = if v == 1 {
                (be64(elst, 16)?, be32(elst, 24)?)
            } else {
                (u64::from(be32(elst, 12)?), be32(elst, 16)?)
            };
            if media_time != 0 || rate != 0x0001_0000 {
                return Err(BoxError::UnsupportedTable);
            }
        }
    }
    let stsz = child(stbl, b"stsz", budget)?;
    let uniform = be32(stsz, 4)?;
    let count = be32(stsz, 8)? as usize;
    if count > budget.max_samples {
        return Err(BoxError::Budget);
    }
    let sizes = if uniform != 0 {
        vec![uniform; count]
    } else {
        table(stsz, 12, count, 4)?
            .as_chunks::<4>()
            .0
            .iter()
            .map(|b| u32::from_be_bytes([b[0], b[1], b[2], b[3]]))
            .collect()
    };
    let siblings = boxes(stbl, budget)?;
    let co = siblings
        .iter()
        .find(|b| matches!(&b.kind, b"stco" | b"co64"))
        .ok_or(BoxError::Truncated)?;
    let chunks = be32(co.payload, 4)? as usize;
    if chunks > budget.max_samples {
        return Err(BoxError::Budget);
    }
    let width = if co.kind == *b"co64" { 8 } else { 4 };
    let raw = table(co.payload, 8, chunks, width)?;
    let offsets = (0..chunks)
        .map(|i| {
            if width == 8 {
                be64(raw, i * width)
            } else {
                be32(raw, i * width).map(u64::from)
            }
        })
        .collect::<Result<Vec<_>, _>>()?;
    let stsc = child(stbl, b"stsc", budget)?;
    let runs = be32(stsc, 4)? as usize;
    if runs > budget.max_samples {
        return Err(BoxError::Budget);
    }
    let raw = table(stsc, 8, runs, 12)?;
    let mut mappings = Vec::new();
    for i in 0..runs {
        let first = be32(raw, i * 12)? as usize;
        let per = be32(raw, i * 12 + 4)? as usize;
        if first == 0
            || per == 0
            || be32(raw, i * 12 + 8)? != 1
            || mappings.last().is_some_and(|&(prev, _)| first <= prev)
        {
            return Err(BoxError::UnsupportedTable);
        }
        mappings.push((first, per));
    }
    if count > 0 && mappings.first().map(|m| m.0) != Some(1) {
        return Err(BoxError::UnsupportedTable);
    }
    let stts = child(stbl, b"stts", budget)?;
    let runs = be32(stts, 4)? as usize;
    if runs > budget.max_samples {
        return Err(BoxError::Budget);
    }
    let raw = table(stts, 8, runs, 8)?;
    let mut durations = Vec::new();
    for i in 0..runs {
        let n = be32(raw, i * 8)? as usize;
        let duration = be32(raw, i * 8 + 4)?;
        if n > count - durations.len() {
            return Err(BoxError::UnsupportedTable);
        }
        durations.extend(std::iter::repeat_n(duration, n));
    }
    if durations.len() != count {
        return Err(BoxError::UnsupportedTable);
    }
    // Timed text has no composition offsets in the observed corpus.
    if siblings.iter().any(|b| b.kind == *b"ctts") {
        return Err(BoxError::UnsupportedTable);
    }
    let mut index = 0;
    let mut mapping = 0;
    let mut ticks = 0i64;
    for (chunk, base) in offsets.into_iter().enumerate() {
        while mapping + 1 < mappings.len() && mappings[mapping + 1].0 <= chunk + 1 {
            mapping += 1;
        }
        let per = mappings
            .get(mapping)
            .map(|m| m.1)
            .ok_or(BoxError::UnsupportedTable)?;
        if per > count - index {
            return Err(BoxError::UnsupportedTable);
        }
        let mut offset = base;
        for _ in 0..per {
            track.samples.push(Sample {
                offset,
                size: sizes[index],
                time: SourceTime { ticks, timescale },
                duration: durations[index],
            });
            offset = offset
                .checked_add(u64::from(sizes[index]))
                .ok_or(BoxError::InvalidSize)?;
            ticks = ticks
                .checked_add(i64::from(durations[index]))
                .ok_or(BoxError::InvalidSize)?;
            index += 1;
        }
    }
    if index != count {
        return Err(BoxError::UnsupportedTable);
    }
    Ok(track)
}
fn version(bytes: &[u8]) -> Result<u8, BoxError> {
    match bytes.first() {
        Some(v @ (0 | 1)) => Ok(*v),
        _ => Err(BoxError::UnsupportedTable),
    }
}
fn table(bytes: &[u8], start: usize, count: usize, width: usize) -> Result<&[u8], BoxError> {
    let end = start
        .checked_add(count.checked_mul(width).ok_or(BoxError::InvalidSize)?)
        .ok_or(BoxError::InvalidSize)?;
    bytes.get(start..end).ok_or(BoxError::Truncated)
}
fn be32(bytes: &[u8], offset: usize) -> Result<u32, BoxError> {
    Ok(u32::from_be_bytes(
        bytes
            .get(offset..offset + 4)
            .ok_or(BoxError::Truncated)?
            .try_into()
            .map_err(|_| BoxError::Truncated)?,
    ))
}
fn be64(bytes: &[u8], offset: usize) -> Result<u64, BoxError> {
    Ok(u64::from_be_bytes(
        bytes
            .get(offset..offset + 8)
            .ok_or(BoxError::Truncated)?
            .try_into()
            .map_err(|_| BoxError::Truncated)?,
    ))
}
