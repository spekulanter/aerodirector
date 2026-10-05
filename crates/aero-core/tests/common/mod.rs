//! Shared fixtures and a random-edit harness for the property tests.
#![allow(dead_code)]

use aero_core::command::{Command, Edge};
use aero_core::history::Branch;
use aero_core::ids::{ClipId, MediaId, ProjectId};
use aero_core::model::{ClipContent, MediaInfo, MediaRegistry, Project, T1, TrackKind, V1};
use aero_core::time::{FLICKS_PER_SECOND, FrameRate, Rational32, SeqRange, SeqTime, SrcTime};
use proptest::prelude::*;

pub const CASES: u32 = 1000;

/// Audio edit unit: 10 ms (480 samples at 48 kHz, 441 at 44.1 kHz).
pub const AUDIO_UNIT: i64 = FLICKS_PER_SECOND / 100;

fn media(id: u64, tb: (i32, i32), start: i64, seconds: i64, video: bool, audio: bool) -> MediaInfo {
    let time_base = Rational32::new(tb.0, tb.1);
    let len = seconds * i64::from(tb.1) / i64::from(tb.0);
    MediaInfo {
        id: MediaId(id),
        time_base,
        available_start: SrcTime::new(start, time_base),
        available_end: SrcTime::new(start + len, time_base),
        has_video: video,
        has_audio: audio,
    }
}

/// Synthetic registry: assorted native time bases, offsets and lengths.
/// The 1/1000 base makes some NTSC-rate trims unrepresentable on purpose.
pub fn registry() -> MediaRegistry {
    let mut r = MediaRegistry::default();
    r.insert(media(1, (1, 90_000), 0, 600, true, true));
    r.insert(media(2, (1, 30_000), 1001 * 100, 300, true, false));
    r.insert(media(3, (1, 24_000), 0, 120, true, true));
    r.insert(media(4, (1, 1_000), 5, 60, true, false));
    r.insert(media(5, (1, 48_000), 0, 600, false, true));
    r.insert(media(6, (1, 44_100), 441, 600, false, true));
    r.insert(media(7, (1, 90_000), 900_000_000_000, 2, true, false));
    r
}

pub fn rates() -> impl Strategy<Value = FrameRate> {
    prop::sample::select(FrameRate::ALL.to_vec())
}

/// Abstract action; resolved against the current state into a Command.
#[derive(Clone, Debug)]
pub enum Act {
    Add {
        track: u8,
        media: u8,
        src_permille: u16,
        units: u16,
        pos: u16,
    },
    Remove {
        clip: u16,
    },
    Move {
        clip: u16,
        track: u8,
        pos: u16,
    },
    Trim {
        clip: u16,
        out: bool,
        units: i16,
    },
    Split {
        clip: u16,
        frac: u16,
    },
    Ripple {
        start: u16,
        units: u16,
    },
    Reorder {
        clip: u16,
        to: u16,
    },
    Undo,
    Redo,
}

pub fn act() -> impl Strategy<Value = Act> {
    prop_oneof![
        6 => (any::<u8>(), any::<u8>(), 0..1000u16, 1..90u16, any::<u16>())
            .prop_map(|(track, media, src_permille, units, pos)| Act::Add { track, media, src_permille, units, pos }),
        1 => any::<u16>().prop_map(|clip| Act::Remove { clip }),
        2 => (any::<u16>(), any::<u8>(), any::<u16>()).prop_map(|(clip, track, pos)| Act::Move { clip, track, pos }),
        3 => (any::<u16>(), any::<bool>(), -40..40i16).prop_map(|(clip, out, units)| Act::Trim { clip, out, units }),
        2 => (any::<u16>(), any::<u16>()).prop_map(|(clip, frac)| Act::Split { clip, frac }),
        1 => (any::<u16>(), 1..60u16).prop_map(|(start, units)| Act::Ripple { start, units }),
        2 => (any::<u16>(), any::<u16>()).prop_map(|(clip, to)| Act::Reorder { clip, to }),
        1 => Just(Act::Undo),
        1 => Just(Act::Redo),
    ]
}

/// A random history: edits interleaved with undo bursts, some followed by
/// redo bursts (independent single undo/redo acts rarely line up).
pub fn acts(max_chunks: usize) -> impl Strategy<Value = Vec<Act>> {
    let chunk = prop_oneof![
        8 => act().prop_map(|a| vec![a]),
        1 => (1..5usize, 0..5usize).prop_map(|(u, r)| {
            let mut v = vec![Act::Undo; u];
            v.extend(std::iter::repeat_n(Act::Redo, r));
            v
        }),
    ];
    prop::collection::vec(chunk, 0..max_chunks).prop_map(|c| c.concat())
}

/// Edits only (no undo/redo), e.g. for drafts.
pub fn edit_act() -> impl Strategy<Value = Act> {
    act().prop_filter("edit", |a| !matches!(a, Act::Undo | Act::Redo))
}

pub fn new_project(rate: FrameRate) -> Project {
    Project::new_mvp(ProjectId(7), rate)
}

/// Mints fresh clip IDs the way the actor would.
#[derive(Default)]
pub struct Minter(u64);

impl Minter {
    pub fn starting_at(n: u64) -> Self {
        Minter(n)
    }
    pub fn next(&mut self) -> ClipId {
        self.0 += 1;
        ClipId(self.0)
    }
}

fn unit(p: &Project, kind: TrackKind) -> i64 {
    match kind {
        TrackKind::Audio => AUDIO_UNIT,
        _ => p.frame_rate.frame_flicks(),
    }
}

fn pick<T: Copy>(items: &[T], sel: usize) -> Option<T> {
    (!items.is_empty()).then(|| items[sel % items.len()])
}

fn all_clips(p: &Project) -> Vec<ClipId> {
    let mut v: Vec<ClipId> = p
        .tracks
        .iter()
        .flat_map(|t| t.clips.keys().copied())
        .collect();
    v.sort();
    v
}

fn boundaries(p: &Project, track: aero_core::ids::TrackId) -> Vec<SeqTime> {
    let t = p.track(track).unwrap();
    let mut b: Vec<SeqTime> = t.clips.values().map(|c| c.seq.start).collect();
    b.push(t.end());
    b.sort();
    b
}

fn position(p: &Project, track: aero_core::ids::TrackId, pos: u16) -> SeqTime {
    let t = p.track(track).unwrap();
    if t.magnetic {
        pick(&boundaries(p, track), usize::from(pos)).unwrap()
    } else {
        SeqTime(i64::from(pos % 600) * unit(p, t.kind))
    }
}

/// Resolve an abstract edit into a concrete Command (None for undo/redo or
/// when there is nothing to target).
pub fn resolve(act: &Act, p: &Project, reg: &MediaRegistry, ids: &mut Minter) -> Option<Command> {
    Some(match *act {
        Act::Add {
            track,
            media,
            src_permille,
            units,
            pos,
        } => {
            // Bias toward magnetic V1 (index 0) so ripple/reorder have material.
            let t = &p.tracks[if track < 96 {
                0
            } else {
                usize::from(track) % p.tracks.len()
            }];
            let content = if t.kind == TrackKind::Title {
                ClipContent::Title {
                    text: format!("Title {pos}"),
                }
            } else {
                let candidates: Vec<&MediaInfo> = reg
                    .media
                    .values()
                    .filter(|m| {
                        if t.kind == TrackKind::Video {
                            m.has_video
                        } else {
                            m.has_audio
                        }
                    })
                    .collect();
                let m = candidates[usize::from(media) % candidates.len()];
                let len = m.available_end.ticks - m.available_start.ticks;
                let off = len * i64::from(src_permille) / 1000;
                ClipContent::Media {
                    media: m.id,
                    src_in: SrcTime::new(m.available_start.ticks + off, m.time_base),
                }
            };
            Command::AddClip {
                track: t.id,
                clip_id: ids.next(),
                content,
                start: position(p, t.id, pos),
                duration: SeqTime(i64::from(units) * unit(p, t.kind)),
            }
        }
        Act::Remove { clip } => Command::RemoveClip {
            clip: pick(&all_clips(p), usize::from(clip))?,
        },
        Act::Move { clip, track, pos } => {
            let id = pick(&all_clips(p), usize::from(clip))?;
            let t = &p.tracks[usize::from(track) % p.tracks.len()];
            Command::MoveClip {
                clip: id,
                track: t.id,
                start: position(p, t.id, pos),
            }
        }
        Act::Trim { clip, out, units } => {
            let id = pick(&all_clips(p), usize::from(clip))?;
            let (t, _) = p.find_clip(id).unwrap();
            Command::TrimClip {
                clip: id,
                edge: if out { Edge::Out } else { Edge::In },
                delta: SeqTime(i64::from(units) * unit(p, t.kind)),
            }
        }
        Act::Split { clip, frac } => {
            let id = pick(&all_clips(p), usize::from(clip))?;
            let (t, c) = p.find_clip(id).unwrap();
            let u = unit(p, t.kind);
            let n = c.duration().flicks() / u;
            let k = 1 + i64::from(frac) % n.max(1);
            Command::SplitClip {
                clip: id,
                at: SeqTime(c.seq.start.flicks() + k * u),
                new_clip_id: ids.next(),
            }
        }
        Act::Ripple { start, units } => {
            let f = p.frame_rate.frame_flicks();
            let end_frames = p.track(V1).unwrap().end().flicks() / f;
            let s = i64::from(start) % (end_frames + 1);
            let range = SeqRange::new(SeqTime(s * f), SeqTime((s + i64::from(units)) * f));
            Command::RippleDelete { track: V1, range }
        }
        Act::Reorder { clip, to } => {
            let v1: Vec<ClipId> = p.track(V1).unwrap().clips.keys().copied().collect();
            let id = pick(&v1, usize::from(clip))?;
            Command::Reorder {
                clip: id,
                to_index: usize::from(to) % v1.len(),
            }
        }
        Act::Undo | Act::Redo => return None,
    })
}

/// Apply an action to a branch; returns whether it committed.
pub fn step(b: &mut Branch, act: &Act, reg: &MediaRegistry, ids: &mut Minter) -> bool {
    match act {
        Act::Undo => b.undo().is_ok(),
        Act::Redo => b.redo().is_ok(),
        _ => match resolve(act, b.project(), reg, ids) {
            Some(cmd) => b.execute(cmd, reg).is_ok(),
            None => false,
        },
    }
}

/// Independent invariant oracle (does not reuse `model::validate`).
pub fn check_invariants(p: &Project, reg: &MediaRegistry) -> Result<(), String> {
    for t in &p.tracks {
        let clips: Vec<_> = t.clips.values().collect();
        for (i, a) in clips.iter().enumerate() {
            if a.seq.start.flicks() < 0 || a.seq.end <= a.seq.start {
                return Err(format!("{} bad range {:?}", a.id, a.seq));
            }
            for b in &clips[i + 1..] {
                let disjoint = a.seq.end <= b.seq.start || b.seq.end <= a.seq.start;
                if !disjoint {
                    return Err(format!("{} overlaps {} on {}", a.id, b.id, t.name));
                }
            }
            if let ClipContent::Media { media, src_in } = &a.content {
                let m = reg.get(*media).ok_or("unknown media")?;
                if src_in.time_base != m.time_base {
                    return Err(format!("{} time base", a.id));
                }
                // ceil(duration in ticks) must fit between src_in and end.
                let num = i128::from(m.time_base.num) * i128::from(FLICKS_PER_SECOND);
                let dur = i128::from(a.duration().flicks()) * i128::from(m.time_base.den);
                let dur_ticks_ceil = (dur + num - 1) / num;
                let last = i128::from(src_in.ticks) + dur_ticks_ceil;
                if src_in.ticks < m.available_start.ticks
                    || last > i128::from(m.available_end.ticks)
                {
                    return Err(format!("{} source outside media", a.id));
                }
            }
        }
        if t.magnetic {
            let total: i64 = clips.iter().map(|c| c.duration().flicks()).sum();
            let min_start = clips
                .iter()
                .map(|c| c.seq.start)
                .min()
                .unwrap_or(SeqTime::ZERO);
            // no overlaps + starts at 0 + total == end  ⇒  packed, no gaps
            if min_start != SeqTime::ZERO || total != t.end().flicks() {
                return Err(format!("magnetic {} has a gap", t.name));
            }
        }
    }
    if p.track(T1)
        .unwrap()
        .clips
        .values()
        .any(|c| !matches!(c.content, ClipContent::Title { .. }))
    {
        return Err("non-title on title track".into());
    }
    Ok(())
}
