//! Developer tool: writes the colour table of every look as a `.cube` file.
//! Usage: look_sheet <folder>
use aero_core::{model::CreativeLook, style::ColorAdjust};
use aero_render::color::Grade;

fn main() -> std::io::Result<()> {
    let folder = std::path::PathBuf::from(std::env::args().nth(1).expect("folder"));
    std::fs::create_dir_all(&folder)?;
    for look in CreativeLook::ALL {
        let grade = Grade::new(
            ColorAdjust::default(),
            CreativeLook::None,
            ColorAdjust::default(),
            look,
            100,
        );
        std::fs::write(folder.join(format!("{look:?}.cube")), grade.cube())?;
    }
    Ok(())
}
