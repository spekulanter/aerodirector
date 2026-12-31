//! How matched colours look: `matching IN OUT STRENGTH [LIKE]` reads raw RGB
//! pictures `*.rgb` and writes each of them brought to the one named `LIKE`,
//! or to the one that is most like the others.
#![allow(
    clippy::float_arithmetic,
    clippy::cast_possible_truncation,
    clippy::cast_sign_loss,
    reason = "colour maths"
)]

use aero_core::{model::CreativeLook, style::ColorAdjust};
use aero_render::matching::{Tone, matched, pixels, seen};
use std::path::PathBuf;

fn main() -> std::io::Result<()> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let strength: u8 = args[2].parse().expect("a strength in percent");
    let mut files: Vec<PathBuf> = std::fs::read_dir(&args[0])?
        .filter_map(|f| Some(f.ok()?.path()))
        .filter(|f| f.extension().is_some_and(|e| e == "rgb"))
        .collect();
    files.sort();
    let name = |f: &PathBuf| f.file_stem().map(|n| n.to_string_lossy().into_owned());
    let mut shots = Vec::new();
    for file in &files {
        let pixels = pixels(&std::fs::read(file)?);
        shots.push((name(file).unwrap_or_default(), Tone::of(&pixels), pixels));
    }
    let like = args.get(3).cloned().unwrap_or_else(|| {
        let far = |t: &Tone| shots.iter().map(|o| t.distance(&o.1)).sum::<f32>();
        let near = shots.iter().min_by(|a, b| far(&a.1).total_cmp(&far(&b.1)));
        near.expect("no pictures").0.clone()
    });
    let wanted = shots
        .iter()
        .find(|s| s.0 == like)
        .expect("no such picture")
        .1;
    println!("like {like} {wanted:?}");
    for (name, tone, pixels) in &shots {
        let adjust = matched(
            pixels,
            ColorAdjust::default(),
            CreativeLook::None,
            &wanted,
            strength,
        );
        println!(
            "{name}: {:.2} {tone:?} {}",
            tone.distance(&wanted),
            serde_json::to_string(&adjust)?
        );
        let bytes: Vec<u8> = seen(pixels, adjust, CreativeLook::None)
            .iter()
            .flatten()
            .map(|v| (v * 255.0).round() as u8)
            .collect();
        std::fs::write(PathBuf::from(&args[1]).join(format!("{name}.rgb")), bytes)?;
    }
    Ok(())
}
