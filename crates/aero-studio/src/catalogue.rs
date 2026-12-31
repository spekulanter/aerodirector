//! The openings and closings that belong to the program: what each of them
//! shows and which files it has. The videos are no part of the program. A
//! person keeps those they want, in one or both sizes; the app fetches them.

use crate::{
    Studio,
    intros::{Intro, Source},
    own_intros::IntroTrouble,
};
use aero_api::MediaRole;
use serde::{Deserialize, Serialize};
use std::{
    collections::BTreeMap,
    path::{Path, PathBuf},
    sync::LazyLock,
};

/// How big the picture of an opening is.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
pub enum Quality {
    /// 2560 x 1440
    #[serde(rename = "2k")]
    K2,
    /// 3840 x 2160
    #[serde(rename = "4k")]
    K4,
}

impl Quality {
    pub const fn word(self) -> &'static str {
        match self {
            Self::K2 => "2k",
            Self::K4 => "4k",
        }
    }

    pub const fn size(self) -> (u32, u32) {
        match self {
            Self::K2 => (2560, 1440),
            Self::K4 => (3840, 2160),
        }
    }
}

/// Which drone an opening shows. People choose by it what they want to have.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "lowercase")]
pub enum Drone {
    /// A small drone that is no certain model.
    Any,
    Mini3,
    Mini4,
    Mini5,
    FimiMini,
    FimiX8,
}

/// One video of an opening.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ReadyFile {
    pub id: &'static str,
    pub drone: Drone,
    pub quality: Quality,
    pub bytes: u64,
    /// SHA-256 in hexadecimal digits.
    pub sum: String,
}

impl ReadyFile {
    /// How it is asked for: `svetlo@4k`.
    pub fn key(&self) -> String {
        format!("{}@{}", self.id, self.quality.word())
    }

    /// Its name on this computer.
    pub fn file_name(&self) -> String {
        format!("{}-{}.mp4", self.id, self.quality.word())
    }

    /// Its name where it is published. A changed video gets a new one, so an
    /// older program still finds what it knows.
    pub fn published_name(&self) -> String {
        format!("{}-{}-{}.mp4", self.id, self.quality.word(), self.mark())
    }

    /// Tells one version of the video from another.
    pub(crate) fn mark(&self) -> &str {
        &self.sum[..8]
    }
}

struct BuiltIn {
    id: &'static str,
    drone: Drone,
    name: &'static str,
    role: MediaRole,
    about: &'static str,
    into_film: Option<u32>,
}

const fn opening(
    drone: Drone,
    id: &'static str,
    name: &'static str,
    about: &'static str,
) -> BuiltIn {
    BuiltIn {
        id,
        drone,
        name,
        role: MediaRole::Intro,
        about,
        into_film: None,
    }
}

const fn closing(
    drone: Drone,
    id: &'static str,
    name: &'static str,
    about: &'static str,
) -> BuiltIn {
    BuiltIn {
        role: MediaRole::Outro,
        ..opening(drone, id, name, about)
    }
}

/// The camera flies through the lens, at the end of an opening or at the start
/// of a closing, this many milliseconds.
const fn into_lens(it: BuiltIn) -> BuiltIn {
    BuiltIn {
        into_film: Some(1400),
        ..it
    }
}

const THROUGH: &str = "Rozloží sa, rozoberie a zloží. V jeho objektíve sa otvorí tvoj prvý záber.";

const PIECES: &str = "Kamera letí tesne po súčiastkach a pri každej niečo zapadne na miesto, od cievok motora po čipy na doske. Potom vletí do objektívu, kde sa otvorí tvoj prvý záber.";

const OUT_OF: &str = "Tvoj posledný záber sa zmenší do objektívu, dron sa zloží a svetlá zhasnú.";

const INTO_CASE: &str = "Dron sa zloží, klesne do kufríka a veko sa zatvorí.";

const LANDS: &str = "Dron pristane do svetelného kruhu a vrtule sa zastavia.";

const TO_THE_SUN: &str = "Dron odletí ponad more do zapadajúceho slnka.";

static INTROS: [BuiltIn; 43] = [
    opening(
        Drone::Any,
        "svetlo",
        "Svetlo",
        "Svetlo prejde po drone v tme a rozžiari ho.",
    ),
    opening(
        Drone::Any,
        "nalet",
        "Nálet",
        "Dron priletí z diaľky rovno do kamery.",
    ),
    opening(
        Drone::Any,
        "objektiv",
        "Objektív",
        "Priblíženie až do objektívu a cvaknutie spúšte.",
    ),
    opening(
        Drone::Any,
        "start",
        "Štart",
        "Vrtule sa roztočia a dron vzlietne, pohľad zhora.",
    ),
    opening(
        Drone::Any,
        "prelet",
        "Prelet",
        "Dron preletí okolo a nechá za sebou svetelnú stopu.",
    ),
    opening(
        Drone::Mini3,
        "suciastky",
        "Súčiastky",
        "Dron sa rozletí na súčiastky, spomalí a zloží sa späť.",
    ),
    opening(
        Drone::Mini3,
        "stavebnica",
        "Stavebnica",
        "Mini 3 rozložený na stole, diely sa zdvihnú a zložia dron.",
    ),
    opening(
        Drone::Mini3,
        "rontgen",
        "Röntgen",
        "Lúč svetla prejde po Mini 3 a ukáže, čo má vnútri.",
    ),
    opening(
        Drone::Mini4,
        "vrstvy",
        "Vrstvy",
        "Mini 4 Pro sa rozostúpi na vrstvy a v rytme zapadne späť.",
    ),
    opening(
        Drone::Mini5,
        "skladacka",
        "Skladačka",
        "Mini 5 Pro sa zloží z dielov, ktoré krúžia okolo objektívu.",
    ),
    opening(
        Drone::FimiMini,
        "roztiahnutie8mini",
        "Roztiahnutie Fimi Mini",
        "Červený Fimi X8 Mini sa roztiahne do šírky na diely a stlačí sa späť.",
    ),
    opening(
        Drone::FimiX8,
        "roztiahnutie8se",
        "Roztiahnutie Fimi X8 SE",
        "Fimi X8 SE sa roztiahne do šírky na diely a stlačí sa späť.",
    ),
    into_lens(opening(
        Drone::Mini3,
        "makro3",
        "Zblízka Mini 3",
        "Rozletí sa na diely a kamera letí tesne po nich, kým sa skladajú. Potom vletí do objektívu, kde sa otvorí tvoj prvý záber.",
    )),
    into_lens(opening(
        Drone::Mini3,
        "makro3b",
        "Dielik po dieliku Mini 3",
        PIECES,
    )),
    into_lens(opening(
        Drone::FimiMini,
        "makro8mini",
        "Dielik po dieliku Fimi Mini",
        PIECES,
    )),
    into_lens(opening(
        Drone::FimiX8,
        "makro8se",
        "Dielik po dieliku Fimi X8 SE",
        PIECES,
    )),
    into_lens(opening(
        Drone::Mini3,
        "dovnutra3",
        "Cez objektív Mini 3",
        THROUGH,
    )),
    into_lens(opening(
        Drone::Mini4,
        "dovnutra4",
        "Cez objektív Mini 4 Pro",
        THROUGH,
    )),
    into_lens(opening(
        Drone::Mini5,
        "dovnutra5",
        "Cez objektív Mini 5 Pro",
        THROUGH,
    )),
    into_lens(opening(
        Drone::FimiMini,
        "dovnutra8mini",
        "Cez objektív Fimi Mini",
        THROUGH,
    )),
    into_lens(opening(
        Drone::FimiX8,
        "dovnutra8se",
        "Cez objektív Fimi X8 SE",
        THROUGH,
    )),
    closing(
        Drone::Any,
        "odlet",
        "Odlet",
        "Dron odlieta do diaľky, ostane po ňom svetielko.",
    ),
    closing(
        Drone::Any,
        "zotmenie",
        "Zotmenie",
        "Vrtule sa zastavia a svetlá zhasnú.",
    ),
    into_lens(closing(
        Drone::Mini3,
        "zobjektivu3",
        "Z objektívu Mini 3",
        OUT_OF,
    )),
    into_lens(closing(
        Drone::Mini4,
        "zobjektivu4",
        "Z objektívu Mini 4 Pro",
        OUT_OF,
    )),
    into_lens(closing(
        Drone::Mini5,
        "zobjektivu5",
        "Z objektívu Mini 5 Pro",
        OUT_OF,
    )),
    into_lens(closing(
        Drone::FimiMini,
        "zobjektivu8mini",
        "Z objektívu Fimi Mini",
        OUT_OF,
    )),
    into_lens(closing(
        Drone::FimiX8,
        "zobjektivu8se",
        "Z objektívu Fimi X8 SE",
        OUT_OF,
    )),
    closing(Drone::Mini3, "kufrik3", "Kufrík Mini 3", INTO_CASE),
    closing(Drone::Mini4, "kufrik4", "Kufrík Mini 4 Pro", INTO_CASE),
    closing(Drone::Mini5, "kufrik5", "Kufrík Mini 5 Pro", INTO_CASE),
    closing(
        Drone::FimiMini,
        "kufrik8mini",
        "Kufrík Fimi Mini",
        INTO_CASE,
    ),
    closing(Drone::FimiX8, "kufrik8se", "Kufrík Fimi X8 SE", INTO_CASE),
    closing(Drone::Mini3, "pristatie3", "Pristátie Mini 3", LANDS),
    closing(Drone::Mini4, "pristatie4", "Pristátie Mini 4 Pro", LANDS),
    closing(Drone::Mini5, "pristatie5", "Pristátie Mini 5 Pro", LANDS),
    closing(
        Drone::FimiMini,
        "pristatie8mini",
        "Pristátie Fimi Mini",
        LANDS,
    ),
    closing(Drone::FimiX8, "pristatie8se", "Pristátie Fimi X8 SE", LANDS),
    closing(Drone::Mini3, "dozapadu3", "Do západu Mini 3", TO_THE_SUN),
    closing(
        Drone::Mini4,
        "dozapadu4",
        "Do západu Mini 4 Pro",
        TO_THE_SUN,
    ),
    closing(
        Drone::Mini5,
        "dozapadu5",
        "Do západu Mini 5 Pro",
        TO_THE_SUN,
    ),
    closing(
        Drone::FimiMini,
        "dozapadu8mini",
        "Do západu Fimi Mini",
        TO_THE_SUN,
    ),
    closing(
        Drone::FimiX8,
        "dozapadu8se",
        "Do západu Fimi X8 SE",
        TO_THE_SUN,
    ),
];

#[derive(Deserialize)]
struct Facts {
    bytes: u64,
    sha256: String,
}

/// Every video there is, written by `scripts/intros.py`.
static FILES: LazyLock<Vec<ReadyFile>> = LazyLock::new(|| {
    let list: BTreeMap<String, BTreeMap<Quality, Facts>> =
        serde_json::from_str(include_str!("../intros/files.json")).unwrap_or_default();
    let mut list = list;
    INTROS
        .iter()
        .flat_map(|i| {
            let files = list.remove(i.id).unwrap_or_default();
            files.into_iter().map(|(quality, facts)| ReadyFile {
                id: i.id,
                drone: i.drone,
                quality,
                bytes: facts.bytes,
                sum: facts.sha256,
            })
        })
        .collect()
});

/// Every video this program knows.
pub fn ready_files() -> &'static [ReadyFile] {
    &FILES
}

/// Those that can be fetched: the biggest one of each. Films in every size are
/// made from it, so a smaller one is of use only as long as there is no other.
pub fn offered_files() -> impl Iterator<Item = &'static ReadyFile> {
    FILES.iter().filter(|file| {
        FILES
            .iter()
            .all(|f| f.id != file.id || f.quality <= file.quality)
    })
}

/// `svetlo@4k` is one certain size of `svetlo`.
pub(crate) fn id_and_quality(name: &str) -> (&str, Option<Quality>) {
    for quality in [Quality::K2, Quality::K4] {
        let end = quality.word();
        if let Some((id, asked)) = name.rsplit_once('@')
            && asked.eq_ignore_ascii_case(end)
        {
            return (id, Some(quality));
        }
    }
    (name, None)
}

pub(crate) fn is_built_in(id: &str) -> bool {
    INTROS.iter().any(|i| i.id == id)
}

pub(crate) fn drone_of(id: &str) -> Option<Drone> {
    INTROS.iter().find(|i| i.id == id).map(|i| i.drone)
}

impl Studio {
    pub fn ready_path(&self, file: &ReadyFile) -> PathBuf {
        self.places.ready.join(file.file_name())
    }

    /// Whether this version of the video is on this computer. Its sum was
    /// checked when it came.
    pub fn ready_here(&self, file: &ReadyFile) -> bool {
        has_size(&self.ready_path(file), file.bytes)
    }

    /// The bigger one of those that are here, or the one that is asked for.
    pub(crate) fn ready_file(
        &self,
        id: &str,
        asked: Option<Quality>,
    ) -> Option<&'static ReadyFile> {
        ready_files()
            .iter()
            .filter(|f| f.id == id && asked.is_none_or(|q| q == f.quality) && self.ready_here(f))
            .max_by_key(|f| f.quality)
    }

    /// The built-in ones, with the video that is used when nothing else is said.
    /// One whose video is not made yet is left out.
    pub(crate) fn built_in(&self) -> impl Iterator<Item = Intro> {
        let made = |i: &&BuiltIn| ready_files().iter().any(|f| f.id == i.id);
        INTROS.iter().filter(made).map(|i| Intro {
            id: i.id.into(),
            name: i.name.into(),
            about: i.about.into(),
            role: i.role,
            into_film: i.into_film,
            // They suit every film because nothing is written in them.
            title: None,
            source: self
                .ready_file(i.id, None)
                .map_or(Source::Away, Source::Ready),
        })
    }

    /// Delete the videos of a built-in opening from this computer, in one size
    /// or in both. Films that use it keep their own copy.
    pub fn remove_ready(&self, id: &str, only: Option<Quality>) -> Result<(), IntroTrouble> {
        if !is_built_in(id) {
            return Err(IntroTrouble::Unknown);
        }
        for file in ready_files().iter().filter(|f| f.id == id) {
            if only.is_some_and(|q| q != file.quality) {
                continue;
            }
            match std::fs::remove_file(self.ready_path(file)) {
                Err(e) if e.kind() != std::io::ErrorKind::NotFound => {
                    return Err(IntroTrouble::Disk);
                }
                _ => {}
            }
        }
        Ok(())
    }
}

fn has_size(path: &Path, bytes: u64) -> bool {
    std::fs::metadata(path).is_ok_and(|m| m.is_file() && m.len() == bytes)
}

#[cfg(test)]
mod tests {
    use super::*;
    use aero_media::runner::quiet_command;

    fn sources() -> PathBuf {
        Path::new(env!("CARGO_MANIFEST_DIR")).join("intros")
    }

    #[test]
    fn every_opening_has_its_files_and_every_file_its_opening() {
        let list: BTreeMap<String, serde_json::Value> =
            serde_json::from_str(include_str!("../intros/files.json")).unwrap();
        for id in list.keys() {
            assert!(is_built_in(id), "{id} is in files.json only");
        }
        for small in ready_files().iter().filter(|f| f.quality == Quality::K2) {
            assert!(
                has_size(&sources().join(small.file_name()), small.bytes),
                "run python scripts/intros.py, {} is another one",
                small.id
            );
        }
        // All that are shown can be used in one size at least.
        for id in list.keys() {
            assert!(ready_files().iter().any(|f| f.id == id), "{id} has no file");
        }
        let mut names: Vec<String> = ready_files()
            .iter()
            .map(ReadyFile::published_name)
            .collect();
        assert!(ready_files().iter().all(|f| {
            f.sum.len() == 64 && f.sum.bytes().all(|b| b.is_ascii_hexdigit()) && f.bytes < 100 << 20
        }));
        names.sort_unstable();
        names.dedup();
        assert_eq!(names.len(), ready_files().len());
    }

    #[test]
    fn one_video_of_each_opening_is_offered_and_it_is_the_biggest() {
        let offered: Vec<&str> = offered_files().map(|f| f.id).collect();
        let mut ids: Vec<&str> = ready_files().iter().map(|f| f.id).collect();
        ids.dedup();
        assert_eq!(offered, ids);
        assert!(offered_files().all(|o| {
            ready_files()
                .iter()
                .all(|f| f.id != o.id || f.quality <= o.quality)
        }));
    }

    #[test]
    fn the_installer_says_how_much_there_is_for_each_drone() {
        let said = include_str!("../../../apps/desktop/installer/sizes.nsh");
        let mut all: BTreeMap<String, (usize, u64)> = BTreeMap::new();
        for file in offered_files() {
            let drone = serde_json::to_value(file.drone).unwrap();
            let sum = all.entry(drone.as_str().unwrap().to_owned()).or_default();
            *sum = (sum.0 + 1, sum.1 + file.bytes);
        }
        assert_eq!(said.matches("!define").count(), all.len());
        for (drone, (count, bytes)) in all {
            let start = format!("!define INTROS_{drone} \"{count} vide");
            let end = format!(", {} MB\"", (bytes + 500_000) / 1_000_000);
            assert!(
                said.lines()
                    .any(|l| l.starts_with(&start) && l.ends_with(&end)),
                "run python scripts/intros.py: {start} {end}"
            );
        }
    }

    #[test]
    fn a_size_is_asked_for_after_the_name() {
        assert_eq!(id_and_quality("svetlo"), ("svetlo", None));
        assert_eq!(id_and_quality("svetlo@4k"), ("svetlo", Some(Quality::K4)));
        assert_eq!(id_and_quality("own1@2K"), ("own1", Some(Quality::K2)));
        assert_eq!(id_and_quality("svetlo@8k"), ("svetlo@8k", None));
    }

    /// Mean brightness of the first and of the last frame, 0 to 255.
    fn edges_of(path: &Path) -> (u64, u64) {
        let mut command = quiet_command(aero_media::tools::ffmpeg());
        command.args(["-v", "error", "-i"]).arg(path);
        command.args(["-vf", "scale=32:18,format=gray", "-f", "rawvideo", "-"]);
        let pixels = command.output().unwrap().stdout;
        let mean = |frame: &[u8]| frame.iter().map(|p| u64::from(*p)).sum::<u64>() / 576;
        (mean(&pixels[..576]), mean(&pixels[pixels.len() - 576..]))
    }

    #[test]
    fn every_opening_is_dark_at_its_edges_and_has_sound_and_pictures() {
        let shown =
            Path::new(env!("CARGO_MANIFEST_DIR")).join("../../apps/desktop/ui/public/intros");
        for intro in &INTROS {
            if !ready_files().iter().any(|f| f.id == intro.id) {
                continue;
            }
            for n in 0..4 {
                assert!(shown.join(format!("{}-{n}.jpg", intro.id)).is_file());
            }
            assert!(shown.join(format!("{}.mp4", intro.id)).is_file());
            if !aero_media::tools::are_there() {
                continue;
            }
            // The newer ones exist only in 4K, outside of the repository.
            let path = sources().join(format!("{}-2k.mp4", intro.id));
            if !path.is_file() {
                continue;
            }
            let facts = aero_media::import::probe_facts(&path).unwrap();
            assert_eq!(
                (facts.width, facts.height),
                Quality::K2.size(),
                "{}",
                intro.id
            );
            assert!(facts.has_audio, "{}", intro.id);
            let (first, last) = edges_of(&path);
            assert!(first < 6 && last < 6, "{} {first} {last}", intro.id);
        }
    }
}
