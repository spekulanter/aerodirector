//! Development tool: one contact sheet with the shots of analyzed proxies.
//! `aero-sheet out.jpg <columns> <tile width> <proxy.mp4> <report.json> [...]`
use aero_analysis::{
    AnalysisReport, Ffmpeg,
    sheet::{Layout, Tile, contact_sheet},
};
use std::{env, fs, path::PathBuf};

fn main() -> Result<(), String> {
    let args: Vec<String> = env::args().skip(1).collect();
    let [out, columns, width, pairs @ ..] = args.as_slice() else {
        return Err("usage: aero-sheet out.jpg columns width proxy report [...]".into());
    };
    let mut tiles = Vec::new();
    for (n, pair) in pairs.as_chunks::<2>().0.iter().enumerate() {
        let text = fs::read(&pair[1]).map_err(|e| e.to_string())?;
        let report: AnalysisReport = serde_json::from_slice(&text).map_err(|e| e.to_string())?;
        for (i, shot) in report.shots.iter().enumerate() {
            tiles.push(Tile {
                video: PathBuf::from(&pair[0]),
                frame: shot.key_frame,
                rate: report.frame_rate,
                label: format!(
                    "S{}-{:02} {} {}",
                    n + 1,
                    i + 1,
                    shot.kind.name(),
                    shot.score
                ),
            });
        }
    }
    let layout = Layout {
        columns: columns.parse().map_err(|_| "columns")?,
        tile_width: width.parse().map_err(|_| "width")?,
        grid: false,
    };
    let sheet = contact_sheet(&tiles, layout, Ffmpeg::path())?;
    println!(
        "{} pictures, {}x{}, {} bytes",
        tiles.len(),
        sheet.width,
        sheet.height,
        sheet.jpeg.len()
    );
    fs::write(out, sheet.jpeg).map_err(|e| e.to_string())
}
