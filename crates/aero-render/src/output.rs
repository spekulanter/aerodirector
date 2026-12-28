//! What the exported file is like: shape, codec, quality and sound.

use crate::{Encoder, OutputResolution};
use aero_core::time::Rational32;

/// Largest side of an exported picture.
const MOST_PIXELS: u32 = 7680;
const LEAST_PIXELS: u32 = 240;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Codec {
    /// Plays everywhere, 8 bits per colour.
    H264,
    /// Half the size of H.264 at the same quality, 10 bits.
    H265,
    /// Smallest files; needs a newer player. 10 bits.
    Av1,
    /// Huge files for finishing in another editor. 10 bits, 4:2:2.
    ProRes,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Quality {
    Small,
    Balanced,
    Best,
    /// Megabits per second.
    Custom(u32),
}

/// How a picture of another shape is filled.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Fit {
    /// Cut off what does not fit, around the subject of the clip.
    Fill,
    /// Show everything between black bars.
    Bars,
}

/// Everything about an export that is not in the film.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Output {
    pub codec: Codec,
    pub quality: Quality,
    /// `None` keeps the rate of the film.
    pub frame_rate: Option<Rational32>,
    /// Kilobits per second; ProRes always gets uncompressed sound.
    pub audio_kbps: u32,
    pub fit: Fit,
}

impl Codec {
    pub const fn extension(self) -> &'static str {
        match self {
            Self::ProRes => "mov",
            _ => "mp4",
        }
    }

    pub(crate) const fn ten_bits(self) -> bool {
        !matches!(self, Self::H264)
    }

    /// FFmpeg's encoder on this kind of hardware, if there is one.
    pub(crate) const fn encoder(self, on: Encoder) -> Option<&'static str> {
        match (self, on) {
            (Self::H264, on) => Some(on.name()),
            (Self::H265, Encoder::Nvenc) => Some("hevc_nvenc"),
            (Self::H265, Encoder::Qsv) => Some("hevc_qsv"),
            (Self::H265, Encoder::Libx264) => Some("libx265"),
            (Self::Av1, Encoder::Nvenc) => Some("av1_nvenc"),
            (Self::Av1, Encoder::Qsv) => Some("av1_qsv"),
            (Self::Av1, Encoder::Libx264) => Some("libsvtav1"),
            (Self::ProRes, Encoder::Libx264) => Some("prores_ks"),
            _ => None,
        }
    }

    const fn pixels(self, on: Encoder) -> &'static str {
        match (self, on) {
            (Self::H264, _) => "yuv420p",
            (Self::ProRes, _) => "yuv422p10le",
            (_, Encoder::Libx264) => "yuv420p10le",
            _ => "p010le",
        }
    }

    /// Megabits per second for 4K at 30 pictures per second.
    const fn base(self, quality: Quality) -> u32 {
        match (self, quality) {
            (_, Quality::Custom(megabits)) => megabits,
            (Self::H264, Quality::Small) => 34,
            (Self::H264, Quality::Balanced) => 60,
            (Self::H264, Quality::Best) => 110,
            (Self::H265, Quality::Small) => 20,
            (Self::H265, Quality::Balanced) => 45,
            (Self::H265, Quality::Best) => 85,
            (Self::Av1, Quality::Small) => 16,
            (Self::Av1, Quality::Balanced) => 36,
            (Self::Av1, Quality::Best) => 70,
            (Self::ProRes, _) => 930,
        }
    }
}

impl Output {
    /// Whether FFmpeg can make this at all.
    pub fn check(self, size: OutputResolution) -> bool {
        let side = |v: u32| (LEAST_PIXELS..=MOST_PIXELS).contains(&v) && v.is_multiple_of(2);
        let rate = self
            .frame_rate
            .is_none_or(|r| r.num > 0 && r.den > 0 && r.num / r.den <= 120);
        let quality = match self.quality {
            Quality::Custom(megabits) => (1..=400).contains(&megabits),
            _ => true,
        };
        side(size.width)
            && side(size.height)
            && size.width.max(size.height) <= size.width.min(size.height) * 4
            && rate
            && quality
            && (64..=512).contains(&self.audio_kbps)
    }

    /// Kilobits per second of the picture. Small pictures need more per pixel,
    /// more pictures per second need less for each of them.
    #[allow(
        clippy::float_arithmetic,
        clippy::cast_possible_truncation,
        clippy::cast_sign_loss,
        reason = "a data rate, not time"
    )]
    pub fn video_kbps(self, size: OutputResolution, film_rate: Rational32) -> u32 {
        let base = f64::from(self.codec.base(self.quality)) * 1000.0;
        if matches!(self.quality, Quality::Custom(_)) && self.codec != Codec::ProRes {
            return base as u32;
        }
        let rate = self.frame_rate.unwrap_or(film_rate);
        let pixels = f64::from(size.width) * f64::from(size.height) / 8_294_400.0;
        let pace = f64::from(rate.num) / f64::from(rate.den.max(1)) / 30.0;
        // ProRes spends the same on every picture.
        let (by_size, by_pace) = if self.codec == Codec::ProRes {
            (pixels, pace)
        } else {
            (pixels.powf(0.75), pace.powf(0.6))
        };
        ((base * by_size * by_pace) as u32).max(500)
    }

    /// The file's size in bytes for a film of `frames` frames, more or less.
    pub fn bytes(self, size: OutputResolution, film_rate: Rational32, frames: u64) -> u64 {
        let audio = if self.codec == Codec::ProRes {
            2304
        } else {
            self.audio_kbps
        };
        let kbps = u64::from(self.video_kbps(size, film_rate)) + u64::from(audio);
        let (num, den) = (
            u64::try_from(film_rate.num.max(1)).unwrap_or(1),
            u64::try_from(film_rate.den.max(1)).unwrap_or(1),
        );
        kbps * 125 * frames * den / num
    }

    /// Pictures in the file for a film of `frames` frames.
    pub(crate) fn frames(self, film_rate: Rational32, frames: u64) -> u64 {
        let Some(rate) = self.frame_rate.filter(|r| *r != film_rate) else {
            return frames;
        };
        let top = i128::from(frames) * i128::from(rate.num) * i128::from(film_rate.den);
        let bottom = i128::from(rate.den) * i128::from(film_rate.num);
        u64::try_from(((2 * top + bottom) / (2 * bottom)).max(1)).unwrap_or(frames)
    }

    /// Arguments that choose and set up the encoder. `None` when this hardware
    /// has none for the codec.
    pub(crate) fn picture_args(
        self,
        on: Encoder,
        size: OutputResolution,
        film_rate: Rational32,
    ) -> Option<Vec<String>> {
        let mut args: Vec<String> = vec!["-c:v".into(), self.codec.encoder(on)?.into()];
        args.extend(["-pix_fmt".into(), self.codec.pixels(on).into()]);
        if self.codec == Codec::ProRes {
            args.extend([
                "-profile:v".into(),
                "3".into(),
                "-vendor".into(),
                "apl0".into(),
            ]);
            return Some(args);
        }
        let kbps = self.video_kbps(size, film_rate);
        args.extend(["-b:v".into(), format!("{kbps}k")]);
        args.extend(["-maxrate".into(), format!("{}k", kbps / 2 * 3)]);
        args.extend(["-bufsize".into(), format!("{}k", kbps * 2)]);
        let more: &[&str] = match (self.codec, on) {
            (_, Encoder::Nvenc) => &["-preset", "p5", "-tune", "hq", "-rc", "vbr"],
            (_, Encoder::Qsv) => &["-preset", "slow"],
            (_, Encoder::MediaFoundation) => &[],
            (Codec::Av1, _) => &["-preset", "7"],
            // SVT-AV1 aside, the processor's encoders share these names.
            _ => &["-preset", "medium"],
        };
        args.extend(more.iter().map(|a| (*a).to_owned()));
        match self.codec {
            Codec::H264 if on != Encoder::MediaFoundation => {
                args.extend(["-profile:v".into(), "high".into()]);
            }
            // Players of Apple only know this name.
            Codec::H265 => args.extend(["-tag:v".into(), "hvc1".into()]),
            _ => {}
        }
        Some(args)
    }

    pub(crate) fn sound_args(self) -> Vec<String> {
        if self.codec == Codec::ProRes {
            vec!["-c:a".into(), "pcm_s24le".into()]
        } else {
            vec![
                "-c:a".into(),
                "aac".into(),
                "-b:a".into(),
                format!("{}k", self.audio_kbps),
            ]
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const K4: OutputResolution = OutputResolution {
        width: 3840,
        height: 2160,
    };
    const HD: OutputResolution = OutputResolution {
        width: 1920,
        height: 1080,
    };
    const FILM: Rational32 = Rational32::new(30_000, 1001);

    fn output(codec: Codec) -> Output {
        Output {
            codec,
            quality: Quality::Balanced,
            frame_rate: None,
            audio_kbps: 320,
            fit: Fit::Fill,
        }
    }

    #[test]
    fn newer_codecs_and_smaller_pictures_need_less() {
        let rate = |codec, size| output(codec).video_kbps(size, FILM);
        assert!((59_000..61_000).contains(&rate(Codec::H264, K4)));
        assert!(rate(Codec::H265, K4) < rate(Codec::H264, K4));
        assert!(rate(Codec::Av1, K4) < rate(Codec::H265, K4));
        assert!((18_000..24_000).contains(&rate(Codec::H264, HD)));
        let own = Output {
            quality: Quality::Custom(12),
            ..output(Codec::H264)
        };
        assert_eq!(own.video_kbps(K4, FILM), 12_000);
        // A minute of Full HD.
        let megabytes = output(Codec::H264).bytes(HD, FILM, 1798) / 1_000_000;
        assert!((140..180).contains(&megabytes), "{megabytes}");
    }

    #[test]
    fn another_rate_keeps_the_length() {
        let at = |num, den| {
            Output {
                frame_rate: Some(Rational32::new(num, den)),
                ..output(Codec::H264)
            }
            .frames(FILM, 900)
        };
        assert_eq!(at(30_000, 1001), 900);
        assert_eq!(at(60_000, 1001), 1800);
        // 900 frames last 30.03 seconds.
        assert_eq!(at(25, 1), 751);
    }

    #[test]
    fn impossible_files_are_refused() {
        let fine = output(Codec::H265);
        assert!(fine.check(K4));
        let odd = |width, height| fine.check(OutputResolution { width, height });
        assert!(odd(1080, 1920) && odd(1080, 1080));
        assert!(!odd(1921, 1080) && !odd(100, 100) && !odd(7680, 720) && !odd(9000, 4000));
        for quality in [Quality::Custom(0), Quality::Custom(5000)] {
            assert!(!Output { quality, ..fine }.check(K4));
        }
        let frame_rate = Some(Rational32::new(0, 1));
        assert!(!Output { frame_rate, ..fine }.check(K4));
    }

    #[test]
    fn hardware_without_the_codec_is_skipped() {
        let args = |codec, on| output(codec).picture_args(on, HD, FILM);
        assert!(args(Codec::ProRes, Encoder::Nvenc).is_none());
        assert!(args(Codec::Av1, Encoder::MediaFoundation).is_none());
        let h265 = args(Codec::H265, Encoder::Nvenc).unwrap();
        assert!(h265.contains(&"hevc_nvenc".into()) && h265.contains(&"hvc1".into()));
        assert!(h265.contains(&"p010le".into()));
        for codec in [Codec::H264, Codec::H265, Codec::Av1, Codec::ProRes] {
            assert!(args(codec, Encoder::Libx264).is_some());
        }
    }
}
