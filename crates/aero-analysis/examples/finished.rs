//! Prints how finished films are cut: `finished FILM NUM/DEN ...`.
use aero_analysis::{Ffmpeg, FrameRate, finished::read_finished};
use std::path::Path;

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    for pair in args.as_chunks::<2>().0 {
        let (num, den) = pair[1].split_once('/').expect("a rate such as 30000/1001");
        let rate =
            FrameRate::new(num.parse().expect("num"), den.parse().expect("den")).expect("rate");
        match read_finished(Path::new(&pair[0]), rate, Ffmpeg::path()) {
            Ok(film) => {
                println!(
                    "{} ms, fades {} {}, bars {}",
                    film.ms, film.fade_in_ms, film.fade_out_ms, film.bars
                );
                for s in &film.shots {
                    println!(
                        "  {:>7} {:>6} {:?} {} {} {} light {} warm {} colour {}",
                        s.from_ms,
                        s.ms,
                        s.change,
                        s.change_ms,
                        s.kind.name(),
                        s.speed,
                        s.light,
                        s.warmth,
                        s.colour
                    );
                }
            }
            Err(why) => println!("{why}"),
        }
    }
}
