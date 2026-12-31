//! Clips that fit together in their colours.

use crate::{
    Studio, film_graph,
    footage::{picture_rate, working_video},
};
use aero_analysis::sheet::{Tile, pictures};
use aero_api::{MediaRole, ProjectSession};
use aero_core::{ids::ClipId, model::CreativeLook, style::ColorAdjust};
use aero_render::matching::{Rgb, Tone, matched, pixels, seen};

/// Pictures of a clip that are measured, small ones.
const LOOKS: u64 = 3;
const SIZE: (usize, usize) = (80, 45);

/// What makes clips fit together.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Matching {
    /// The clip the others were brought to.
    pub like: ClipId,
    /// Clips that change, with their new adjustments.
    pub changes: Vec<(ClipId, ColorAdjust)>,
}

struct Shot {
    clip: ClipId,
    pixels: Vec<Rgb>,
    adjust: ColorAdjust,
    look: CreativeLook,
    tone: Tone,
}

impl Studio {
    /// Bring the colours of `clips` to those of `like`, or, when nothing is
    /// said, to the clip that is most like all the others. `strength` is in
    /// percent. Ready-made parts are left alone.
    pub fn match_colours(
        &self,
        session: &ProjectSession,
        clips: Option<&[ClipId]>,
        like: Option<ClipId>,
        strength: u8,
    ) -> Result<Matching, String> {
        let graph = film_graph(session)?;
        let mut tiles = Vec::new();
        let mut wanted = Vec::new();
        for segment in &graph.segments {
            let video = session
                .media_list()
                .iter()
                .find(|m| m.id == segment.media_id)
                .filter(|m| m.role == MediaRole::Footage);
            let Some((video, rate)) = video.and_then(|v| Some((v, picture_rate(v)?))) else {
                continue;
            };
            let (first, end) = (segment.source_first_frame, segment.source_end_frame);
            let first = u64::try_from(first).unwrap_or(0);
            let span = u64::try_from(end).unwrap_or(0).saturating_sub(first);
            tiles.extend((0..LOOKS).map(|n| Tile {
                video: working_video(video),
                frame: first + span * (2 * n + 1) / (2 * LOOKS),
                rate,
                label: String::new(),
            }));
            wanted.push((segment.clip_id, segment.adjust, segment.look));
        }
        let seen_pictures = pictures(&tiles, SIZE.0, SIZE.1, self.ffmpeg());
        let shots: Vec<Shot> = wanted
            .into_iter()
            .zip(seen_pictures.chunks(LOOKS as usize))
            .filter_map(|((clip, adjust, look), pictures)| {
                let pixels: Vec<Rgb> = pictures.iter().flatten().flat_map(|p| pixels(p)).collect();
                (!pixels.is_empty()).then(|| Shot {
                    clip,
                    tone: Tone::of(&seen(&pixels, adjust, look)),
                    pixels,
                    adjust,
                    look,
                })
            })
            .collect();
        if shots.len() < 2 {
            return Err("there are not two shots to compare".into());
        }
        let model = match like {
            Some(id) => shots
                .iter()
                .find(|s| s.clip == id)
                .ok_or("the clip to match is not in the film or cannot be read")?,
            None => shots
                .iter()
                .min_by(|a, b| {
                    let far =
                        |s: &Shot| shots.iter().map(|o| s.tone.distance(&o.tone)).sum::<f32>();
                    far(a).total_cmp(&far(b))
                })
                .ok_or("there is nothing to compare")?,
        };
        let changes = shots
            .iter()
            .filter(|s| s.clip != model.clip && clips.is_none_or(|c| c.contains(&s.clip)))
            .filter_map(|s| {
                let adjust = matched(&s.pixels, s.adjust, s.look, &model.tone, strength);
                (adjust != s.adjust).then_some((s.clip, adjust))
            })
            .collect();
        Ok(Matching {
            like: model.clip,
            changes,
        })
    }
}
