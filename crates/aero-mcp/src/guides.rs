//! The guides an AI reads before it works.

use std::fmt::Write as _;

use aero_planner::{Genre, Template};
use serde::Deserialize;

const TOPICS: [(&str, &str); 7] = [
    ("directing", include_str!("../guides/directing.md")),
    ("editing", include_str!("../guides/editing.md")),
    ("templates", include_str!("../guides/templates.md")),
    ("music", include_str!("../guides/music.md")),
    ("sounds", include_str!("../guides/sounds.md")),
    ("graphics", include_str!("../guides/graphics.md")),
    ("checking", include_str!("../guides/checking.md")),
];

/// What the helper in the app shows to the person. The AI answers from the same
/// words, so that both send people to the same places.
const HELP: &str = include_str!("../../../apps/desktop/ui/src/help/help.json");

#[derive(Deserialize)]
struct Help {
    places: Vec<Place>,
    tasks: Vec<Task>,
    keys: Vec<(String, String)>,
}

#[derive(Deserialize)]
struct Place {
    id: String,
    name: String,
    what: String,
    r#in: Vec<String>,
}

#[derive(Deserialize)]
struct Task {
    ask: String,
    steps: Vec<Step>,
}

#[derive(Deserialize)]
struct Step {
    place: String,
    r#do: String,
}

/// Where things are in the app and how a person does them there.
fn app() -> Result<String, String> {
    let help: Help = serde_json::from_str(HELP).map_err(|e| e.to_string())?;
    let mut text = String::from(
        "# The app the person sees\n\nFor questions about how to do something in the app. \
         Answer in the person's language, briefly, with the names below as they stand on the \
         screen. Do not change the film when the person only asks how. When it is quicker, \
         offer to do it yourself. The button with a question mark at the top right (F1) shows \
         the same with pictures.\n\n## Parts of the screen\n\n",
    );
    let screens = |place: &Place| {
        let names: Vec<&str> = place
            .r#in
            .iter()
            .map(|mode| {
                if mode == "quick" {
                    "Rýchly strih"
                } else {
                    "Štúdio"
                }
            })
            .collect();
        names.join(", ")
    };
    for place in &help.places {
        let _ = writeln!(
            text,
            "- {} ({}): {}",
            place.name,
            screens(place),
            place.what
        );
    }
    text.push_str("\n## How a person does it\n\n");
    for task in &help.tasks {
        let _ = writeln!(text, "- {}", task.ask);
        for step in &task.steps {
            let name = help
                .places
                .iter()
                .find(|p| p.id == step.place)
                .map_or(step.place.as_str(), |p| p.name.as_str());
            let _ = writeln!(text, "  - {name}: {}", step.r#do);
        }
    }
    text.push_str("\n## Keys\n\n");
    for (key, does) in &help.keys {
        let _ = writeln!(text, "- {key}: {does}");
    }
    Ok(text)
}

pub fn text(topic: &str, templates: &[Template]) -> Result<String, String> {
    if topic == "app" {
        return app();
    }
    let (_, text) = TOPICS
        .iter()
        .find(|(name, _)| *name == topic)
        .ok_or_else(|| {
            let names: Vec<&str> = TOPICS.iter().map(|(name, _)| *name).collect();
            format!(
                "there is no guide {topic:?}; read taste, app, {}",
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

#[cfg(test)]
mod tests {
    use aero_planner::Theme;

    use super::*;

    #[test]
    fn the_app_is_described_with_the_names_on_its_screen() {
        let text = text("app", &[]).unwrap();
        assert!(text.contains("- Zvuky (Štúdio): "), "{text}");
        assert!(text.contains("- Pridať zvuk auta, vtákov alebo vody\n  - Knižnica: "));
        assert!(text.contains("- F1: "));
        // Every step leads to a part that is described above.
        assert!(!text.contains("  - row-"), "{text}");
    }

    /// The line of a theme names only styles and kinds of music that exist, and
    /// only music that is offered for that theme.
    #[test]
    fn what_goes_together_by_theme_exists() {
        let themes = [
            Theme::Action,
            Theme::City,
            Theme::Nature,
            Theme::Country,
            Theme::Travel,
            Theme::Family,
        ];
        let named = |line: &str, before: &str| -> Vec<String> {
            let (_, rest) = line.split_once(before).expect(before);
            let (names, _) = rest.split_once('.').expect(before);
            names.split(", ").map(Into::into).collect()
        };
        let styles = Template::bundled();
        let text = text("directing", &[]).unwrap();
        let (_, part) = text.split_once("## The theme decides").unwrap();
        let lines: Vec<&str> = part.lines().filter(|l| l.starts_with("- **")).collect();
        assert!(lines.len() >= themes.len());
        for (line, theme) in lines.into_iter().zip(themes) {
            for id in named(line, "Templates ") {
                assert!(styles.iter().any(|t| t.id == id), "{theme:?}: {id}");
            }
            for id in named(line, "Music ") {
                let kind = Genre::find(&id).unwrap_or_else(|| panic!("{theme:?}: {id}"));
                assert!(kind.scenes.contains(&theme), "{theme:?}: {id}");
            }
        }
    }
}
