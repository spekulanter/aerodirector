//! A ready-made opening and closing stand around the film. The film itself can
//! be made anew between them.

use crate::{ArrangedClip, ArrangedTitle, Arrangement, MediaDescriptor, MediaRole};
use aero_core::{ids::MediaId, model::TransitionKind};

/// What stands before and after the film. Title times count from the start of
/// the opening and of the closing.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Edges {
    pub intro: Vec<ArrangedClip>,
    pub intro_titles: Vec<ArrangedTitle>,
    pub outro: Vec<ArrangedClip>,
    pub outro_titles: Vec<ArrangedTitle>,
    /// How the first shot of the film comes out of the opening: the frames and
    /// the kind of its transition.
    pub entrance: Option<(u32, TransitionKind)>,
}

fn length(clips: &[ArrangedClip]) -> u32 {
    clips.iter().fold(0, |sum, c| sum.saturating_add(c.frames))
}

/// How many of `roles` belong to the opening and how many to the closing.
pub fn edge_counts(roles: &[MediaRole]) -> (usize, usize) {
    let intro = roles.iter().take_while(|r| **r == MediaRole::Intro).count();
    let outro = roles[intro..]
        .iter()
        .rev()
        .take_while(|r| **r == MediaRole::Outro)
        .count();
    (intro, outro)
}

impl Arrangement {
    /// Take the opening and the closing off.
    pub fn without_edges(mut self, media: &[MediaDescriptor]) -> (Self, Edges) {
        let role = |id: MediaId| {
            media
                .iter()
                .find(|m| m.id == id)
                .map_or_else(Default::default, |m| m.role)
        };
        let roles: Vec<MediaRole> = self.clips.iter().map(|c| role(c.media_id)).collect();
        let (intro, outro) = edge_counts(&roles);
        let outro = self.clips.split_off(self.clips.len() - outro);
        let body = self.clips.split_off(intro);
        let intro = std::mem::replace(&mut self.clips, body);
        let begins = length(&intro);
        let ends = begins.saturating_add(length(&self.clips));
        let mut edges = Edges {
            intro,
            outro,
            ..Edges::default()
        };
        for mut title in std::mem::take(&mut self.titles) {
            if title.at < begins {
                edges.intro_titles.push(title);
            } else if title.at >= ends && !edges.outro.is_empty() {
                title.at -= ends;
                edges.outro_titles.push(title);
            } else {
                title.at -= begins;
                self.titles.push(title);
            }
        }
        // There is nothing left to blend from.
        if !edges.intro.is_empty()
            && let Some(first) = self.clips.first_mut()
        {
            edges.entrance = (first.transition_frames > 0)
                .then_some((first.transition_frames, first.transition_kind));
            first.transition_frames = 0;
        }
        (self, edges)
    }

    /// Put an opening and a closing around the film.
    pub fn with_edges(mut self, edges: Edges) -> Self {
        let begins = length(&edges.intro);
        let ends = begins.saturating_add(length(&self.clips));
        // The film's titles end with it; the closing may have its own.
        for title in &mut self.titles {
            title.at = title.at.saturating_add(begins);
            if !edges.outro.is_empty() {
                title.frames = title.frames.min(ends.saturating_sub(title.at));
            }
        }
        if !edges.intro.is_empty()
            && let Some((frames, kind)) = edges.entrance
            && let Some(first) = self.clips.first_mut()
        {
            first.transition_frames = frames.min(first.frames);
            first.transition_kind = kind;
        }
        self.titles.extend(edges.intro_titles);
        self.titles
            .extend(edges.outro_titles.into_iter().map(|mut t| {
                t.at = t.at.saturating_add(ends);
                t
            }));
        self.clips.splice(0..0, edges.intro);
        self.clips.extend(edges.outro);
        // Titles stay inside the film, also when it got shorter.
        let end = length(&self.clips);
        self.titles.retain_mut(|t| {
            t.frames = t.frames.min(end.saturating_sub(t.at));
            t.frames > 0
        });
        self
    }

    /// Shots, titles and graphics at a time of the film that a person made or
    /// changed, without the edges. A graphic on a place in a video is not in
    /// danger: it goes where that video goes.
    pub fn own_work(&self) -> usize {
        self.clips.iter().filter(|c| c.protected).count()
            + self.titles.iter().filter(|t| t.protected).count()
            + self
                .graphics
                .iter()
                .filter(|g| g.protected && g.media().is_none())
                .count()
    }
}
