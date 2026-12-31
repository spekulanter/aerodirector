//! What the app learns from finished films, for looking at the numbers:
//! `cargo run --release -p aero-studio --example taste FOLDER FILM...`
//! The folder keeps what was learnt.

use aero_studio::{Places, Studio};
use std::path::{Path, PathBuf};

fn main() {
    let mut args = std::env::args_os().skip(1).map(PathBuf::from);
    let folder = args.next().expect("a folder for what is learnt");
    let place = |name: &str| folder.join(name);
    let studio = Studio::new(Places {
        ffmpeg: aero_media::tools::ffmpeg(),
        cache: place("cache"),
        music: place("music"),
        sounds: place("sounds"),
        templates: place("templates"),
        titles: place("titles.json"),
        taste: place("taste"),
        intros: place("intros"),
        ready: place("ready"),
    });
    let learn = |film: &Path| match studio.learn_from(film) {
        Ok(_) => println!("learnt from {}", film.display()),
        Err(why) => println!("{why:?}: {}", film.display()),
    };
    args.for_each(|film| learn(&film));
    println!("{:#?}", studio.taste_card().findings);
    if let Some((text, _)) = studio.taste_guide() {
        println!("{text}");
    }
    let style = studio.templates().remove(0);
    println!(
        "{}",
        serde_json::to_string_pretty(&style).unwrap_or_default()
    );
}
