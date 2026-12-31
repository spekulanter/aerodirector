//! Titles as an ASS subtitle file for FFmpeg's `ass` filter.
//!
//! The title text is data in that file, never part of a filter graph. Fonts
//! are bundled (SIL Open Font License) and written beside the script.

use crate::graphics;
use aero_api::TimelineTitle;
use aero_core::{
    graphic::WHOLE,
    style::{
        THEME_FONTS, TitleAnimation, TitleColor, TitleDecor, TitleDesign, TitlePosition, TitleStyle,
    },
    time::{FLICKS_PER_SECOND, Rational32, SeqTime},
};
use aero_music::Stroke;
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

struct Face<'a> {
    font: &'a str,
    size: i64,
    /// Extra space between letters.
    spacing: i64,
    /// Average letter width in thousandths of the size, to fit long titles.
    letter: i64,
    capitals: bool,
    /// Fade in and out, in milliseconds.
    fade: (i64, i64),
}

const fn face(style: TitleStyle) -> Face<'static> {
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

/// The face of a title, with the font and the size the person chose. A font of
/// their own is written as it is typed: capitals and wide spaces belong to the
/// fonts of the styles.
fn chosen_face(design: &TitleDesign) -> Face<'_> {
    let usual = face(design.style);
    let percent = i64::from(design.size.0);
    if design.font.is_empty() {
        return Face {
            size: usual.size * percent / 100,
            spacing: usual.spacing * percent / 100,
            ..usual
        };
    }
    let (scale, letter) = THEME_FONTS
        .iter()
        .find(|f| f.family == design.font)
        .map_or((100, OWN_LETTER), |f| {
            (i64::from(f.scale), i64::from(f.letter))
        });
    Face {
        font: &design.font,
        size: usual.size * percent * scale / 10_000,
        spacing: 2,
        letter,
        capitals: false,
        fade: usual.fade,
    }
}

/// Width of a letter of a font nobody measured: rather too wide than out of
/// the picture.
const OWN_LETTER: i64 = 560;

/// The colour of the letters, when it is not the usual one.
fn paint(color: TitleColor) -> String {
    if color == TitleColor::White {
        return String::new();
    }
    let [r, g, b] = color.rgb();
    format!("\\c&H{b:02X}{g:02X}{r:02X}&")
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
pub(crate) fn literal(text: &str) -> String {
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

/// A wide soft halo that follows the letters and keeps them readable over
/// blossoms, clouds and white walls.
fn halo(out: &mut String, times: &str, tags: &str, size: i64, text: &str) {
    let wide = size * 30 / 100;
    let _ = writeln!(
        out,
        "Dialogue: 0,{times},T,,0,0,0,,{{{tags}\\1a&HFF&\\3c&H000000&\\3a&H78&\\bord{wide}\\blur{}}}{text}",
        wide.min(60)
    );
}

/// One line drawn three times: the halo, a small shadow for a clean edge, then
/// the text itself.
fn line(out: &mut String, times: &str, tags: &str, size: i64, text: &str, paint: &str) {
    halo(out, times, tags, size, text);
    let _ = writeln!(
        out,
        "Dialogue: 1,{times},T,,0,0,0,,{{{tags}\\c&H000000&\\1a{SHADOW}\\blur{SOFT}}}{text}"
    );
    let _ = writeln!(out, "Dialogue: 2,{times},T,,0,0,0,,{{{tags}{paint}}}{text}");
}

/// How transparent the small shadow is, and how soft.
const SHADOW: &str = "&H48&";
const SOFT: i64 = 9;

/// Characters with the marks that belong to them, or words with the space
/// after them.
fn units(text: &str, words: bool) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    let mut after_space = false;
    for c in text.chars() {
        let mark = matches!(c, '\u{300}'..='\u{36f}' | '\u{200d}' | '\u{fe0f}');
        let joins = if words {
            !after_space || c.is_whitespace()
        } else {
            mark
        };
        after_space = c.is_whitespace();
        match out.last_mut() {
            Some(last) if joins => last.push(c),
            _ => out.push(c.into()),
        }
    }
    out
}

/// When the parts of a title arrive, in milliseconds: one every `step`, each
/// taking `grow`. The preview counts the same way.
struct Pace {
    step: i64,
    grow: i64,
    typed: bool,
}

/// How much sooner than its turn a key goes down, in percent of a turn: nobody
/// types like a machine.
const HASTE: [i64; 13] = [0, 18, 5, 30, 10, 24, 0, 35, 12, 28, 6, 20, 32];
/// How long the cursor behind the last letter is seen, and then not.
const BLINK: i64 = 530;
/// Keys closer to each other than this are heard as one.
const NEAREST_KEYS: i64 = 45;

impl Pace {
    fn of(animation: TitleAnimation, parts: i64, length: i64) -> Self {
        // The title has to be read as well.
        let most = length * 2 / 5;
        let (step, grow) = match animation {
            TitleAnimation::Typing => (75, 1),
            TitleAnimation::Letters => (45, 400),
            TitleAnimation::Words => (260, 450),
            TitleAnimation::Slam => (0, 600),
            TitleAnimation::Own | TitleAnimation::Rise => (0, 800),
            TitleAnimation::Focus | TitleAnimation::Wipe => (0, 900),
        };
        let grow = most.min(grow).max(1);
        Self {
            step: ((most - grow) / (parts - 1).max(1)).clamp(0, step),
            grow,
            typed: animation == TitleAnimation::Typing,
        }
    }

    /// When the part with this number begins to arrive.
    fn at(&self, part: usize) -> i64 {
        let turn = self.step * i64::try_from(part).unwrap_or(0);
        if self.typed {
            turn - self.step * HASTE[part % HASTE.len()] / 100
        } else {
            turn
        }
    }

    const fn whole(&self, parts: i64) -> i64 {
        self.step * (parts - 1) + self.grow
    }
}

/// The text with every part appearing in its turn, ending as transparent as
/// `alpha`.
fn staged(parts: &[String], pace: &Pace, alpha: &str) -> String {
    let mut out = String::new();
    for (i, part) in parts.iter().enumerate() {
        let at = pace.at(i);
        let end = at + pace.grow;
        let _ = write!(
            out,
            "{{\\1a&HFF&\\t({at},{end},\\1a{alpha})}}{}",
            literal(part)
        );
    }
    out
}

/// The cursor of a typed title: it stands behind the letter that came last and
/// blinks once all are there. The letters are in the line too, but not seen, so
/// that every cursor has its place; it takes no room itself.
fn cursor(parts: &[String], pace: &Pace, line: &Placed<'_>, length: i64, alpha: &str) -> String {
    let size = line.size;
    let wide = (size * 5 / 100).max(3);
    // Nearly as high as a capital letter and a little under the line.
    let (high, under) = (size * 66 / 100, size * 7 / 100);
    // Letters close to each other keep it at a distance.
    let left = wide + (size * 6 / 100 - line.spacing).max(0);
    let right = left + wide;
    let mut out = String::new();
    for (i, part) in parts.iter().enumerate() {
        let from = pace.at(i);
        let mut shown = String::new();
        let mut turn = |at: i64, alpha: &str| {
            let _ = write!(shown, "\\t({at},{},\\1a{alpha})", at + 1);
        };
        turn(from, alpha);
        if i + 1 < parts.len() {
            turn(pace.at(i + 1), "&HFF&");
        } else {
            for (n, at) in (from + BLINK..length).step_by(BLINK as usize).enumerate() {
                turn(at, if n % 2 == 0 { "&HFF&" } else { alpha });
            }
        }
        // The letter gives up the room that the cursor needs: a drawing is as
        // wide as it is, whatever the space between letters.
        let _ = write!(
            out,
            "{{\\1a&HFF&\\fsp{}}}{}{{\\pbo{under}{shown}\\p1}}m {left} 0 l {right} 0 {right} {high} {left} {high}{{\\p0}}",
            line.spacing - wide,
            literal(part),
        );
    }
    out
}

/// The keys that are heard while the letters of a title arrive, counted from
/// its start.
pub(crate) fn strokes(title: &TimelineTitle) -> Vec<Stroke> {
    if !title.design.is_heard() {
        return Vec::new();
    }
    let parts = units(&main_text(title, &chosen_face(&title.design)), false);
    let count = i64::try_from(parts.len()).unwrap_or(1).max(1);
    let pace = Pace::of(TitleAnimation::Typing, count, long(title));
    let mut last = -NEAREST_KEYS;
    let mut out = Vec::new();
    for (i, part) in parts.iter().enumerate() {
        let at = pace.at(i);
        if at >= last + NEAREST_KEYS {
            last = at;
            out.push(Stroke {
                at_ms: u32::try_from(at).unwrap_or(0),
                space: part.trim().is_empty(),
            });
        }
    }
    out
}

/// The main line as it is written.
fn main_text(title: &TimelineTitle, face: &Face<'_>) -> String {
    let text = title.text.trim();
    if face.capitals {
        text.to_uppercase()
    } else {
        text.to_owned()
    }
}

/// How long a title is seen, in milliseconds.
fn long(title: &TimelineTitle) -> i64 {
    let ms = i128::from(title.duration.0) * 1000 / i128::from(FLICKS_PER_SECOND);
    i64::try_from(ms).unwrap_or(0)
}

/// Copies that make a soft edge, and how wide it is. `COPIES` layers as
/// transparent as given for them add up to one whole layer.
const COPIES: i64 = 3;
const EDGE: i64 = 60;

/// Steps in which a rising title slows down.
const RISE_STEPS: i64 = 8;

/// A line of text and where it stands.
struct Placed<'a> {
    text: &'a str,
    /// Font, size and spacing.
    font: String,
    align: i64,
    x: i64,
    y: i64,
    size: i64,
    /// Extra space between letters.
    spacing: i64,
    /// A little more than the text is wide.
    wide: i64,
    canvas: Canvas,
}

/// The text with an animation of its own choice. Returns when it has arrived.
fn animated(
    out: &mut String,
    title: &TimelineTitle,
    line: &Placed<'_>,
    length: i64,
    fade_out: i64,
) -> i64 {
    let animation = title.design.animation;
    let Placed {
        font, x, y, size, ..
    } = line;
    let (x, y, size) = (*x, *y, *size);
    let parts = units(line.text, animation == TitleAnimation::Words);
    let count = i64::try_from(parts.len()).unwrap_or(1).max(1);
    let staged_parts = matches!(
        animation,
        TitleAnimation::Typing | TitleAnimation::Letters | TitleAnimation::Words
    );
    let pace = Pace::of(animation, if staged_parts { count } else { 1 }, length);
    let ready = pace.whole(if staged_parts { count } else { 1 });
    let plain = literal(line.text);
    let all = span(title, 0, length);
    let still = format!("{font}\\pos({x},{y})");
    let left = if matches!(line.align, 1 | 7) {
        x
    } else {
        x - line.wide / 2
    } - 30;
    // Uncovers from left to right. A clip has a hard edge, so several copies
    // follow each other and add up to a soft one.
    let uncover = |copy: i64| {
        let height = line.canvas.height;
        let (first, behind) = (left - 200, copy * EDGE / COPIES);
        format!(
            "\\clip({first},0,{},{height})\\t(0,{ready},0.7,\\clip({first},0,{},{height}))",
            left - behind,
            left + line.wide + 60 + EDGE - behind,
        )
    };
    let (coming, there) = (span(title, 0, ready), span(title, ready, length));
    let leaving = format!("{still}\\fad(0,{fade_out})");
    // The halo must not show the words before the letters do.
    let from = if staged_parts || animation == TitleAnimation::Wipe {
        ready * 3 / 4
    } else {
        ready * 2 / 5
    };
    let tags = format!(
        "{still}\\fade(255,0,255,{from},{},{},{length})",
        from + ready / 2,
        length - fade_out,
    );
    halo(out, &all, &tags, size, &plain);
    let paint = paint(title.design.color);
    // The small shadow and the letters move alike.
    for (layer, colour, alpha, copied, soft) in [
        (1, "\\c&H000000&", SHADOW, "&HA7&", SOFT),
        (2, paint.as_str(), "&H00&", "&H45&", 0),
    ] {
        let colour = format!("{colour}\\1a{alpha}\\blur{soft}");
        let mut event = |times: &str, tags: &str, text: &str| {
            let _ = writeln!(out, "Dialogue: {layer},{times},T,,0,0,0,,{{{tags}}}{text}");
        };
        match animation {
            TitleAnimation::Typing | TitleAnimation::Letters | TitleAnimation::Words => {
                let tags = format!("{still}{colour}\\fad(0,{fade_out})");
                event(&all, &tags, &staged(&parts, &pace, alpha));
                if animation == TitleAnimation::Typing {
                    event(&all, &tags, &cursor(&parts, &pace, line, length, alpha));
                }
            }
            TitleAnimation::Focus => event(
                &all,
                &format!(
                    "{still}{colour}\\fad({},{fade_out})\\blur{}\\t(0,{ready},0.6,\\blur{soft})",
                    ready * 2 / 3,
                    soft + (size / 4).min(60),
                ),
                &plain,
            ),
            TitleAnimation::Slam => event(
                &all,
                &format!(
                    "{still}{colour}\\fad({},{fade_out})\\fscx160\\fscy160\\t(0,{ready},0.3,\\fscx100\\fscy100)",
                    ready / 3,
                ),
                &plain,
            ),
            TitleAnimation::Wipe => {
                for copy in 0..COPIES {
                    event(
                        &coming,
                        &format!("{still}{colour}\\1a{copied}{}", uncover(copy)),
                        &plain,
                    );
                }
                event(&there, &format!("{leaving}{colour}"), &plain);
            }
            TitleAnimation::Rise | TitleAnimation::Own => {
                let bottom = match line.align {
                    5 => y + size / 2,
                    7 => y + size,
                    _ => y,
                };
                let edge = bottom + size / 20;
                let window = format!(
                    "\\clip(0,{},{},{edge})",
                    bottom - size * 6 / 5,
                    line.canvas.width
                );
                // Movement in a subtitle file is even; short pieces slow it.
                let below = |step: i64| {
                    let left = RISE_STEPS - step;
                    y + size * 21 / 20 * left * left * left / (RISE_STEPS * RISE_STEPS * RISE_STEPS)
                };
                for step in 0..RISE_STEPS {
                    let (from, to) = (ready * step / RISE_STEPS, ready * (step + 1) / RISE_STEPS);
                    event(
                        &span(title, from, to),
                        &format!(
                            "{font}{colour}{window}\\move({x},{},{x},{},0,{})",
                            below(step),
                            below(step + 1),
                            to - from,
                        ),
                        &plain,
                    );
                }
                event(&there, &format!("{leaving}{colour}"), &plain);
            }
        }
    }
    ready
}

/// Start and end of a part of the title, `from` and `to` in milliseconds.
fn span(title: &TimelineTitle, from: i64, to: i64) -> String {
    let at = |ms: i64| {
        let start = i128::from(title.sequence_start.0);
        let ticks = start + i128::from(ms) * i128::from(FLICKS_PER_SECOND) / 1000;
        clock(SeqTime(i64::try_from(ticks).unwrap_or(i64::MAX)))
    };
    format!("{},{}", at(from), at(to))
}

/// The subtitle file for these titles.
pub(crate) fn subtitles(
    titles: &[TimelineTitle],
    size: (u32, u32),
    bar: u32,
    rate: Rational32,
) -> String {
    let canvas = Canvas::of(size);
    let mut out = format!(
        "[Script Info]\nScriptType: v4.00+\nPlayResX: {}\nPlayResY: {}\nWrapStyle: 2\nScaledBorderAndShadow: yes\nYCbCr Matrix: TV.709\n\n[V4+ Styles]\nFormat: Name,Fontname,Fontsize,PrimaryColour,SecondaryColour,OutlineColour,BackColour,Bold,Italic,Underline,StrikeOut,ScaleX,ScaleY,Spacing,Angle,BorderStyle,Outline,Shadow,Alignment,MarginL,MarginR,MarginV,Encoding\nStyle: T,Marcellus,96,&H00F6FAFC,&H00F6FAFC,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,0,0,5,0,0,0,1\n{}\n[Events]\nFormat: Layer,Start,End,Style,Name,MarginL,MarginR,MarginV,Effect,Text\n",
        canvas.width,
        canvas.height,
        graphics::STYLE
    );
    for (index, title) in titles.iter().enumerate() {
        if title.design.decor != TitleDecor::None {
            graphics::title(&mut out, index, title, size, bar, rate);
            continue;
        }
        let Some(end) = title.sequence_start.checked_add(title.duration) else {
            continue;
        };
        let times = format!("{},{}", clock(title.sequence_start), clock(end));
        block(&mut out, title, canvas, &times, long(title));
    }
    out
}

fn block(out: &mut String, title: &TimelineTitle, canvas: Canvas, times: &str, length: i64) {
    let (width, height) = (canvas.width, canvas.height);
    let (side, low) = (width * 130 / 1920, height * 19 / 108);
    let face = chosen_face(&title.design);
    let main = main_text(title, &face);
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
    let size = (face.size * shrink / 1000).max(16);
    let spacing = face.spacing * shrink / 1000;
    let percent = i64::from(title.design.size.0);
    let caption = title.design.style == TitleStyle::Caption;
    let sub_size = percent
        * if caption {
            32
        } else {
            (size * 36 / percent).clamp(30, 46)
        }
        / 100;
    // The second line stays inside the picture too.
    let sub_space = if caption { 1 } else { 6 };
    let sub_wide = letters(sub).saturating_mul(sub_size * 52 / 100 + sub_space);
    let sub_size = if sub_wide > room {
        (sub_size * room / sub_wide).max(16)
    } else {
        sub_size
    };

    // The anchor of the main line, and the way the second line hangs from it.
    let (align, x, y) = match title.design.position {
        TitlePosition::Center => (5, width / 2, height / 2 - 10),
        TitlePosition::LowerCenter => (2, width / 2, height - low),
        TitlePosition::LowerLeft => (1, side, height - low),
        TitlePosition::UpperLeft => (7, side, height / 6),
    };
    // Somebody took it elsewhere, by the same point.
    let (x, y) = title.design.spot.map_or((x, y), |s| {
        let whole = i64::from(WHOLE);
        (
            i64::from(s.x) * width / whole,
            i64::from(s.y) * height / whole,
        )
    });
    let sub_y = match title.design.position {
        TitlePosition::Center => y + size * 62 / 100 + sub_size,
        TitlePosition::LowerCenter | TitlePosition::LowerLeft => y + sub_size + 14,
        TitlePosition::UpperLeft => y + size + 10,
    };
    let fade_in = face.fade.0.min(length / 3);
    let fade_out = face.fade.1.min(length / 3);
    let fade = format!("\\fad({fade_in},{fade_out})");
    let font = format!("\\an{align}\\fn{}\\fs{size}\\fsp{spacing}", face.font);
    let ready = if title.design.animation == TitleAnimation::Own {
        let tags = own(
            title.design.style,
            &font,
            (x, y),
            spacing,
            fade_in,
            &fade,
            length,
        );
        let paint = paint(title.design.color);
        line(out, times, &tags, size, &literal(&main), &paint);
        0
    } else {
        let placed = Placed {
            text: &main,
            font,
            align,
            x,
            y,
            size,
            spacing,
            wide: wide.min(room),
            canvas,
        };
        animated(out, title, &placed, length, fade_out)
    };
    if !sub.is_empty() {
        // The second line comes when the first one can be read.
        let late = if ready == 0 {
            (fade_in / 2).min(length / 6)
        } else {
            ready * 3 / 4
        };
        let tags = format!(
            "\\an{align}\\fnBarlow Medium\\fs{sub_size}\\fsp{sub_space}\\pos({x},{sub_y})\\fade(255,24,255,{late},{},{},{length})",
            late + fade_in,
            length - fade_out,
        );
        line(out, times, &tags, sub_size, &literal(sub), "");
    }
}

/// The movement that belongs to a style.
fn own(
    style: TitleStyle,
    font: &str,
    (x, y): (i64, i64),
    spacing: i64,
    fade_in: i64,
    fade: &str,
    length: i64,
) -> String {
    let place = format!("\\pos({x},{y})");
    match style {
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
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const RATE: Rational32 = Rational32::new(30, 1);
    use aero_core::{ids::ClipId, style::TitleSize};

    fn title(text: &str, style: TitleStyle) -> TimelineTitle {
        TimelineTitle {
            clip_id: ClipId(1),
            text: text.into(),
            design: TitleDesign {
                subtitle: "leto 2026".into(),
                style,
                ..TitleDesign::default()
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
            0,
            RATE,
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
            0,
            RATE,
        );
        assert!(
            file.contains("\\{\\\u{2060}fs900\\}Ahoj\\\u{2060}Nsvet"),
            "{file}"
        );
    }

    #[test]
    fn long_titles_shrink() {
        let size = |text: &str| -> i64 {
            let file = subtitles(&[title(text, TitleStyle::Bold)], (3840, 2160), 0, RATE);
            let after = file.split("\\fnBebas Neue\\fs").nth(1).unwrap();
            after.split('\\').next().unwrap().parse().unwrap()
        };
        assert_eq!(size("Tatry"), 210);
        assert!(size(&"Vysoké Tatry ".repeat(6)) < 80);
    }

    #[test]
    fn font_size_and_colour_are_the_persons_choice() {
        let mut big = title("Leto", TitleStyle::Bold);
        big.design.size = TitleSize(50);
        let file = subtitles(&[big.clone()], (1920, 1080), 0, RATE);
        assert!(file.contains("\\fnBebas Neue\\fs105\\fsp3"), "{file}");
        assert!(!file.contains("\\c&H6B"), "{file}");
        big.design.font = "Segoe Script".into();
        big.design.size = TitleSize(100);
        big.design.color = TitleColor::Gold;
        for animation in TitleAnimation::ALL {
            big.design.animation = animation;
            let file = subtitles(&[big.clone()], (1920, 1080), 0, RATE);
            assert!(file.contains("\\fnSegoe Script\\fs262\\fsp2"), "{file}");
            // As typed, not in capitals; the letters are gold, the shadow is not.
            assert!(!file.contains("LETO"), "{file}");
            for line in file.lines().filter(|l| l.contains("Segoe Script")) {
                let gold = line.contains("\\c&H6BC9F2&");
                assert_eq!(gold, line.starts_with("Dialogue: 2"), "{line}");
            }
        }
        // Even the largest name stays in the picture.
        big.design.size = TitleSize(250);
        big.text = "Prázdniny pri mori s celou rodinou".into();
        big.design.subtitle = "a ešte dlhší druhý riadok pod ním".into();
        let file = subtitles(&[big], (1920, 1080), 0, RATE);
        let size: i64 = file
            .split("\\fs")
            .nth(1)
            .and_then(|s| s.split('\\').next()?.parse().ok())
            .unwrap();
        assert!(size * 480 / 1000 * 34 <= 1575, "{size}");
    }

    #[test]
    fn an_upright_picture_gets_an_upright_canvas() {
        let file = subtitles(
            &[title("Nad strechami", TitleStyle::Bold)],
            (1080, 1920),
            0,
            RATE,
        );
        assert!(file.contains("PlayResX: 1080\nPlayResY: 1920"));
        assert!(file.contains("\\pos(540,"));
    }

    #[test]
    fn letters_and_words_come_one_after_the_other() {
        let mut typed = title("Dom č. 5", TitleStyle::Caption);
        typed.design.animation = TitleAnimation::Typing;
        let file = subtitles(&[typed.clone()], (1920, 1080), 0, RATE);
        // Shadow and letters, eight characters each, nobody types them evenly.
        assert_eq!(file.matches("{\\1a&HFF&\\t(").count(), 16, "{file}");
        assert!(file.contains("{\\1a&HFF&\\t(62,63,\\1a&H00&)}o"), "{file}");
        assert!(
            file.contains("{\\1a&HFF&\\t(147,148,\\1a&H00&)}m"),
            "{file}"
        );
        typed.design.animation = TitleAnimation::Words;
        let file = subtitles(&[typed], (1920, 1080), 0, RATE);
        assert!(file.contains("\\1a&H00&)}Dom {"), "{file}");
        assert_eq!(units("e\u{301}a", false), ["e\u{301}", "a"]);
    }

    #[test]
    fn a_cursor_goes_with_the_typed_letters_and_blinks_after_them() {
        let mut typed = title("Dom 5", TitleStyle::Caption);
        typed.design.animation = TitleAnimation::Typing;
        let file = subtitles(&[typed.clone()], (1920, 1080), 0, RATE);
        let cursors: Vec<&str> = file.lines().filter(|l| l.contains("\\p1}m 4 0")).collect();
        // One with the shadow, one with the letters; a place behind every letter.
        assert_eq!(cursors.len(), 2, "{file}");
        assert_eq!(cursors[1].matches("\\p1}m 4 0 l 7 0 7 30 4 30{").count(), 5);
        // It takes no room: the letters stay where they are.
        assert!(
            cursors[1]
                .contains("{\\1a&HFF&\\fsp-2}D{\\pbo3\\t(0,1,\\1a&H00&)\\t(62,63,\\1a&HFF&)\\p1}")
        );
        // Behind the last letter it goes and comes until the title leaves.
        assert!(
            cursors[1].contains(
                "5{\\pbo3\\t(293,294,\\1a&H00&)\\t(823,824,\\1a&HFF&)\\t(1353,1354,\\1a&H00&)"
            ),
            "{}",
            cursors[1]
        );
        typed.design.animation = TitleAnimation::Letters;
        let file = subtitles(&[typed], (1920, 1080), 0, RATE);
        assert!(!file.contains("\\p1}"), "{file}");
    }

    #[test]
    fn keys_are_heard_when_their_letters_come() {
        let mut typed = title("Dom č. 5", TitleStyle::Caption);
        typed.design.animation = TitleAnimation::Typing;
        assert!(strokes(&typed).is_empty(), "nobody asked for them");
        typed.design.keys = true;
        let keys = strokes(&typed);
        let times: Vec<u32> = keys.iter().map(|k| k.at_ms).collect();
        assert_eq!(times, [0, 62, 147, 203, 293, 357, 450, 499]);
        let spaces: Vec<bool> = keys.iter().map(|k| k.space).collect();
        assert_eq!(spaces.iter().filter(|s| **s).count(), 2);
        assert!(spaces[3] && spaces[6]);
        // A long title in a short time is not a rattle.
        typed.text = "Prázdniny pri mori s celou rodinou a psom".into();
        typed.duration = SeqTime(FLICKS_PER_SECOND);
        let keys = strokes(&typed);
        assert!(keys.windows(2).all(|k| k[1].at_ms - k[0].at_ms >= 45));
        typed.design.decor = TitleDecor::Diary;
        assert!(strokes(&typed).is_empty());
    }

    #[test]
    fn a_title_arrives_in_time_to_be_read() {
        for animation in TitleAnimation::ALL {
            for length in [300, 1000, 3000, 20_000] {
                let pace = Pace::of(animation, 80, length);
                assert!(
                    pace.whole(80) <= length * 2 / 5 + 1,
                    "{animation:?} {length}"
                );
            }
        }
    }

    #[test]
    fn a_rising_title_has_no_gap_between_its_pieces() {
        let mut rising = title("Tatry", TitleStyle::Bold);
        rising.design.animation = TitleAnimation::Rise;
        rising.design.subtitle.clear();
        let file = subtitles(&[rising], (1920, 1080), 0, RATE);
        let times: Vec<(&str, &str)> = file
            .lines()
            .filter_map(|l| l.strip_prefix("Dialogue: 2,"))
            .filter_map(|l| {
                let mut parts = l.split(',');
                Some((parts.next()?, parts.next()?))
            })
            .collect();
        assert_eq!(times.len(), 9);
        assert!(times.windows(2).all(|w| w[0].1 == w[1].0), "{times:?}");
        assert_eq!((times[0].0, times[8].1), ("0:01:01.50", "0:01:04.50"));
    }
}
