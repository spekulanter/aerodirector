//! Contact sheets: many small labelled pictures in one JPEG, so an AI can look
//! at a whole flight or a whole film at once. Nothing but pixels and the short
//! labels given here ends up in the picture: no paths, no position data.
use aero_media::runner::quiet_command;
use std::{
    io::Write,
    path::PathBuf,
    process::Stdio,
    sync::atomic::{AtomicUsize, Ordering},
    thread,
};

use font8x8::UnicodeFonts;

use crate::{CANCELLED, Ffmpeg, FrameRate, stream_frames};

/// One picture on the sheet.
#[derive(Clone, Debug)]
pub struct Tile {
    pub video: PathBuf,
    pub frame: u64,
    pub rate: FrameRate,
    /// ASCII caption under the picture; what does not fit is cut off.
    pub label: String,
}

#[derive(Clone, Copy, Debug)]
pub struct Layout {
    pub columns: usize,
    /// Width of one picture; the height follows as 16:9.
    pub tile_width: usize,
    /// Lines at every tenth of a picture, with their percent, so that a place
    /// can be named.
    pub grid: bool,
}

/// A finished sheet.
pub struct Sheet {
    pub jpeg: Vec<u8>,
    pub width: usize,
    pub height: usize,
}

const TEXT_SCALE: usize = 2;
const CAPTION: usize = 8 * TEXT_SCALE + 6;
const GAP: usize = 4;
const BACKGROUND: [u8; 3] = [14, 16, 18];
const INK: [u8; 3] = [235, 238, 240];
/// Decoders running at once.
const WORKERS: usize = 6;

/// Start of `frame` as FFmpeg seconds, half a frame early so that rounding
/// never lands on the next frame.
fn seek_time(frame: u64, rate: FrameRate) -> String {
    let micros = (u128::from(frame) * 2).saturating_sub(1) * 1_000_000 * u128::from(rate.den)
        / (2 * u128::from(rate.num));
    format!("{}.{:06}", micros / 1_000_000, micros % 1_000_000)
}

/// Decode one frame scaled into a `width` x `height` box as RGB.
fn picture(tile: &Tile, width: usize, height: usize, ffmpeg: Ffmpeg) -> Result<Vec<u8>, String> {
    let filter = format!(
        "scale={width}:{height}:flags=area:force_original_aspect_ratio=decrease,\
         pad={width}:{height}:(ow-iw)/2:(oh-ih)/2,format=rgb24"
    );
    let mut pixels = Vec::new();
    stream_frames(
        quiet_command(ffmpeg.program)
            .args([
                "-v",
                "error",
                "-nostdin",
                "-ss",
                &seek_time(tile.frame, tile.rate),
            ])
            .args(["-protocol_whitelist", "file", "-i"])
            .arg(&tile.video)
            .args(["-map", "0:v:0", "-frames:v", "1", "-vf", &filter])
            .args(["-f", "rawvideo", "-pix_fmt", "rgb24", "-"]),
        ffmpeg,
        width * height * 3,
        |frame| pixels = frame.to_vec(),
    )?;
    if pixels.is_empty() {
        return Err(format!("frame {} could not be read", tile.frame));
    }
    Ok(pixels)
}

struct Canvas {
    pixels: Vec<u8>,
    width: usize,
    height: usize,
}

impl Canvas {
    fn new(width: usize, height: usize) -> Self {
        Self {
            pixels: BACKGROUND.repeat(width * height),
            width,
            height,
        }
    }

    fn paste(&mut self, picture: &[u8], width: usize, x: usize, y: usize) {
        for (row, line) in picture.chunks_exact(width * 3).enumerate() {
            let at = ((y + row) * self.width + x) * 3;
            self.pixels[at..at + line.len()].copy_from_slice(line);
        }
    }

    fn write(&mut self, text: &str, x: usize, y: usize, room: usize) {
        for (i, character) in text.chars().take(room / (8 * TEXT_SCALE)).enumerate() {
            let glyph = font8x8::BASIC_FONTS
                .get(character)
                .or_else(|| font8x8::BASIC_FONTS.get('?'))
                .unwrap_or_default();
            for (row, bits) in glyph.iter().enumerate() {
                for column in (0..8).filter(|c| bits & (1 << c) != 0) {
                    for dot in 0..TEXT_SCALE * TEXT_SCALE {
                        let px = x + (i * 8 + column) * TEXT_SCALE + dot % TEXT_SCALE;
                        let py = y + row * TEXT_SCALE + dot / TEXT_SCALE;
                        if px < self.width && py < self.height {
                            let at = (py * self.width + px) * 3;
                            self.pixels[at..at + 3].copy_from_slice(&INK);
                        }
                    }
                }
            }
        }
    }

    /// Lines at every tenth of the picture at `x`, `y`.
    fn grid(&mut self, x: usize, y: usize, width: usize, height: usize) {
        let mut line = |x: usize, y: usize, wide: usize, tall: usize, strong: bool| {
            for py in y..(y + tall).min(self.height) {
                for px in x..(x + wide).min(self.width) {
                    let at = (py * self.width + px) * 3;
                    for value in &mut self.pixels[at..at + 3] {
                        let light = if strong { 2 } else { 1 };
                        *value = u8::try_from((u16::from(*value) * (4 - light) + 255 * light) / 4)
                            .unwrap_or(255);
                    }
                }
            }
        };
        for tenth in 1..10 {
            line(x + width * tenth / 10, y, 1, height, tenth == 5);
            line(x, y + height * tenth / 10, width, 1, tenth == 5);
        }
        // Narrow pictures have room for every second number.
        let step = if width >= 500 { 1 } else { 2 };
        for tenth in (step..10).step_by(step) {
            let number = (tenth * 10).to_string();
            let half = 8 * TEXT_SCALE;
            self.boxed(&number, x + width * tenth / 10 - half, y);
            self.boxed(&number, x, y + height * tenth / 10 - 4 * TEXT_SCALE);
        }
    }

    /// Text on a dark ground.
    fn boxed(&mut self, text: &str, x: usize, y: usize) {
        let wide = text.len() * 8 * TEXT_SCALE;
        for py in y..(y + 8 * TEXT_SCALE).min(self.height) {
            for px in x..(x + wide).min(self.width) {
                let at = (py * self.width + px) * 3;
                self.pixels[at..at + 3].copy_from_slice(&BACKGROUND);
            }
        }
        self.write(text, x, y, wide);
    }

    fn jpeg(&self, ffmpeg: Ffmpeg) -> Result<Vec<u8>, String> {
        let mut child = quiet_command(ffmpeg.program)
            .args(["-v", "error", "-f", "rawvideo", "-pix_fmt", "rgb24"])
            .args(["-video_size", &format!("{}x{}", self.width, self.height)])
            .args(["-i", "-", "-frames:v", "1", "-pix_fmt", "yuvj420p"])
            .args(["-c:v", "mjpeg", "-q:v", "4", "-f", "mjpeg", "-"])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|e| format!("launch ffmpeg: {e}"))?;
        let mut stdin = child.stdin.take().ok_or("ffmpeg pipe is missing")?;
        thread::scope(|scope| {
            scope.spawn(move || {
                let _ = stdin.write_all(&self.pixels);
            });
            let output = child
                .wait_with_output()
                .map_err(|e| format!("wait for ffmpeg: {e}"))?;
            if !output.status.success() || output.stdout.is_empty() {
                return Err("the sheet could not be encoded".to_string());
            }
            Ok(output.stdout)
        })
    }
}

/// Every tile as RGB, scaled into a `width` x `height` box, in their order.
pub fn pictures(
    tiles: &[Tile],
    width: usize,
    height: usize,
    ffmpeg: Ffmpeg,
) -> Vec<Result<Vec<u8>, String>> {
    let next = AtomicUsize::new(0);
    let mut done: Vec<(usize, Result<Vec<u8>, String>)> = thread::scope(|scope| {
        let workers: Vec<_> = (0..WORKERS.min(tiles.len()))
            .map(|_| {
                scope.spawn(|| {
                    let mut done = Vec::new();
                    while let Some((i, tile)) = {
                        let i = next.fetch_add(1, Ordering::Relaxed);
                        tiles.get(i).map(|tile| (i, tile))
                    } {
                        done.push((i, picture(tile, width, height, ffmpeg)));
                    }
                    done
                })
            })
            .collect();
        workers
            .into_iter()
            .flat_map(|w| w.join().unwrap_or_default())
            .collect()
    });
    done.sort_by_key(|(i, _)| *i);
    done.into_iter().map(|(_, picture)| picture).collect()
}

/// Decode every tile and put them on one sheet, row by row. A picture that
/// cannot be read stays empty with its label.
pub fn contact_sheet(tiles: &[Tile], layout: Layout, ffmpeg: Ffmpeg) -> Result<Sheet, String> {
    if tiles.is_empty() {
        return Err("there is nothing to show".into());
    }
    let columns = layout.columns.clamp(1, tiles.len());
    let tile_width = layout.tile_width.clamp(64, 1920) & !1;
    let tile_height = (tile_width * 9 / 16) & !1;
    let rows = tiles.len().div_ceil(columns);
    let pictures = pictures(tiles, tile_width, tile_height, ffmpeg);
    if pictures
        .iter()
        .any(|p| p.as_ref().is_err_and(|e| e == CANCELLED))
    {
        return Err(CANCELLED.into());
    }
    if pictures.iter().all(Result::is_err) {
        return Err(pictures
            .into_iter()
            .find_map(Result::err)
            .unwrap_or_else(|| "no picture could be read".into()));
    }
    let mut canvas = Canvas::new(
        (columns * (tile_width + GAP) + GAP) & !1,
        (rows * (tile_height + CAPTION) + GAP + 1) & !1,
    );
    for (i, picture) in pictures.into_iter().enumerate() {
        let x = GAP + i % columns * (tile_width + GAP);
        let y = GAP + i / columns * (tile_height + CAPTION);
        if let Ok(pixels) = picture {
            canvas.paste(&pixels, tile_width, x, y);
            if layout.grid {
                canvas.grid(x, y, tile_width, tile_height);
            }
        }
        canvas.write(&tiles[i].label, x + 2, y + tile_height + 3, tile_width);
    }
    Ok(Sheet {
        jpeg: canvas.jpeg(ffmpeg)?,
        width: canvas.width,
        height: canvas.height,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn seeking_lands_just_before_the_wanted_frame() {
        let rate = FrameRate::new(30000, 1001).unwrap();
        assert_eq!(seek_time(0, rate), "0.000000");
        // Frame 30 starts at 1.001 s, frame 29 at 0.967633 s.
        assert_eq!(seek_time(30, rate), "0.984316");
    }

    #[test]
    fn labels_are_drawn_and_never_leave_the_canvas() {
        let mut canvas = Canvas::new(64, 24);
        canvas.write("S1-01 a very long label", 40, 10, 640);
        let lit = canvas.pixels.chunks(3).filter(|p| *p == INK).count();
        assert!(lit > 20, "{lit}");
    }

    #[test]
    fn the_grid_stays_inside_its_picture() {
        let mut canvas = Canvas::new(700, 400);
        canvas.paste(&[60; 640 * 360 * 3], 640, 20, 10);
        canvas.grid(20, 10, 640, 360);
        let at = |x: usize, y: usize| canvas.pixels[(y * 700 + x) * 3];
        assert_eq!(at(20 + 64, 10 + 100), 108);
        assert_eq!(at(20 + 320, 10 + 100), 157);
        assert_eq!(at(20 + 66, 10 + 100), 60);
        assert_eq!(at(10, 100), BACKGROUND[0]);
        assert_eq!(at(670, 100), BACKGROUND[0]);
    }
}
