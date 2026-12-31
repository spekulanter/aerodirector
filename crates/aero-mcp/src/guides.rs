//! The guides an AI reads before it works.

use aero_planner::{Genre, Template};

const TOPICS: [(&str, &str); 7] = [
    ("directing", include_str!("../guides/directing.md")),
    ("editing", include_str!("../guides/editing.md")),
    ("templates", include_str!("../guides/templates.md")),
    ("music", include_str!("../guides/music.md")),
    ("sounds", include_str!("../guides/sounds.md")),
    ("graphics", include_str!("../guides/graphics.md")),
    ("checking", include_str!("../guides/checking.md")),
];

pub fn text(topic: &str, templates: &[Template]) -> Result<String, String> {
    let (_, text) = TOPICS
        .iter()
        .find(|(name, _)| *name == topic)
        .ok_or_else(|| {
            let names: Vec<&str> = TOPICS.iter().map(|(name, _)| *name).collect();
            format!(
                "there is no guide {topic:?}; read taste, {}",
                names.join(", ")
            )
        })?;
    let list: String = templates
        .iter()
        .map(|t| {
            format!(
                "- `{}` ({}): {} Tempo {} to {}.\n",
                t.id, t.name, t.guide, t.tempo.0, t.tempo.1
            )
        })
        .collect();
    let genres: String = Genre::all()
        .iter()
        .map(|g| {
            let (from, to) = g.tempo;
            format!(
                "- `{}` ({}): {} {from} to {to} bpm. Suits {}.\n",
                g.id,
                g.name,
                g.about,
                g.templates.join(", ")
            )
        })
        .collect();
    // The person's own style is made of long lists and explains little.
    let example = templates
        .iter()
        .find(|t| t.id != aero_studio::OWN_STYLE)
        .and_then(|t| serde_json::to_string(t).ok())
        .unwrap_or_default();
    Ok(text
        .replace("{{templates}}\n", &list)
        .replace("{{genres}}\n", &genres)
        .replace("{{example}}", &example))
}
