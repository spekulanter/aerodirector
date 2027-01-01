//! Creative look: model default, command, undo/redo, snapshot round trip.

use aero_core::command::Command;
use aero_core::history::Branch;
use aero_core::ids::{DraftId, ProjectId};
use aero_core::model::{CreativeLook, MediaRegistry, Project};
use aero_core::snapshot::{canonical_bytes, from_canonical_bytes};
use aero_core::time::FrameRate;

fn project() -> Project {
    Project::new_mvp(ProjectId(1), FrameRate::Fps29_97)
}

fn set_look(branch: &mut Branch, media: &MediaRegistry, look: CreativeLook) {
    let mut draft = branch.create_draft(DraftId(99));
    draft
        .apply(draft.head(), vec![Command::SetLook { look }], media)
        .unwrap();
    branch.accept(&draft, media).unwrap();
}

#[test]
fn new_project_has_no_look_and_no_filter() {
    let p = project();
    assert_eq!(p.look, CreativeLook::None);
    assert_eq!(CreativeLook::None.video_filter(), None);
    assert!(CreativeLook::WarmCinematic.video_filter().is_some());
}

#[test]
fn every_look_has_a_fixed_filter_and_a_stable_name() {
    let looks = [
        (CreativeLook::WarmCinematic, "warm_cinematic"),
        (CreativeLook::NaturalPop, "natural_pop"),
        (CreativeLook::Vivid, "vivid"),
        (CreativeLook::CoolTeal, "cool_teal"),
        (CreativeLook::OrangeTeal, "orange_teal"),
        (CreativeLook::GoldenHour, "golden_hour"),
        (CreativeLook::Moody, "moody"),
        (CreativeLook::Faded, "faded"),
        (CreativeLook::BlackWhite, "black_white"),
    ];
    for (look, name) in looks {
        assert!(look.video_filter().is_some(), "{name}");
        assert_eq!(serde_json::to_string(&look).unwrap(), format!("\"{name}\""));
    }
    assert!(serde_json::from_str::<CreativeLook>("\"eq=1\"").is_err());
}

#[test]
fn set_look_undo_redo() {
    let media = MediaRegistry::default();
    let mut branch = Branch::new(project(), &media).unwrap();
    set_look(&mut branch, &media, CreativeLook::WarmCinematic);
    assert_eq!(branch.project().look, CreativeLook::WarmCinematic);
    branch.undo(&media).unwrap();
    assert_eq!(branch.project().look, CreativeLook::None);
    branch.redo(&media).unwrap();
    assert_eq!(branch.project().look, CreativeLook::WarmCinematic);
}

#[test]
fn setting_the_same_look_is_no_change() {
    let media = MediaRegistry::default();
    let branch = Branch::new(project(), &media).unwrap();
    let mut draft = branch.create_draft(DraftId(99));
    let result = draft.apply(
        draft.head(),
        vec![Command::SetLook {
            look: CreativeLook::None,
        }],
        &media,
    );
    assert!(result.is_err(), "no-op look change must be rejected");
}

#[test]
fn snapshot_round_trip_preserves_look_and_default_is_omitted() {
    let mut p = project();
    p.look = CreativeLook::WarmCinematic;
    assert_eq!(from_canonical_bytes(&canonical_bytes(&p)).unwrap(), p);

    let plain = project();
    let text = String::from_utf8(canonical_bytes(&plain)).unwrap();
    assert!(!text.contains("look"), "default look is not serialised");
}
