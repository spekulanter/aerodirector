//! Contact sheets: many small pictures with captions on one JPEG.

use crate::{
    Studio,
    footage::{picture_rate, working_video},
};
use aero_analysis::sheet::{Layout, Tile, contact_sheet};
use aero_api::MediaDescriptor;
use aero_core::ids::MediaId;
use aero_core::time::FrameRate;
use std::path::Path;

/// One small picture of a video.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Picture {
    pub media_id: MediaId,
    pub frame: u64,
    pub label: String,
}

/// Widest sheet; AI clients shrink anything larger.
const SHEET_WIDTH: usize = 1560;

fn layout(count: usize, grid: bool) -> Layout {
    let columns = match count {
        0..=1 => 1,
        2..=4 => 2,
        5..=9 => 3,
        10..=20 => 4,
        _ => 5,
    };
    Layout {
        columns,
        tile_width: (SHEET_WIDTH / columns).min(960),
        grid,
    }
}

impl Studio {
    /// A JPEG with one picture of the footage per entry.
    pub fn footage_sheet(
        &self,
        media: &[MediaDescriptor],
        pictures: &[Picture],
    ) -> Result<Vec<u8>, String> {
        self.sheet(media, pictures, layout(pictures.len(), false))
    }

    /// A JPEG with four pictures in a row.
    pub fn closer_sheet(
        &self,
        media: &[MediaDescriptor],
        pictures: &[Picture],
    ) -> Result<Vec<u8>, String> {
        let layout = Layout {
            columns: 4,
            tile_width: SHEET_WIDTH / 4,
            grid: false,
        };
        self.sheet(media, pictures, layout)
    }

    fn sheet(
        &self,
        media: &[MediaDescriptor],
        pictures: &[Picture],
        layout: Layout,
    ) -> Result<Vec<u8>, String> {
        let tiles: Vec<Tile> = pictures
            .iter()
            .filter_map(|p| {
                let video = media.iter().find(|m| m.id == p.media_id)?;
                Some(Tile {
                    video: working_video(video),
                    frame: p.frame,
                    rate: picture_rate(video)?,
                    label: p.label.clone(),
                })
            })
            .collect();
        contact_sheet(&tiles, layout, self.ffmpeg()).map(|s| s.jpeg)
    }

    /// A JPEG with the given frames of the rendered film. A `grid` tells where
    /// in the picture something is.
    pub fn film_sheet(
        &self,
        film: &Path,
        rate: FrameRate,
        frames: &[(u64, String)],
        grid: bool,
    ) -> Result<Vec<u8>, String> {
        let (num, den) = rate.fps();
        let rate = u32::try_from(num)
            .ok()
            .zip(u32::try_from(den).ok())
            .and_then(|(num, den)| aero_analysis::FrameRate::new(num, den))
            .ok_or("the film has no usable frame rate")?;
        let tiles: Vec<Tile> = frames
            .iter()
            .map(|(frame, label)| Tile {
                video: film.to_path_buf(),
                frame: *frame,
                rate,
                label: label.clone(),
            })
            .collect();
        contact_sheet(&tiles, layout(tiles.len(), grid), self.ffmpeg()).map(|s| s.jpeg)
    }
}
