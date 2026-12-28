//! Developer tool: follows places through a video and prints where they are.
//! `follow <video> <fps num> <fps den> <from> <to> <mark> <together> <x> <y> [<x> <y>…]`
//! with places in percent of the picture.
#![allow(clippy::float_arithmetic, reason = "places, printed for people")]

use aero_analysis::{
    Ffmpeg, FrameRate,
    follow::{Together, Wanted, follow},
};
use std::{path::Path, time::Instant};

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let [video, num, den, from, to, mark, together, places @ ..] = args.as_slice() else {
        return Err("needs a video, its rate, frames and places".into());
    };
    let numbers: Vec<f32> = places.iter().filter_map(|p| p.parse().ok()).collect();
    let places: Vec<(f32, f32)> = numbers
        .as_chunks::<2>()
        .0
        .iter()
        .map(|p| (p[0] / 100.0, p[1] / 100.0))
        .collect();
    let rate = FrameRate::new(num.parse()?, den.parse()?).ok_or("rate")?;
    let began = Instant::now();
    let found = follow(
        Path::new(video),
        (16, 9),
        rate,
        &Wanted {
            from: from.parse()?,
            to: to.parse()?,
            mark: mark.parse()?,
            places: &places,
            together: match together.as_str() {
                "apart" => Together::Apart,
                "beside" => Together::Beside,
                _ => Together::Scaled,
            },
        },
        Ffmpeg::path(),
    )?;
    eprintln!("{} % sure, {} ms", found.sure, began.elapsed().as_millis());
    for seen in found.seen {
        print!("{} {:.4}", seen.frame, seen.zoom);
        for (x, y) in seen.places {
            print!(" {x:.5} {y:.5}");
        }
        println!();
    }
    Ok(())
}
