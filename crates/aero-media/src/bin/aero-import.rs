use aero_media::import::{discover, import_one};
use std::{env, path::PathBuf, process::ExitCode};

fn main() -> ExitCode {
    let mut inputs = Vec::new();
    let mut cache = None;
    let mut args = env::args_os().skip(1);
    while let Some(arg) = args.next() {
        if arg == "--cache" {
            cache = args.next().map(PathBuf::from);
        } else {
            inputs.push(PathBuf::from(arg));
        }
    }
    let Some(cache) = cache else {
        eprintln!("usage: aero-import <files-or-folder>... --cache <dir>");
        return ExitCode::from(2);
    };
    let paths = match discover(&inputs) {
        Ok(v) => v,
        Err(e) => {
            eprintln!("{e}");
            return ExitCode::FAILURE;
        }
    };
    let encoders = ["h264_nvenc", "h264_mf", "h264_qsv", "libx264"]
        .into_iter()
        .map(str::to_owned)
        .collect::<Vec<_>>();
    let mut failed = false;
    for path in paths {
        match import_one(&path, &cache, &encoders) {
            Ok(item) => println!(
                "{}",
                serde_json::to_string(&item).expect("serializable media")
            ),
            Err(error) => {
                eprintln!("{}: {error}", path.display());
                failed = true;
            }
        }
    }
    if failed {
        ExitCode::FAILURE
    } else {
        ExitCode::SUCCESS
    }
}
