//! What a film shows, in words and seconds, for whoever writes its music.

use aero_api::{ProjectSession, ShotNote, ShotRole, TimelineClip};
use aero_core::time::Rational32;

const FLICKS_PER_MS: i64 = 705_600;
/// A line of the story is no shorter, unless the film is.
const SHORTEST_MS: u32 = 3_000;
const MOST_LINES: usize = 10;
const LONGEST_LINE: usize = 200;

struct Line {
    from: u32,
    to: u32,
    words: Vec<String>,
}

/// The film from `from_ms` on, `seconds` of it, as lines: from and to in
/// seconds of the music, and what is to be seen. Made of the notes about the
/// shots; no picture, no name of a file.
pub fn film_story(session: &ProjectSession, from_ms: u32, seconds: u32) -> Vec<(u32, u32, String)> {
    let Ok(view) = session.timeline_view() else {
        return Vec::new();
    };
    let end = seconds.saturating_mul(1000);
    let ms = |flicks: i64| u32::try_from(flicks / FLICKS_PER_MS).unwrap_or(0);
    let lines = view.clips.iter().filter_map(|clip| {
        let from = ms(clip.sequence_start.0);
        let to = ms(clip.sequence_start.0 + clip.duration.0).saturating_sub(from_ms);
        let from = from.saturating_sub(from_ms);
        (to > from && from < end).then(|| Line {
            from,
            to: to.min(end),
            words: vec![words_of(session, clip, to - from)],
        })
    });
    joined(lines.collect())
        .into_iter()
        .map(|line| {
            let text = line.words.join(", then ");
            (
                (line.from + 500) / 1000,
                (line.to + 500) / 1000,
                text.chars().take(LONGEST_LINE).collect(),
            )
        })
        .filter(|(from, to, _)| to > from)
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
