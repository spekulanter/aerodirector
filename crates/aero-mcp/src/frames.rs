//! Exact frame <-> time conversions for the tool layer (integers only).

use aero_api::MediaDescriptor;
use aero_core::{
    source::ExactTime,
    time::{FrameRate, SeqTime},
};

/// Sequence frame index of `t`, when it lies exactly on a frame boundary.
pub fn seq_frame(rate: FrameRate, t: SeqTime) -> Option<i64> {
    rate.seq_to_frame_exact(t)
}

/// Start of sequence frame `frame`.
pub fn frame_seq(rate: FrameRate, frame: i64) -> Result<SeqTime, String> {
    rate.frame_to_seq(frame)
        .ok_or_else(|| format!("frame {frame} is out of range"))
}

/// Source frame index of exact time `t` in `media`, when it is exactly a frame.
pub fn source_frame(media: &MediaDescriptor, t: ExactTime) -> Option<i128> {
    let num = t.num.checked_mul(i128::from(media.frame_rate.num))?;
    let den = t.den.checked_mul(i128::from(media.frame_rate.den))?;
    (den != 0 && num % den == 0).then(|| num / den)
}

/// Exact time of source frame `frame` in `media`.
pub fn source_time(media: &MediaDescriptor, frame: i64) -> Result<ExactTime, String> {
    if frame < 0 {
        return Err("source frames start at 0".into());
    }
    let num = i128::from(frame)
        .checked_mul(i128::from(media.frame_rate.den))
        .ok_or("source frame is out of range")?;
    ExactTime::new(num, i128::from(media.frame_rate.num)).map_err(|e| e.to_string())
}
