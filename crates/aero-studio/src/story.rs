//! What a film shows, in words, times and small pictures, for whoever writes
//! its music.

use crate::sheets::Picture;
use aero_api::{MediaRole, ProjectSession, ShotNote, ShotRole, TimelineClip, edge_counts};
use aero_core::time::Rational32;
use aero_planner::{Theme, themes_of};

const FLICKS_PER_MS: i64 = 705_600;
/// A line of the story is no shorter, unless the film is.
const SHORTEST_MS: u32 = 3_000;
const MOST_LINES: usize = 10;
const LONGEST_LINE: usize = 200;

/// More pictures than this only get smaller.
const MOST_PICTURES: usize = 20;
/// Shots this long are seen at their start and at their end, if there are few.
const TWICE_MS: u32 = 6_000;

/// A film while its music plays. Times are milliseconds of the music.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct FilmView {
    /// From, to, and what is to be seen. Made of the notes about the shots, no
    /// name of a file.
    pub story: Vec<(u32, u32, String)>,
    /// Where one shot follows another.
    pub cuts: Vec<u32>,
    /// From the first shot to the last, each with its second.
    pub pictures: Vec<Picture>,
}

impl FilmView {
    /// The usual length of a shot, in milliseconds.
    pub fn pace(&self) -> Option<u32> {
        let mut long: Vec<u32> = self.cuts.windows(2).map(|w| w[1] - w[0]).collect();
        long.sort_unstable();
        long.get(long.len() / 2).copied()
    }

    /// What it is about, as far as the notes about its shots say.
    pub fn themes(&self) -> Vec<Theme> {
        let parts = self.story.iter();
        themes_of(parts.map(|(from, to, words)| (to - from, words.as_str())))
    }

    /// The cut nearest to `ms`, if one is as near as a rounded second.
    pub fn cut_near(&self, ms: u32) -> Option<u32> {
        let near = self.cuts.iter().min_by_key(|cut| cut.abs_diff(ms))?;
        (near.abs_diff(ms) <= 600).then_some(*near)
    }
}

struct Line {
    from: u32,
    to: u32,
    words: Vec<String>,
}

/// The clips between a ready-made opening and closing, which have their own
/// sound.
fn body<'a>(session: &ProjectSession, clips: &'a [TimelineClip]) -> &'a [TimelineClip] {
    let role = |clip: &TimelineClip| {
        let mut all = session.media_list().iter();
        let media = all.find(|m| m.id == clip.media_id);
        media.map(|m| m.role).unwrap_or_default()
    };
    let roles: Vec<MediaRole> = clips.iter().map(role).collect();
    let (intro, outro) = edge_counts(&roles);
    clips.get(intro..clips.len() - outro).unwrap_or_default()
}

/// Where the music of a film begins, in milliseconds: after its opening.
/// `None` without a film.
pub fn music_begins(session: &ProjectSession) -> Option<u32> {
    let view = session.timeline_view().ok()?;
    let first = body(session, &view.clips).first()?;
    u32::try_from(first.sequence_start.0 / FLICKS_PER_MS).ok()
}

/// The film from `from_ms` on, `seconds` of it.
pub fn view_for_music(session: &ProjectSession, from_ms: u32, seconds: u32) -> FilmView {
    let Ok(view) = session.timeline_view() else {
        return FilmView::default();
    };
    let end = seconds.saturating_mul(1000);
    let ms = |flicks: i64| u32::try_from(flicks / FLICKS_PER_MS).unwrap_or(0);
    let seen: Vec<(u32, u32, &TimelineClip)> = body(session, &view.clips)
        .iter()
        .filter_map(|clip| {
            let from = ms(clip.sequence_start.0);
            let to = ms(clip.sequence_start.0 + clip.duration.0).saturating_sub(from_ms);
            let from = from.saturating_sub(from_ms);
            (to > from && from < end).then(|| (from, to.min(end), clip))
        })
        .collect();
    let lines = seen.iter().map(|(from, to, clip)| Line {
        from: *from,
        to: *to,
        words: vec![words_of(session, clip, to - from)],
    });
    let story = joined(lines.collect())
        .into_iter()
        .map(|line| {
            let text = line.words.join(", then ");
            (
                line.from,
                line.to,
                text.chars().take(LONGEST_LINE).collect(),
            )
        })
        .collect();
    FilmView {
        story,
        cuts: seen
            .iter()
            .map(|(from, _, _)| *from)
            .filter(|ms| *ms > 0)
            .collect(),
        pictures: pictures(session, &seen),
    }
}

/// One picture of every shot, or of evenly chosen ones.
fn pictures(session: &ProjectSession, seen: &[(u32, u32, &TimelineClip)]) -> Vec<Picture> {
    let few = seen.len() * 2 <= MOST_PICTURES;
    let chosen = (0..seen.len().min(MOST_PICTURES))
        .map(|i| seen[i * seen.len() / seen.len().min(MOST_PICTURES)]);
    chosen
        .filter_map(|(from, to, clip)| {
            let rate = session
                .media_list()
                .iter()
                .find(|m| m.id == clip.media_id)?
                .frame_rate;
            let first = crate::cards::frame_at(clip.source_in, rate);
            let last = crate::cards::frame_at(clip.source_out, rate).max(first + 1) - 1;
            // Sixths of the way: a shot that fades in or out is seen well.
            let parts: &[u32] = if few && to - from >= TWICE_MS {
                &[1, 5]
            } else {
                &[3]
            };
            Some(parts.iter().map(move |sixth| {
                let at = from + (to - from) * sixth / 6;
                Picture {
                    media_id: clip.media_id,
                    frame: first + (last - first) * u64::from(*sixth) / 6,
                    label: format!("{}.{} s", at / 1000, at % 1000 / 100),
                }
            }))
        })
        .flatten()
        .collect()
}

/// Short lines join their neighbour, until there are few enough.
fn joined(mut lines: Vec<Line>) -> Vec<Line> {
    while lines.len() > 1 {
        let length = |line: &Line| line.to - line.from;
        let Some((shortest, line)) = lines
            .iter()
            .enumerate()
            .min_by_key(|(_, line)| length(line))
        else {
            break;
        };
        if length(line) >= SHORTEST_MS && lines.len() <= MOST_LINES {
            break;
        }
        // To the shorter neighbour, so that the lines stay even.
        let left = shortest > 0
            && lines
                .get(shortest + 1)
                .is_none_or(|next| length(&lines[shortest - 1]) <= length(next));
        let first = if left { shortest - 1 } else { shortest };
        let second = lines.remove(first + 1);
        let line = &mut lines[first];
        line.to = second.to;
        for words in second.words {
            if !line.words.contains(&words) {
                line.words.push(words);
            }
        }
    }
    lines
}

fn words_of(session: &ProjectSession, clip: &TimelineClip, length: u32) -> String {
    let note = session
        .media_list()
        .iter()
        .find(|m| m.id == clip.media_id)
        .and_then(|m| note_of(session.shot_notes(), clip, m.frame_rate));
    let pace = match (clip.speed_pct, length) {
        (..=70, _) => "slow motion, ",
        (150.., _) => "fast, ",
        (_, ..=2_200) => "quick, ",
        (_, 6_000..) => "long and calm, ",
        _ => "",
    };
    let subject = note
        .map(|n| n.subject.as_str())
        .filter(|s| !s.is_empty())
        .unwrap_or("a view from the air");
    let best = if note.is_some_and(|n| n.role == ShotRole::Hero) {
        " (the best shot of the film)"
    } else {
        ""
    };
    format!("{pace}{subject}{best}")
}

/// The note about most of what the clip shows.
fn note_of<'a>(
    notes: &'a [ShotNote],
    clip: &TimelineClip,
    rate: Rational32,
) -> Option<&'a ShotNote> {
    let (from, to) = (
        crate::cards::frame_at(clip.source_in, rate),
        crate::cards::frame_at(clip.source_out, rate),
    );
    notes
        .iter()
        .filter(|n| n.media_id == clip.media_id)
        .map(|n| {
            let shared = n.source_out_frame.min(to);
            (shared.saturating_sub(n.source_in_frame.max(from)), n)
        })
        .filter(|(shared, _)| *shared > 0)
        .max_by_key(|(shared, _)| *shared)
        .map(|(_, n)| n)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn lines(all: &[(u32, u32, &str)]) -> Vec<Line> {
        all.iter()
            .map(|(from, to, words)| Line {
                from: *from,
                to: *to,
                words: vec![(*words).to_owned()],
            })
            .collect()
    }

    #[test]
    fn short_shots_share_a_line() {
        let all = joined(lines(&[
            (0, 5_000, "fog"),
            (5_000, 6_000, "road"),
            (6_000, 7_500, "car"),
            (7_500, 14_000, "lake"),
        ]));
        let found: Vec<_> = all
            .iter()
            .map(|l| (l.from, l.to, l.words.join("+")))
            .collect();
        assert_eq!(found[0], (0, 7_500, "fog+road+car".to_owned()));
        assert_eq!(found.last().unwrap().2, "lake");
    }

    #[test]
    fn the_pace_and_the_cut_at_the_high_point_are_known() {
        let view = FilmView {
            cuts: vec![2_000, 3_500, 9_000, 11_400],
            ..FilmView::default()
        };
        assert_eq!(view.pace(), Some(2_400));
        assert_eq!(view.cut_near(9_400), Some(9_000));
        assert_eq!(view.cut_near(6_000), None);
        assert_eq!(FilmView::default().pace(), None);
    }

    #[test]
    fn a_long_film_stays_a_short_story() {
        let many: Vec<_> = (0..60)
            .map(|i| (i * 4_000, i * 4_000 + 4_000, "x"))
            .collect();
        let all = joined(lines(&many));
        assert!(all.len() <= MOST_LINES);
        assert_eq!(all.last().unwrap().to, 240_000);
        assert!(all.windows(2).all(|w| w[0].to == w[1].from));
    }
}
