//! Exact frame positions on the film's timeline.

use aero_core::time::{FrameRate, SeqTime};

/// Sequence frame index of `t`, when it lies exactly on a frame boundary.
pub fn seq_frame(rate: FrameRate, t: SeqTime) -> Option<i64> {
    rate.seq_to_frame_exact(t)
}
