//! Exporting: what the person can choose, how big the file gets and where it
//! goes.

use std::path::PathBuf;

use aero_core::time::{FrameRate, Rational32};
use aero_mcp::{ExportCodec, ExportOrder, ExportQuality, ExportShape, ExportSize};
use aero_render::{Codec, Fit, Output, OutputResolution, Quality};
use serde::{Deserialize, Serialize};
use specta::Type;
use tauri::{AppHandle, Manager, State};

use super::{
    ApiError, AppState, OpenProject,
    film::{aside, fail, folder_name, name_of, with_project},
    jobs, mcp, taste,
};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "snake_case")]
pub enum Shape {
    Wide,
    Upright,
    Square,
    Portrait,
    Cinema,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "snake_case")]
pub enum CodecName {
    H264,
    H265,
    // The two code generators disagree on where a number begins.
    #[serde(rename = "av1")]
    Av1,
    ProRes,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "snake_case")]
pub enum QualityName {
    Small,
    Balanced,
    Best,
}

/// The file as the person wants it.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(deny_unknown_fields)]
pub struct ExportWish {
    pub shape: Shape,
    /// Lines of a wide film: 720, 1080, 1440, 2160 or any other even number.
    pub lines: u32,
    pub codec: CodecName,
    pub quality: QualityName,
    /// Megabits per second instead of a named quality.
    pub megabits: Option<u32>,
    /// `None` keeps the rate of the film.
    pub frame_rate: Option<FrameRate>,
    /// Kilobits per second; 0 is a file without sound.
    pub audio_kbps: u32,
    /// Show the whole picture between black bars instead of cutting it.
    pub bars: bool,
}

/// What the wish comes to.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Type)]
pub struct ExportPlan {
    pub width: u32,
    pub height: u32,
    pub megabytes: u32,
    pub megabits: u32,
    /// The footage has fewer lines than the file: it gets bigger, not sharper.
    pub enlarged: bool,
    /// Where it would be saved.
    pub path: String,
}

const fn even(value: u32) -> u32 {
    value / 2 * 2
}

impl ExportWish {
    fn size(self) -> OutputResolution {
        let side = even(self.lines);
        let long = even(side * 16 / 9);
        let (width, height) = match self.shape {
            Shape::Wide => (long, side),
            Shape::Upright => (side, long),
            Shape::Square => (side, side),
            Shape::Portrait => (side, even(side * 5 / 4)),
            Shape::Cinema => (long, even(long * 9 / 21)),
        };
        OutputResolution { width, height }
    }

    fn output(self) -> Output {
        Output {
            codec: match self.codec {
                CodecName::H264 => Codec::H264,
                CodecName::H265 => Codec::H265,
                CodecName::Av1 => Codec::Av1,
                CodecName::ProRes => Codec::ProRes,
            },
            quality: match (self.megabits, self.quality) {
                (Some(megabits), _) => Quality::Custom(megabits),
                (None, QualityName::Small) => Quality::Small,
                (None, QualityName::Balanced) => Quality::Balanced,
                (None, QualityName::Best) => Quality::Best,
            },
            frame_rate: self.frame_rate.map(rational),
            audio_kbps: if self.audio_kbps == 0 {
                192
            } else {
                self.audio_kbps
            },
            fit: if self.bars { Fit::Bars } else { Fit::Fill },
        }
    }

    /// Settings the renderer takes, or why there are none.
    pub(crate) fn checked(self) -> Result<(Output, OutputResolution, bool), ApiError> {
        let (output, size) = (self.output(), self.size());
        if (240..=4320).contains(&self.lines) && output.check(size) {
            Ok((output, size, self.audio_kbps > 0))
        } else {
            Err(fail("invalid_export", "these settings make no video"))
        }
    }

    /// What makes this file different from others of the same film.
    fn label(self) -> String {
        let size = match self.lines {
            2160 => "4K".to_owned(),
            1440 => "2K".to_owned(),
            1080 => "Full HD".to_owned(),
            lines => format!("{lines}p"),
        };
        match self.shape {
            Shape::Wide => size,
            Shape::Upright => format!("{size} 9x16"),
            Shape::Square => format!("{size} 1x1"),
            Shape::Portrait => format!("{size} 4x5"),
            Shape::Cinema => format!("{size} 21x9"),
        }
    }
}

fn rational(rate: FrameRate) -> Rational32 {
    let (num, den) = rate.fps();
    Rational32::new(
        i32::try_from(num).unwrap_or(30),
        i32::try_from(den).unwrap_or(1),
    )
}

impl From<ExportOrder> for ExportWish {
    fn from(order: ExportOrder) -> Self {
        let lines = match order.size {
            ExportSize::P720 => 720,
            ExportSize::P1080 => 1080,
            ExportSize::P1440 => 1440,
            ExportSize::K4 => 2160,
        };
        Self {
            shape: match order.shape {
                ExportShape::Wide => Shape::Wide,
                ExportShape::Upright => Shape::Upright,
                ExportShape::Square => Shape::Square,
                ExportShape::Portrait => Shape::Portrait,
                ExportShape::Cinema => Shape::Cinema,
            },
            lines,
            codec: match order.codec {
                Some(ExportCodec::H264) => CodecName::H264,
                Some(ExportCodec::H265) => CodecName::H265,
                Some(ExportCodec::Av1) => CodecName::Av1,
                Some(ExportCodec::ProRes) => CodecName::ProRes,
                None if lines > 1440 => CodecName::H265,
                None => CodecName::H264,
            },
            quality: match order.quality {
                ExportQuality::Small => QualityName::Small,
                ExportQuality::Balanced => QualityName::Balanced,
                ExportQuality::Best => QualityName::Best,
            },
            megabits: None,
            frame_rate: None,
            audio_kbps: 320,
            bars: false,
        }
    }
}

/// A free name beside the film. Old exports are never replaced.
fn free_path(project: &OpenProject, wish: ExportWish) -> Result<PathBuf, ApiError> {
    free_name(project, &wish.label(), wish.output().codec.extension())
}

fn free_name(project: &OpenProject, label: &str, extension: &str) -> Result<PathBuf, ApiError> {
    let folder = project
        .path
        .as_ref()
        .and_then(|p| p.parent())
        .ok_or_else(|| fail("project_not_saved", "the film is not saved yet"))?
        .join("export");
    let name = folder_name(&name_of(&project.session, project.path.as_deref()));
    (1..1000)
        .map(|n| {
            let count = if n == 1 {
                String::new()
            } else {
                format!(" {n}")
            };
            folder.join(format!("{name} ({label}){count}.{extension}"))
        })
        .find(|path| !path.exists())
        .ok_or_else(|| fail("io", "no free file name"))
}

/// How big the file would be, without making it.
#[tauri::command]
#[specta::specta]
pub fn export_plan(state: State<'_, AppState>, wish: ExportWish) -> Result<ExportPlan, ApiError> {
    with_project(&state, |project| {
        let (output, size, _) = wish.checked()?;
        let view = project.session.timeline_view()?;
        let (rate, _) = project.session.sequence_settings();
        let frames: u64 = view
            .clips
            .iter()
            .filter_map(|c| rate.seq_to_frame_exact(c.duration))
            .filter_map(|f| u64::try_from(f).ok())
            .sum();
        let film_rate = rational(rate);
        let lines = |m: &aero_api::MediaDescriptor| m.resolution.height;
        let used = |m: &&aero_api::MediaDescriptor| view.clips.iter().any(|c| c.media_id == m.id);
        let most = project
            .session
            .media_list()
            .iter()
            .filter(used)
            .map(lines)
            .max();
        Ok(ExportPlan {
            width: size.width,
            height: size.height,
            megabytes: u32::try_from(output.bytes(size, film_rate, frames) / 1_000_000)
                .unwrap_or(u32::MAX)
                .max(1),
            megabits: output.video_kbps(size, film_rate).div_ceil(1000),
            enlarged: most.is_some_and(|lines| lines < size.height),
            path: free_path(project, wish)?.to_string_lossy().into_owned(),
        })
    })
}

/// Write the film to a new file. Without `path` it goes beside the film.
#[tauri::command]
#[specta::specta]
pub fn film_export(
    app: AppHandle,
    wish: ExportWish,
    path: Option<String>,
) -> Result<u32, ApiError> {
    wish.checked()?;
    taste::film_is_good(&app);
    let (path, replace) = match path {
        // The dialog of Windows has already asked about replacing.
        Some(path) => (PathBuf::from(path), true),
        None => (
            with_project(&app.state::<AppState>(), |p| free_path(p, wish))?,
            false,
        ),
    };
    jobs::start_export(&app, wish, path, replace)
}

/// Save one frame of the film as a picture beside the exports.
#[tauri::command]
#[specta::specta]
pub async fn film_save_picture(app: AppHandle, frame: u32) -> Result<String, ApiError> {
    aside(move || save_picture(&app, u64::from(frame))).await
}

fn save_picture(app: &AppHandle, frame: u64) -> Result<String, ApiError> {
    let state = app.state::<AppState>();
    let (session, path) = with_project(&state, |p| {
        let (num, den) = p.session.sequence_settings().0.fps();
        let seconds = i128::from(frame) * i128::from(den) / i128::from(num).max(1);
        let label = format!("{}.{:02}", seconds / 60, seconds % 60);
        Ok((p.session.clone(), free_name(p, &label, "jpg")?))
    })?;
    mcp::studio(app)?
        .film_picture(&session, frame, &path)
        .map_err(|e| fail("picture_failed", e.to_string()))?;
    Ok(path.to_string_lossy().into_owned())
}

/// The same for the AI, which is told only the name.
pub(crate) fn picture(app: &AppHandle, frame: u64) -> Result<String, ApiError> {
    let path = PathBuf::from(save_picture(app, frame)?);
    let name = path.file_name().unwrap_or_default();
    Ok(name.to_string_lossy().into_owned())
}

/// The same for the AI.
pub(crate) fn order(app: &AppHandle, order: ExportOrder) -> Result<u32, ApiError> {
    film_export(app.clone(), order.into(), None)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn wish(shape: Shape, lines: u32) -> ExportWish {
        ExportWish {
            shape,
            lines,
            codec: CodecName::H264,
            quality: QualityName::Balanced,
            megabits: None,
            frame_rate: None,
            audio_kbps: 320,
            bars: false,
        }
    }

    #[test]
    fn shapes_have_the_usual_sizes() {
        let size = |shape, lines| {
            let size = wish(shape, lines).checked().unwrap().1;
            (size.width, size.height)
        };
        assert_eq!(size(Shape::Wide, 2160), (3840, 2160));
        assert_eq!(size(Shape::Wide, 1080), (1920, 1080));
        assert_eq!(size(Shape::Wide, 1440), (2560, 1440));
        assert_eq!(size(Shape::Upright, 1080), (1080, 1920));
        assert_eq!(size(Shape::Square, 1080), (1080, 1080));
        assert_eq!(size(Shape::Portrait, 1080), (1080, 1350));
        assert_eq!(size(Shape::Cinema, 2160), (3840, 1644));
        // Any other number of lines still gives even sides.
        assert_eq!(size(Shape::Wide, 901), (1600, 900));
    }

    #[test]
    fn nonsense_is_refused() {
        assert!(wish(Shape::Wide, 0).checked().is_err());
        assert!(wish(Shape::Wide, u32::MAX / 100).checked().is_err());
        let mut loud = wish(Shape::Wide, 1080);
        loud.audio_kbps = 9000;
        assert!(loud.checked().is_err());
    }

    #[test]
    fn four_k_from_the_ai_is_h265() {
        let order = |size| {
            ExportWish::from(ExportOrder {
                size,
                shape: ExportShape::Wide,
                codec: None,
                quality: ExportQuality::Balanced,
            })
        };
        assert_eq!(order(ExportSize::K4).codec, CodecName::H265);
        assert_eq!(order(ExportSize::P1080).codec, CodecName::H264);
        assert_eq!(order(ExportSize::K4).label(), "4K");
    }
}
