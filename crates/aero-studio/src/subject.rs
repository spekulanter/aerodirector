//! Where the subject of a clip is, for cutting a picture of another shape out
//! of it.

use crate::{Studio, footage::working_video};
use aero_api::{MediaDescriptor, ProjectSession};
use aero_core::source::ExactTime;
use aero_media::runner::quiet_command;
use std::{path::Path, process::Stdio, thread};

const WIDTH: usize = 160;
const HEIGHT: usize = 90;
const MIDDLE: u16 = 500;

/// Which way the picture is cut.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Cut {
    /// Left and right, for an upright picture.
    Sides,
    /// Above and below, for a very wide one.
    TopAndBottom,
}

impl Studio {
    /// The subject of every clip in the order of the film, in thousandths from
    /// the left or upper edge. `visible` is the part that stays, in
    /// thousandths. A clip that cannot be read gets the middle.
    pub fn subjects(&self, session: &ProjectSession, cut: Cut, visible: u16) -> Vec<u16> {
        let Ok(view) = session.timeline_view() else {
            return Vec::new();
        };
        let find = |clip: &aero_api::TimelineClip| {
            let media = session
                .media_list()
                .iter()
                .find(|m| m.id == clip.media_id)?;
            self.subject(media, clip.source_in, clip.source_out, cut, visible)
        };
        thread::scope(|scope| {
            let mut found = Vec::with_capacity(view.clips.len());
            for some in view.clips.chunks(6) {
                let looking: Vec<_> = some.iter().map(|c| scope.spawn(|| find(c))).collect();
                found.extend(
                    looking
                        .into_iter()
                        .map(|l| l.join().ok().flatten().unwrap_or(MIDDLE)),
                );
            }
            found
        })
    }

    fn subject(
        &self,
        media: &MediaDescriptor,
        from: ExactTime,
        to: ExactTime,
        cut: Cut,
        visible: u16,
    ) -> Option<u16> {
        let video = working_video(media);
        let mut weight = vec![0f32; if cut == Cut::Sides { WIDTH } else { HEIGHT }];
        let mut seen = 0;
        for part in [1, 3, 5] {
            let at = between(from, to, part, 6)?;
            if let Some(picture) = small_picture(&self.places.ffmpeg, &video, &at) {
                add_weight(&picture, cut, &mut weight);
                seen += 1;
            }
        }
        (seen > 0).then(|| best_window(&weight, visible))
    }
}

/// `part / of` of the way from one time to the other, in seconds for FFmpeg.
fn between(from: ExactTime, to: ExactTime, part: i128, of: i128) -> Option<String> {
    let nanos = |t: ExactTime| t.num.checked_mul(1_000_000_000)?.checked_div(t.den);
    let (a, b) = (nanos(from)?, nanos(to)?);
    let at = (a + (b - a) * part / of).max(0);
    Some(format!("{}.{:09}", at / 1_000_000_000, at % 1_000_000_000))
}

fn small_picture(ffmpeg: &Path, video: &Path, at: &str) -> Option<Vec<u8>> {
    let out = quiet_command(ffmpeg)
        .args([
            "-v",
            "error",
            "-nostdin",
            "-ss",
            at,
            "-protocol_whitelist",
            "file",
            "-i",
        ])
        .arg(video)
        .args(["-map", "0:v:0", "-frames:v", "1"])
        .args([
            "-vf",
            &format!("scale={WIDTH}:{HEIGHT}:flags=area,format=rgb24"),
        ])
        .args(["-f", "rawvideo", "-"])
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .output()
        .ok()?;
    (out.stdout.len() == WIDTH * HEIGHT * 3).then_some(out.stdout)
}

/// What catches the eye: colours unlike the rest of the picture and edges that
/// stand alone. Fine texture everywhere, such as a forest, cancels out.
#[allow(clippy::float_arithmetic, reason = "brightness, not time")]
fn add_weight(picture: &[u8], cut: Cut, weight: &mut [f32]) {
    let count = (WIDTH * HEIGHT) as f32;
    let pixel = |x: usize, y: usize| {
        let i = (y * WIDTH + x) * 3;
        [0, 1, 2].map(|c| f32::from(picture[i + c]))
    };
    // Patches of 5 x 5 pixels, so that single leaves do not count.
    let patch = |x: usize, y: usize| {
        let mut sum = [0f32; 3];
        for (dx, dy) in (0..5).flat_map(|dy| (0..5).map(move |dx| (dx, dy))) {
            let p = pixel((x + dx).min(WIDTH - 1), (y + dy).min(HEIGHT - 1));
            for c in 0..3 {
                sum[c] += p[c] / 25.0;
            }
        }
        sum
    };
    let mut mean = [0f32; 3];
    for i in 0..WIDTH * HEIGHT {
        for (c, m) in mean.iter_mut().enumerate() {
            *m += f32::from(picture[i * 3 + c]) / count;
        }
    }
    let mut patches = Vec::new();
    let mut total = 0f32;
    for y in (0..HEIGHT).step_by(5) {
        // The mean of the row stands for sky, horizon and ground, which are
        // unlike the rest of the picture but no subject.
        let row: Vec<[f32; 3]> = (0..WIDTH).step_by(5).map(|x| patch(x, y)).collect();
        let mut usual = [0f32; 3];
        for p in &row {
            for c in 0..3 {
                usual[c] += p[c] / row.len() as f32;
            }
        }
        for (i, p) in row.iter().enumerate() {
            let far = |from: [f32; 3]| (0..3).map(|c| (p[c] - from[c]).powi(2)).sum::<f32>().sqrt();
            let much = far(usual) + 0.3 * far(mean);
            total += much;
            patches.push((i * 5, y, much));
        }
    }
    let usual = total / patches.len() as f32;
    for (x, y, much) in patches {
        // Only what stands out counts, and strongly so.
        let stands_out = (much / usual.max(1.0) - 1.0).max(0.0).powi(2);
        let place = if cut == Cut::Sides { x } else { y };
        for cell in weight.iter_mut().skip(place).take(5) {
            *cell += stands_out;
        }
    }
}

/// The middle of the window that holds the most, staying near the middle of
/// the picture when nothing stands out.
#[allow(
    clippy::float_arithmetic,
    clippy::cast_possible_truncation,
    clippy::cast_sign_loss,
    reason = "a place in the picture, not time"
)]
fn best_window(weight: &[f32], visible: u16) -> u16 {
    let all = weight.len();
    let wide = (all * usize::from(visible.min(1000)) / 1000).max(1);
    if wide >= all {
        return MIDDLE;
    }
    let sum: f32 = weight.iter().sum::<f32>().max(1e-3);
    let score = |start: usize| {
        let middle = start as f32 + wide as f32 / 2.0;
        // Weight near the middle of the window counts more.
        let held: f32 = weight[start..start + wide]
            .iter()
            .enumerate()
            .map(|(i, w)| w * (1.0 - ((start + i) as f32 + 0.5 - middle).abs() / wide as f32))
            .sum();
        held / sum - 0.12 * (middle / all as f32 - 0.5).abs()
    };
    let best = (0..=all - wide)
        .max_by(|a, b| score(*a).total_cmp(&score(*b)))
        .unwrap_or((all - wide) / 2);
    (((best * 2 + wide) * 500) / all) as u16
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Green ground under a blue sky with a red block at `x`.
    fn scene(x: Option<usize>) -> Vec<u8> {
        let mut picture = Vec::with_capacity(WIDTH * HEIGHT * 3);
        for py in 0..HEIGHT {
            for px in 0..WIDTH {
                let block = x.is_some_and(|x| (x..x + 12).contains(&px)) && (40..60).contains(&py);
                let noise = u8::try_from((px * 7 + py * 13) % 9).unwrap();
                picture.extend(match (block, py < 30) {
                    (true, _) => [200, 60, 50],
                    (_, true) => [130, 170, 230 - noise],
                    _ => [60 + noise, 110 + noise, 50],
                });
            }
        }
        picture
    }

    fn found(picture: &[u8]) -> u16 {
        let mut weight = vec![0f32; WIDTH];
        add_weight(picture, Cut::Sides, &mut weight);
        best_window(&weight, 316)
    }

    #[test]
    fn a_subject_at_the_side_is_found() {
        for (x, near) in [(20, 160), (74, 500), (125, 820)] {
            let at = found(&scene(Some(x)));
            assert!(at.abs_diff(near) < 60, "{x}: {at}");
        }
    }

    #[test]
    fn without_a_subject_the_middle_stays() {
        assert!(found(&scene(None)).abs_diff(500) < 40);
        assert_eq!(best_window(&[1.0; 10], 1000), 500);
    }
}
