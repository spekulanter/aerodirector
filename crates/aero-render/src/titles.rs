//! Titles as an ASS subtitle file for FFmpeg's `ass` filter.
//!
//! The title text is data in that file, never part of a filter graph. Fonts
//! are bundled (SIL Open Font License) and written beside the script.

use aero_api::TimelineTitle;
use aero_core::{
    style::{TitlePosition, TitleStyle},
    time::{FLICKS_PER_SECOND, SeqTime},
};
use std::fmt::Write;

/// Font files used by the title styles.
pub(crate) const FONT_FILES: [(&str, &[u8]); 4] = [
    (
        "Marcellus-Regular.ttf",
        include_bytes!("../fonts/Marcellus-Regular.ttf"),
    ),
    (
        "GildaDisplay-Regular.ttf",
        include_bytes!("../fonts/GildaDisplay-Regular.ttf"),
    ),
    (
        "BebasNeue-Regular.ttf",
        include_bytes!("../fonts/BebasNeue-Regular.ttf"),
    ),
    (
        "Barlow-Medium.ttf",
        include_bytes!("../fonts/Barlow-Medium.ttf"),
    ),
];

/// Short side of the title canvas; FFmpeg scales it to the picture.
const SIDE: i64 = 1080;

/// The canvas has the shape of the picture: 1920 x 1080 for a wide film,
/// 1080 x 1920 for an upright one.
#[derive(Clone, Copy)]
struct Canvas {
    width: i64,
    height: i64,
}

impl Canvas {
    fn of((width, height): (u32, u32)) -> Self {
        let (w, h) = (i64::from(width.max(1)), i64::from(height.max(1)));
        if w >= h {
            Self {
                width: SIDE * w / h,
                height: SIDE,
            }
        } else {
            Self {
                width: SIDE,
                height: SIDE * h / w,
            }
        }
    }
}

struct Face {
    font: &'static str,
    size: i64,
    /// Extra space between letters.
    spacing: i64,
    /// Average letter width in thousandths of the size, to fit long titles.
    letter: i64,
    capitals: bool,
    /// Fade in and out, in milliseconds.
    fade: (i64, i64),
}

const fn face(style: TitleStyle) -> Face {
    match style {
        TitleStyle::Cinematic => Face {
            font: "Marcellus",
            size: 96,
            spacing: 22,
            letter: 700,
            capitals: true,
            fade: (1100, 900),
        },
        TitleStyle::Elegant => Face {
            font: "Gilda Display",
            size: 112,
            spacing: 2,
            letter: 520,
            capitals: false,
            fade: (900, 800),
        },
        TitleStyle::Bold => Face {
            font: "Bebas Neue",
            size: 210,
            spacing: 6,
            letter: 400,
            capitals: true,
            fade: (120, 220),
        },
        TitleStyle::Caption => Face {
            font: "Barlow Medium",
            size: 46,
            spacing: 1,
            letter: 520,
            capitals: false,
            fade: (450, 400),
        },
    }
}

/// `h:mm:ss.cc`, rounded down to the centisecond ASS can store.
fn clock(at: SeqTime) -> String {
    let centis = i128::from(at.0.max(0)) * 100 / i128::from(FLICKS_PER_SECOND);
    format!(
        "{}:{:02}:{:02}.{:02}",
        centis / 360_000,
        centis / 6000 % 60,
        centis / 100 % 60,
        centis % 100
    )
}

/// Text that ASS shows as written: override blocks and escapes are defused and
/// line breaks (already refused by validation) become spaces.
fn literal(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for c in text.chars() {
        match c {
            // A word joiner keeps the backslash from starting an escape.
            '\\' => out.push_str("\\\u{2060}"),
            '{' => out.push_str("\\{"),
            '}' => out.push_str("\\}"),
            c if c.is_control() => out.push(' '),
            c => out.push(c),
        }
    }
    out
}

fn letters(text: &str) -> i64 {
    i64::try_from(text.chars().count()).unwrap_or(i64::MAX)
}

/// One line drawn three times: a wide soft halo that follows the letters and
/// keeps them readable over blossoms, clouds and white walls, a small shadow for
/// a clean edge, then the text itself.
fn line(out: &mut String, times: &str, tags: &str, size: i64, text: &str) {
    let halo = size * 30 / 100;
    let _ = writeln!(
        out,
        "Dialogue: 0,{times},T,,0,0,0,,{{{tags}\\1a&HFF&\\3c&H000000&\\3a&H78&\\bord{halo}\\blur{}}}{text}",
        halo.min(60)
    );
    let _ = writeln!(
        out,
        "Dialogue: 1,{times},T,,0,0,0,,{{{tags}\\c&H000000&\\1a&H48&\\blur9}}{text}"
    );
    let _ = writeln!(out, "Dialogue: 2,{times},T,,0,0,0,,{{{tags}}}{text}");
}

/// The subtitle file for these titles.
pub(crate) fn subtitles(titles: &[TimelineTitle], size: (u32, u32)) -> String {
    let canvas = Canvas::of(size);
    let mut out = format!(
        "[Script Info]\nScriptType: v4.00+\nPlayResX: {}\nPlayResY: {}\nWrapStyle: 2\nScaledBorderAndShadow: yes\nYCbCr Matrix: TV.709\n\n[V4+ Styles]\nFormat: Name,Fontname,Fontsize,PrimaryColour,SecondaryColour,OutlineColour,BackColour,Bold,Italic,Underline,StrikeOut,ScaleX,ScaleY,Spacing,Angle,BorderStyle,Outline,Shadow,Alignment,MarginL,MarginR,MarginV,Encoding\nStyle: T,Marcellus,96,&H00F6FAFC,&H00F6FAFC,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,0,0,5,0,0,0,1\n\n[Events]\nFormat: Layer,Start,End,Style,Name,MarginL,MarginR,MarginV,Effect,Text\n",
        canvas.width, canvas.height
    );
    for title in titles {
        let Some(end) = title.sequence_start.checked_add(title.duration) else {
            continue;
        };
        let times = format!("{},{}", clock(title.sequence_start), clock(end));
        let length =
            i64::try_from(i128::from(title.duration.0) * 1000 / i128::from(FLICKS_PER_SECOND))
                .unwrap_or(0);
        block(&mut out, title, canvas, &times, length);
    }
    out
}

fn block(out: &mut String, title: &TimelineTitle, canvas: Canvas, times: &str, length: i64) {
    let (width, height) = (canvas.width, canvas.height);
    let (side, low) = (width * 130 / 1920, height * 19 / 108);
    let face = face(title.design.style);
    let main = if face.capitals {
        title.text.trim().to_uppercase()
    } else {
        title.text.trim().to_owned()
    };
    let sub = title.design.subtitle.trim();
    // Long titles shrink so that they stay on one line inside the picture.
    let count = letters(&main).max(1);
    let wide = count.saturating_mul(face.size * face.letter / 1000 + face.spacing);
    let room = width * 82 / 100;
    let shrink = if wide > room {
        room * 1000 / wide
    } else {
        1000
    };
    let size = (face.size * shrink / 1000).max(24);
    let spacing = face.spacing * shrink / 1000;
    let sub_size = if title.design.style == TitleStyle::Caption {
        32
    } else {
        (size * 36 / 100).clamp(30, 46)
    };

    // The anchor of the main line, and the way the second line hangs from it.
    let (align, x, y) = match title.design.position {
        TitlePosition::Center => (5, width / 2, height / 2 - 10),
        TitlePosition::LowerCenter => (2, width / 2, height - low),
        TitlePosition::LowerLeft => (1, side, height - low),
        TitlePosition::UpperLeft => (7, side, height / 6),
    };
    let sub_y = match title.design.position {
        TitlePosition::Center => y + size * 62 / 100 + sub_size,
        TitlePosition::LowerCenter | TitlePosition::LowerLeft => y + sub_size + 14,
        TitlePosition::UpperLeft => y + size + 10,
    };
    let fade_in = face.fade.0.min(length / 3);
    let fade_out = face.fade.1.min(length / 3);
    let fade = format!("\\fad({fade_in},{fade_out})");
    let font = format!("\\an{align}\\fn{}\\fs{size}\\fsp{spacing}", face.font);
    let place = format!("\\pos({x},{y})");
    let tags = match title.design.style {
        // The letters drift slowly apart.
        TitleStyle::Cinematic => format!(
            "{font}{place}{fade}\\t(0,{length},\\fsp{})",
            spacing + (spacing / 3).max(2)
        ),
        TitleStyle::Elegant => {
            format!(
                "{font}\\move({x},{},{x},{y},0,{}){fade}",
                y + 16,
                fade_in * 2
            )
        }
        // Lands with a short push.
        TitleStyle::Bold => {
            format!("{font}{place}{fade}\\fscx112\\fscy112\\t(0,420,0.35,\\fscx100\\fscy100)")
        }
        TitleStyle::Caption => {
            format!(
                "{font}\\move({},{y},{x},{y},0,{}){fade}",
                x - 24,
                fade_in * 2
            )
        }
    };
    line(out, times, &tags, size, &literal(&main));
    if !sub.is_empty() {
        let late = (fade_in / 2).min(length / 6);
        let tags = format!(
            "\\an{align}\\fnBarlow Medium\\fs{sub_size}\\fsp{}\\pos({x},{sub_y})\\fade(255,24,255,{late},{},{},{length})",
            if title.design.style == TitleStyle::Caption {
                1
            } else {
                6
            },
            late + fade_in,
            length - fade_out,
        );
        line(out, times, &tags, sub_size, &literal(sub));
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use aero_core::{ids::ClipId, style::TitleDesign};

    fn title(text: &str, style: TitleStyle) -> TimelineTitle {
        TimelineTitle {
            clip_id: ClipId(1),
            text: text.into(),
            design: TitleDesign {
                subtitle: "leto 2026".into(),
                style,
                position: TitlePosition::Center,
            },
            sequence_start: SeqTime(FLICKS_PER_SECOND * 61 + FLICKS_PER_SECOND / 2),
            duration: SeqTime(FLICKS_PER_SECOND * 3),
            protected: false,
        }
    }

    #[test]
    fn titles_have_their_times_and_slovak_capitals() {
        let file = subtitles(
            &[title("Západ nad jazerom", TitleStyle::Cinematic)],
            (3840, 2160),
        );
        assert!(file.contains("0:01:01.50,0:01:04.50"), "{file}");
        assert!(file.contains("ZÁPAD NAD JAZEROM"));
        assert!(file.contains("leto 2026"));
        // A halo, a shadow and the letters for each line.
        assert_eq!(file.matches("Dialogue:").count(), 6);
    }

    #[test]
    fn title_text_cannot_give_orders() {
        let file = subtitles(
            &[title(r"{\fs900}Ahoj\Nsvet", TitleStyle::Caption)],
            (3840, 2160),
        );
        assert!(
            file.contains("\\{\\\u{2060}fs900\\}Ahoj\\\u{2060}Nsvet"),
            "{file}"
        );
    }

    #[test]
    fn long_titles_shrink() {
        let size = |text: &str| -> i64 {
            let file = subtitles(&[title(text, TitleStyle::Bold)], (3840, 2160));
            let after = file.split("\\fnBebas Neue\\fs").nth(1).unwrap();
            after.split('\\').next().unwrap().parse().unwrap()
        };
        assert_eq!(size("Tatry"), 210);
        assert!(size(&"Vysoké Tatry ".repeat(6)) < 80);
    }

    #[test]
    fn an_upright_picture_gets_an_upright_canvas() {
        let file = subtitles(&[title("Nad strechami", TitleStyle::Bold)], (1080, 1920));
        assert!(file.contains("PlayResX: 1080\nPlayResY: 1920"));
        assert!(file.contains("\\pos(540,"));
    }
}
