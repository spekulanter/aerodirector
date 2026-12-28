//! Keeps moving graphics on their place while the camera flies.
#![allow(
    clippy::float_arithmetic,
    reason = "places in the picture, never sequence or source time"
)]

use crate::{
    Studio,
    footage::{picture_rate, working_video},
};
use aero_analysis::follow::{Seen, Together, Wanted, follow};
use aero_api::MediaDescriptor;
use aero_core::graphic::{Graphic, GraphicPlace, Hold, Key, Spot, USUAL_ZOOM, WHOLE};
use serde::{Deserialize, Serialize};

/// Followed this much longer on both sides, so that a graphic can be stretched
/// a little without looking again.
const SPARE_SECONDS: u32 = 2;
/// Places may be this far from where they were seen, in ten-thousandths of the
/// picture: half a pixel of a large screen.
const FINE: f32 = 3.0;
/// The same for how much bigger things look, in thousandths.
const FINE_ZOOM: f32 = 5.0;
/// With less detail than this around the places the result is a guess.
const SURE: u8 = 35;

/// Where the places of a graphic are while its shot plays.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
pub struct Held {
    pub keys: Vec<Key>,
    /// Whether there was enough to hold on to.
    pub sure: bool,
}

impl Studio {
    /// Follow the places of a graphic through its part of the video. They are
    /// known in the frame of its middle key.
    pub fn hold(&self, media: &[MediaDescriptor], graphic: &Graphic) -> Result<Held, String> {
        let GraphicPlace::Shot {
            media_id,
            from,
            to,
            keys,
        } = &graphic.place
        else {
            return Err("it is not tied to a video".into());
        };
        let Some(known) = keys.get(keys.len() / 2) else {
            return Err("nobody said where it is".into());
        };
        let video = media
            .iter()
            .find(|m| m.id == *media_id)
            .ok_or("its video is not in the project")?;
        let rate = picture_rate(video).ok_or("the frame rate of its video is unknown")?;
        let spare = u64::from(SPARE_SECONDS * rate.num / rate.den.max(1));
        let end = video.frame_count.max(1);
        let mark = u64::from(known.frame).min(end - 1);
        let places: Vec<(f32, f32)> = known
            .spots
            .iter()
            .map(|s| (s.x as f32 / WHOLE as f32, s.y as f32 / WHOLE as f32))
            .collect();
        let found = follow(
            &working_video(video),
            (video.resolution.width, video.resolution.height),
            rate,
            &Wanted {
                from: u64::from(*from).saturating_sub(spare).min(mark),
                to: (u64::from(*to) + spare).clamp(mark + 1, end),
                mark,
                places: &places,
                together: match graphic.kind.hold() {
                    Hold::Each => Together::Apart,
                    Hold::First => Together::Beside,
                    Hold::Whole => Together::Scaled,
                },
            },
            self.ffmpeg(),
        )?;
        Ok(Held {
            keys: simple(&found.seen)
                .into_iter()
                .map(|seen| key(seen, known.zoom))
                .collect(),
            sure: found.sure >= SURE,
        })
    }
}

/// The frames without which a place would be drawn elsewhere.
fn simple(seen: &[Seen]) -> Vec<&Seen> {
    let mut kept = vec![false; seen.len()];
    let mut open = Vec::new();
    if let Some(last) = seen.len().checked_sub(1) {
        (kept[0], kept[last]) = (true, true);
        open.push((0, last));
    }
    while let Some((a, b)) = open.pop() {
        let long = seen[b].frame - seen[a].frame;
        let far = |i: usize| {
            let p = (seen[i].frame - seen[a].frame) as f32 / long as f32;
            let off = |a: f32, b: f32, now: f32| (a + (b - a) * p - now).abs();
            let ends = seen[a].places.iter().zip(&seen[b].places);
            let places = ends.zip(&seen[i].places).map(|((a, b), now)| {
                off(a.0, b.0, now.0).max(off(a.1, b.1, now.1)) * WHOLE as f32 / FINE
            });
            let zoom = off(seen[a].zoom, seen[b].zoom, seen[i].zoom) * 1000.0 / FINE_ZOOM;
            places.fold(zoom, f32::max)
        };
        let worst = (a + 1..b)
            .map(|i| (i, far(i)))
            .max_by(|x, y| x.1.total_cmp(&y.1));
        if let Some((i, _)) = worst.filter(|(_, off)| *off > 1.0) {
            kept[i] = true;
            open.extend([(a, i), (i, b)]);
        }
    }
    let kept = seen.iter().zip(kept).filter(|(_, keep)| *keep);
    kept.map(|(seen, _)| seen).collect()
}

/// `zoom` is how much bigger things already looked where they were marked.
fn key(seen: &Seen, zoom: u16) -> Key {
    // Something that left the picture long ago needs no exact place.
    let share = |v: f32| (v.clamp(-9.0, 9.0) * WHOLE as f32).round() as i32;
    Key {
        frame: u32::try_from(seen.frame).unwrap_or(u32::MAX),
        spots: seen
            .places
            .iter()
            .map(|p| Spot {
                x: share(p.0),
                y: share(p.1),
            })
            .collect(),
        zoom: (seen.zoom * f32::from(zoom.max(1)))
            .round()
            .clamp(20.0, 50.0 * f32::from(USUAL_ZOOM)) as u16,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn seen(frame: u64, x: f32, zoom: f32) -> Seen {
        Seen {
            frame,
            places: vec![(x, 0.5)],
            zoom,
        }
    }

    #[test]
    fn an_even_flight_needs_two_keys_and_a_turn_one_more() {
        let even: Vec<Seen> = (0..50)
            .map(|i| seen(100 + i, 0.2 + i as f32 * 0.01, 1.0))
            .collect();
        assert_eq!(simple(&even).len(), 2);
        let turn: Vec<Seen> = (0..51)
            .map(|i: i32| seen(i as u64, 0.2 + (i - 25).abs() as f32 * 0.01, 1.0))
            .collect();
        let frames: Vec<u64> = simple(&turn).iter().map(|s| s.frame).collect();
        assert_eq!(frames, [0, 25, 50]);
        assert!(simple(&[]).is_empty());
        assert_eq!(simple(&even[..1]).len(), 1);
    }

    #[test]
    fn keys_stay_inside_what_a_project_takes() {
        let made = key(&seen(7, -40.0, 90.0), 2000);
        assert_eq!((made.frame, made.zoom), (7, 50_000));
        assert_eq!(
            made.spots,
            [Spot {
                x: -90_000,
                y: 5000
            }]
        );
    }
}
