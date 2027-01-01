use aero_analysis::{
    AnalysisReport, REPORT_VERSION, SampleMetrics,
    motion::{CameraMotion, Track},
    shots::{Shot, ShotKind},
};
use aero_api::{EditRequest, MediaDescriptor, ProjectSession, Resolution, ShotNote, ShotRole};
use aero_core::{
    ids::{ClipId, MediaId, ProjectId},
    model::TransitionKind,
    sound::Accent,
    style::{ClipEffect, SpeedRamp, TitleDecor, TitlePosition, TitleStyle},
    time::{FrameRate, Rational32, SrcTime},
};
use aero_planner::{
    Beats, Effects, FilmApplyError, FilmError, FilmMusicChoice, FilmPlan, FilmRequest, FilmShot,
    Pace, Pick, SAME_PICTURE, Template, apply_film, film_shots, is_smooth, next_clip_id, plan_film,
    sound_of,
};
use aero_render::{OutputResolution, RenderGraph};

const HD: Resolution = Resolution {
    width: 1920,
    height: 1080,
};
const RATE: FrameRate = FrameRate::Fps29_97;

fn media(id: u64, (num, den): (i32, i32), frames: u64) -> MediaDescriptor {
    MediaDescriptor {
        id: MediaId(id),
        original_path: "original.mp4".into(),
        proxy_path: None,
        frame_rate: Rational32::new(num, den),
        time_base: Rational32::new(den, num),
        frame_count: frames,
        duration: SrcTime::new(frames as i64, Rational32::new(den, num)),
        resolution: HD,
        has_audio: false,
        dji_summary: None,
        filmed_on: None,
        srt_path: None,
        role: Default::default(),
    }
}

/// A picture unlike the others: bright cells in a pattern that depends on `n`.
fn picture(n: u64) -> String {
    let mut state = n.wrapping_mul(0x9E37_79B9_7F4A_7C15) | 1;
    (0..144)
        .map(|_| {
            state ^= state << 13;
            state ^= state >> 7;
            state ^= state << 17;
            format!("{:02x}", state % 256)
        })
        .collect()
}

const KINDS: [ShotKind; 5] = [
    ShotKind::Still,
    ShotKind::Forward,
    ShotKind::PanLeft,
    ShotKind::PullOut,
    ShotKind::PushIn,
];

/// `videos` recordings with six shots of ten seconds each.
fn footage(videos: u64) -> (Vec<MediaDescriptor>, Vec<(MediaId, AnalysisReport)>) {
    let clips: Vec<_> = (1..=videos)
        .map(|id| media(id, (30_000, 1001), 1800))
        .collect();
    let reports = clips
        .iter()
        .map(|m| {
            let shots = (0..6u64)
                .map(|n| Shot {
                    source_in_frame: n * 300,
                    source_out_frame: (n + 1) * 300,
                    kind: KINDS[((m.id.0 + n) % 5) as usize],
                    speed: if (m.id.0 + n).is_multiple_of(5) {
                        10
                    } else {
                        600
                    },
                    score: 900 - (n * 40) as u16,
                    issues: vec![],
                    light: 60 + ((m.id.0 * 37 + n * 53) % 140) as u8,
                    warmth: ((m.id.0 * 13 + n * 17) % 40) as i16 - 20,
                    green: ((m.id.0 * 7 + n * 11) % 36) as i16 - 6,
                    key_frame: n * 300 + 150,
                    fingerprint: picture(m.id.0 * 100 + n),
                })
                .collect();
            let report = AnalysisReport {
                version: REPORT_VERSION,
                frame_rate: aero_analysis::FrameRate::new(30_000, 1001).unwrap(),
                frame_count: 1800,
                samples: vec![],
                shots,
                candidates: vec![],
            };
            (m.id, report)
        })
        .collect();
    (clips, reports)
}

fn session(clips: &[MediaDescriptor]) -> ProjectSession {
    let mut s = ProjectSession::new(ProjectId(1), RATE, HD);
    for m in clips {
        s.register_media(m.clone()).unwrap();
    }
    s
}

fn template(id: &str) -> Template {
    Template::bundled()
        .into_iter()
        .find(|t| t.id == id)
        .unwrap()
}

fn request(id: &str, seconds: u32) -> FilmRequest {
    FilmRequest {
        template: template(id),
        seconds: Some(seconds),
        rate: RATE,
        seed: 7,
        first_clip_id: ClipId(1),
        picks: vec![],
        title: String::new(),
        subtitle: String::new(),
        sign_off: String::new(),
        music: None,
    }
}

/// 100 beats per minute, bars from the second beat, the high point at beat 65.
fn music() -> FilmMusicChoice {
    FilmMusicChoice {
        file: "song.mp3".into(),
        volume_db_tenths: -60,
        beats: Beats {
            at_ms: (0..200).map(|b| 200 + b * 600).collect(),
            first_bar: 1,
            peak_ms: 200 + 65 * 600,
            energy: vec![],
        },
    }
}

#[allow(clippy::float_arithmetic, reason = "compared with a tolerance")]
fn seconds(frames: u64) -> f64 {
    frames as f64 * 1001.0 / 30_000.0
}

fn check_clips(plan: &FilmPlan, shots: &[FilmShot]) {
    for clip in &plan.clips {
        let shot = shots.iter().find(|s| s.id == clip.shot).unwrap();
        let end = clip.in_frame + clip.frames * u64::from(clip.speed_pct) / 100;
        assert!(
            clip.in_frame >= shot.in_frame && end <= shot.out_frame,
            "{} leaves its shot: {}..{end} of {}..{}",
            clip.shot,
            clip.in_frame,
            shot.in_frame,
            shot.out_frame
        );
        assert!(clip.transition_frames * 2 <= clip.frames);
    }
    assert_eq!(plan.clips[0].transition_frames, 0);
}

#[test]
fn every_template_makes_a_film_that_can_be_rendered_and_undone() {
    let (clips, reports) = footage(8);
    let shots = film_shots(&clips, &reports, &[]);
    assert_eq!(shots.len(), 48);
    assert_eq!(shots[7].id, "S2-02");
    for template in Template::bundled() {
        for (length, tune) in [(20, None), (45, Some(music())), (90, Some(music()))] {
            let mut request = request(&template.id, length);
            request.title = "Pod Tatrami".into();
            request.music = tune;
            let plan = plan_film(&request, &shots).unwrap();
            let name = format!("{} {length}", template.id);
            check_clips(&plan, &shots);
            let off = (seconds(plan.frames) - f64::from(length)).abs();
            assert!(off < 1.6, "{name}: {} s", seconds(plan.frames));

            // No shot twice.
            let mut used: Vec<_> = plan.clips.iter().map(|c| &c.shot).collect();
            used.sort();
            used.dedup();
            // Pieces of one shot that jumps ahead follow each other.
            let pairs = plan.clips.windows(2);
            let jumps = pairs.filter(|p| p[0].shot == p[1].shot).count();
            assert_eq!(used.len() + jumps, plan.clips.len(), "{name}");
            assert!(jumps == 0 || template.id == "fpv", "{name}");

            let mut s = session(&clips);
            let before = s.revision_state().revision;
            let after = apply_film(&mut s, before, &plan).unwrap();
            assert_eq!(s.undo_depth(), 1, "{name}: one undo step");
            let graph = RenderGraph::from_session(
                &s,
                RATE,
                OutputResolution {
                    width: 1920,
                    height: 1080,
                },
            )
            .unwrap();
            assert_eq!(graph.total_frames, plan.frames, "{name}");
            assert_eq!(graph.titles.len(), 1);
            assert_eq!(graph.look, template.look);
            s.undo(after).unwrap();
            assert!(s.timeline_view().unwrap().clips.is_empty());
        }
    }
}

#[test]
fn the_same_request_gives_the_same_film_and_a_new_seed_another_one() {
    let (clips, reports) = footage(8);
    let shots = film_shots(&clips, &reports, &[]);
    let mut request = request("odhalenie", 45);
    let first = plan_film(&request, &shots).unwrap();
    assert_eq!(first, plan_film(&request, &shots).unwrap());
    request.seed = 8;
    assert_ne!(first.clips, plan_film(&request, &shots).unwrap().clips);
}

#[test]
fn cuts_fall_on_beats_and_the_peak_shot_on_the_high_point_of_the_music() {
    let (clips, reports) = footage(8);
    let shots = film_shots(&clips, &reports, &[]);
    let mut request = request("odhalenie", 45);
    request.music = Some(music());
    let plan = plan_film(&request, &shots).unwrap();
    let (file, start_ms, _) = plan.music.clone().unwrap();
    assert_eq!(file, "song.mp3");
    let mut at = 0;
    let mut peak = None;
    for clip in &plan.clips {
        let ms = f64::from(start_ms) + seconds(at + clip.change_frames()) * 1000.0;
        let off = (ms - 200.0).rem_euclid(600.0);
        assert!(
            off.min(600.0 - off) < 18.0,
            "cut at {ms} ms misses the beat"
        );
        if clip.act == "peak" && peak.is_none() {
            peak = Some(ms);
        }
        at += clip.frames;
    }
    let peak = peak.unwrap();
    assert!((peak - 39_200.0).abs() < 18.0, "peak shot at {peak} ms");
}

#[test]
fn the_directors_ratings_and_roles_decide() {
    let (clips, reports) = footage(8);
    let note = |shot: &FilmShot, rating, role| ShotNote {
        media_id: shot.media_id,
        source_in_frame: shot.in_frame,
        source_out_frame: shot.out_frame,
        rating,
        role,
        subject: "lake".into(),
        note: String::new(),
        moment: None,
    };
    let plain = film_shots(&clips, &reports, &[]);
    let notes = vec![
        note(&plain[11], 5, ShotRole::Hero),
        note(&plain[23], 5, ShotRole::Opening),
        note(&plain[35], 5, ShotRole::Closing),
        note(&plain[0], 5, ShotRole::Skip),
        note(&plain[6], 1, ShotRole::Build),
    ];
    let shots = film_shots(&clips, &reports, &notes);
    assert!(shots[11].note.is_some() && shots[12].note.is_none());
    let plan = plan_film(&request("odhalenie", 40), &shots).unwrap();
    assert_eq!(plan.clips[0].shot, shots[23].id);
    assert_eq!(plan.clips.last().unwrap().shot, shots[35].id);
    let peak = plan.clips.iter().find(|c| c.act == "peak").unwrap();
    assert_eq!(peak.shot, shots[11].id);
    for unwanted in [0, 6] {
        assert!(plan.clips.iter().all(|c| c.shot != shots[unwanted].id));
    }
}

#[test]
fn chosen_shots_keep_their_order_length_and_speed() {
    let (clips, reports) = footage(4);
    let shots = film_shots(&clips, &reports, &[]);
    let pick = |shot: &str, milliseconds, speed_pct| Pick {
        shot: shot.into(),
        milliseconds,
        speed_pct,
    };
    let mut request = request("cisty-strih", 20);
    request.seconds = None;
    request.picks = vec![
        pick("S3-02", Some(4000), None),
        pick("s1-04", Some(2000), Some(200)),
        pick("S2-01", Some(60_000), Some(50)),
    ];
    let plan = plan_film(&request, &shots).unwrap();
    let ids: Vec<_> = plan.clips.iter().map(|c| c.shot.as_str()).collect();
    assert_eq!(ids, ["S3-02", "S1-04", "S2-01"]);
    assert!((seconds(plan.clips[0].frames) - 4.0).abs() < 0.4);
    assert_eq!(plan.clips[1].speed_pct, 200);
    // 30 fps footage cannot be slowed down, and the shot has only ten seconds.
    assert_eq!(plan.clips[2].speed_pct, 100);
    assert_eq!(plan.remarks.len(), 2, "{:?}", plan.remarks);
    check_clips(&plan, &shots);

    request.picks = vec![pick("S9-01", None, None)];
    assert_eq!(
        plan_film(&request, &shots),
        Err(FilmError::UnknownShot("S9-01".into()))
    );
    request.picks = vec![pick("S1-01", None, None), pick("S1-01", None, None)];
    assert_eq!(
        plan_film(&request, &shots),
        Err(FilmError::ChosenTwice("S1-01".into()))
    );
}

#[test]
fn a_new_film_replaces_the_generated_one_but_never_a_persons_work() {
    let (clips, reports) = footage(6);
    let shots = film_shots(&clips, &reports, &[]);
    let mut s = session(&clips);
    let mut request = request("energia", 30);
    request.title = "Prvý".into();
    request.music = Some(music());
    let plan = plan_film(&request, &shots).unwrap();
    let rev = s.revision_state().revision;
    let rev = apply_film(&mut s, rev, &plan).unwrap();

    request.first_clip_id = next_clip_id(&s).unwrap();
    request.template = template("pokojna-krajina");
    request.title = "Druhý".into();
    let second = plan_film(&request, &shots).unwrap();
    let rev = apply_film(&mut s, rev, &second).unwrap();
    let view = s.timeline_view().unwrap();
    assert_eq!(view.clips.len(), second.clips.len());
    assert_eq!(view.titles.len(), 1);
    assert_eq!(view.titles[0].text, "Druhý");

    let first = view.clips[0].clip_id;
    let rev = s
        .apply(
            rev,
            EditRequest::SetSpeed {
                clip_id: first,
                speed_pct: 110,
            },
        )
        .unwrap();
    request.first_clip_id = next_clip_id(&s).unwrap();
    let third = plan_film(&request, &shots).unwrap();
    assert!(matches!(
        apply_film(&mut s, rev, &third),
        Err(FilmApplyError::Film(FilmError::Protected(1)))
    ));
    assert_eq!(s.revision_state().revision, rev);
}

#[test]
fn little_footage_makes_a_shorter_film_and_none_makes_an_error() {
    let (clips, reports) = footage(1);
    let shots = film_shots(&clips, &reports, &[]);
    let plan = plan_film(&request("zlata-hodina", 120), &shots).unwrap();
    assert!(plan.clips.len() <= 6 && seconds(plan.frames) <= 60.1);
    check_clips(&plan, &shots);
    assert_eq!(
        plan_film(&request("zlata-hodina", 30), &[]),
        Err(FilmError::NoShots)
    );
    assert_eq!(
        plan_film(&request("zlata-hodina", 4), &shots),
        Err(FilmError::BadLength(4))
    );
}

#[test]
fn a_second_take_of_the_same_view_is_left_out() {
    let (clips, mut reports) = footage(6);
    let same = reports[0].1.shots[0].fingerprint.clone();
    for (_, report) in &mut reports {
        report.shots[0].fingerprint.clone_from(&same);
        report.shots[0].score = 1000;
    }
    let shots = film_shots(&clips, &reports, &[]);
    let plan = plan_film(&request("cestovatelsky-dennik", 30), &shots).unwrap();
    let twins = plan
        .clips
        .iter()
        .filter(|c| {
            let shot = shots.iter().find(|s| s.id == c.shot).unwrap();
            aero_analysis::shots::likeness(&shot.fingerprint, &same) > SAME_PICTURE
        })
        .count();
    assert!(twins <= 1, "{twins} times the same picture");
}

#[test]
fn a_clip_avoids_the_moment_when_the_camera_jerks() {
    let (clips, mut reports) = footage(1);
    let calm = CameraMotion {
        pan: 300,
        ..CameraMotion::default()
    };
    // The first shot starts with two seconds of a whipped camera.
    reports[0].1.samples = (0..120)
        .map(|n| SampleMetrics {
            frame_index: n * 15,
            mean_luma: 120,
            clipped_per_mille: 0,
            sharpness: 900,
            motion: 10,
            warmth: 0,
            green: 0,
            track: if n < 4 { Track::Lost } else { Track::Ok(calm) },
            telemetry: None,
        })
        .collect();
    let shots = film_shots(&clips, &reports, &[]);
    let shot = &shots[0];
    // Eight of ten seconds are wanted; centred they would begin in the whip.
    let start = shot.best_start(240, 0, 60);
    assert!(start > 45, "{start}");
    assert_eq!(shot.rough_part(30, 270), Some((30, 60)));
    assert_eq!(shot.rough_part(u64::try_from(start).unwrap(), 300), None);
    // A calm shot keeps its clearest picture in the middle.
    assert_eq!(shots[1].best_start(120, 300, 480), 390);
}

#[test]
fn a_shot_is_left_when_its_subject_is_nearest() {
    let (clips, reports) = footage(1);
    let mut shot = film_shots(&clips, &reports, &[]).remove(0);
    (shot.in_frame, shot.out_frame, shot.key_frame) = (0, 300, 150);
    shot.moments.clear();
    // An approach to its end, a shot that pulls away from its start.
    shot.kind = ShotKind::PushIn;
    assert_eq!(shot.best_start(60, 0, 240), 240);
    shot.kind = ShotKind::PullOut;
    assert_eq!(shot.best_start(60, 0, 240), 0);
    shot.kind = ShotKind::Forward;
    assert_eq!(shot.best_start(60, 0, 240), 120);
    // Somebody saw when the car is nearest: a third of a second more, and cut.
    shot.note = Some(ShotNote {
        media_id: shot.media_id,
        source_in_frame: 0,
        source_out_frame: 300,
        rating: 4,
        role: ShotRole::Hero,
        subject: "car".into(),
        note: String::new(),
        moment: Some(200),
    });
    assert_eq!(shot.best_start(60, 0, 240), 200 + 9 - 60);
    shot.kind = ShotKind::PullOut;
    assert_eq!(shot.best_start(60, 0, 240), 200 - 9);
}

#[test]
fn a_film_can_be_calmer_faster_plainer_or_richer_than_its_template() {
    let (media, reports) = footage(8);
    let shots = film_shots(&media, &reports, &[]);
    let film = |id: &str, pace, effects| {
        let mut r = request(id, 40);
        r.template = r.template.tuned(pace, effects);
        r.template.check().unwrap();
        plan_film(&r, &shots).unwrap()
    };
    for t in Template::bundled() {
        let calm = film(&t.id, Pace::Calm, Effects::AsTemplate).clips.len();
        let usual = film(&t.id, Pace::AsTemplate, Effects::AsTemplate)
            .clips
            .len();
        let fast = film(&t.id, Pace::Fast, Effects::AsTemplate).clips.len();
        assert!(
            calm <= usual && usual <= fast,
            "{} {calm} {usual} {fast}",
            t.id
        );
        assert!(calm < fast, "{} {calm} {fast}", t.id);

        let plain = film(&t.id, Pace::AsTemplate, Effects::None);
        assert!(
            plain
                .clips
                .iter()
                .all(|c| c.transition_frames == 0 && c.speed_pct == 100),
            "{}",
            t.id
        );
        let soft = |plan: &FilmPlan| {
            plan.clips
                .iter()
                .filter(|c| c.transition_frames > 0)
                .count()
        };
        let rich = film(&t.id, Pace::AsTemplate, Effects::Many);
        assert!(
            soft(&rich) >= soft(&film(&t.id, Pace::AsTemplate, Effects::AsTemplate)),
            "{}",
            t.id
        );
        assert!(soft(&rich) > 0, "{}", t.id);
    }
}

#[test]
fn templates_bring_ramps_and_effects_where_the_footage_allows_them() {
    let (clips, reports) = footage(6);
    let shots = film_shots(&clips, &reports, &[]);
    let film = |id: &str, effects: Effects| {
        let mut request = request(id, 30);
        request.template = request.template.tuned(Pace::AsTemplate, effects);
        plan_film(&request, &shots).unwrap()
    };
    let fast = film("speed-ramp", Effects::AsTemplate);
    let ramped: Vec<_> = fast
        .clips
        .iter()
        .filter(|c| c.ramp == SpeedRamp::Dip)
        .collect();
    assert!(!ramped.is_empty());
    for clip in ramped {
        let slowest = clip.ramp.slowest_pct(clip.speed_pct);
        assert!(is_smooth(
            slowest,
            clip.rate,
            request("speed-ramp", 30).rate
        ));
    }
    let small = film("miniaturny-svet", Effects::AsTemplate);
    assert!(
        small
            .clips
            .iter()
            .all(|c| c.effect == ClipEffect::Miniature)
    );
    let plain = film("miniaturny-svet", Effects::None);
    assert!(plain.clips.iter().all(|c| c.effect == ClipEffect::None));
}

/// Mean difference between neighbours in light and colour.
fn jumps(plan: &FilmPlan, shots: &[FilmShot]) -> i64 {
    let find = |id: &str| shots.iter().find(|s| s.id == id).unwrap();
    let pairs = plan.clips.windows(2);
    let count = pairs.len() as i64;
    pairs
        .map(|w| find(&w[0].shot).contrast_to(find(&w[1].shot)))
        .sum::<i64>()
        / count
}

#[test]
fn a_day_without_a_name_is_a_small_caption() {
    let (clips, reports) = footage(8);
    let shots = film_shots(&clips, &reports, &[]);
    let mut wish = request("odhalenie", 20);
    wish.title = String::new();
    assert!(plan_film(&wish, &shots).unwrap().title.is_none());
    wish.subtitle = "12. apríla 2026".into();
    let alone = plan_film(&wish, &shots).unwrap().title.unwrap();
    assert_eq!(alone.text, "12. apríla 2026");
    assert_eq!(alone.design.style, TitleStyle::Caption);
    assert_eq!(alone.design.position, TitlePosition::LowerLeft);
    assert_eq!(alone.design.subtitle, "");
    wish.title = "Jar".into();
    let under = plan_film(&wish, &shots).unwrap().title.unwrap();
    assert_eq!(
        (under.text.as_str(), under.design.subtitle.as_str()),
        ("Jar", "12. apríla 2026")
    );
    // Drawn around it, the day goes where there is a place for it.
    wish.template = wish.template.with_decor(TitleDecor::Calendar);
    let drawn = plan_film(&wish, &shots).unwrap().title.unwrap();
    assert_eq!(drawn.design, TitleDecor::Calendar.design("12. apríla 2026"));
    assert_eq!(drawn.design.note, "12. apríla 2026");
    assert!(drawn.frames >= under.frames);
    // Without effects the style draws nothing, either.
    let quiet = template("letny-den").tuned(Pace::AsTemplate, Effects::None);
    assert_eq!(quiet.title.decor, TitleDecor::None);
}

#[test]
fn a_showreel_hits_by_contrast_and_holds_its_breath_before_a_drop() {
    let (clips, reports) = footage(8);
    let shots = film_shots(&clips, &reports, &[]);
    let mut wish = request("showreel", 45);
    wish.music = Some(music());
    wish.sign_off = "Moje lety".into();
    let plan = plan_film(&wish, &shots).unwrap();
    check_clips(&plan, &shots);
    assert!(plan.clips.iter().all(|c| c.transition_frames == 0));

    // Two drops: a bar of muffled music that ends exactly at a cut, with a
    // rise into it and a hit on it.
    assert_eq!(plan.muffled.len(), 2, "{:?}", plan.muffled);
    let mut at = 0u64;
    let cuts: Vec<(ClipId, u64)> = plan
        .clips
        .iter()
        .map(|c| {
            let here = at;
            at += c.frames;
            (c.clip_id, here * 1001 / 30)
        })
        .collect();
    for (from, to) in &plan.muffled {
        let (clip, _) = cuts
            .iter()
            .find(|(_, ms)| ms.abs_diff(u64::from(*to)) <= 2)
            .expect("the music comes back at a cut");
        assert!((1000..4000).contains(&(to - from)));
        let here: Vec<Accent> = plan
            .accents
            .iter()
            .filter(|a| a.clip_id == *clip)
            .map(|a| a.accent)
            .collect();
        assert!(here.contains(&Accent::Riser) && here.contains(&Accent::Impact));
    }
    let end = plan.sign_off.as_ref().unwrap();
    assert_eq!(end.at_frame + end.frames, plan.frames);
    assert!(end.at_frame > plan.frames - plan.clips.last().unwrap().frames);

    // A drop into quiet music would hit nothing, there the edit only knocks.
    let mut quiet = wish.clone();
    if let Some(m) = &mut quiet.music {
        m.beats.energy = (0..200).map(|b| if b < 65 { 80 } else { 900 }).collect();
    }
    let quiet = plan_film(&quiet, &shots).unwrap();
    assert_eq!(quiet.muffled.len(), 1, "{:?}", quiet.muffled);
    let first = quiet.accents.first().unwrap().accent;
    assert_eq!(first, Accent::Reverse);

    // The same footage flows in a calm film, which stays silent at its cuts.
    let calm = plan_film(&request("pokojna-krajina", 45), &shots).unwrap();
    assert!(calm.accents.is_empty() && calm.muffled.is_empty());
    let (hits, flows) = (jumps(&plan, &shots), jumps(&calm, &shots));
    assert!(hits > flows + 40, "{hits} and {flows}");

    // Nobody hears an edit that was asked to be plain.
    let mut plain = request("showreel", 45);
    plain.template = plain.template.tuned(Pace::AsTemplate, Effects::None);
    let plain = plan_film(&plain, &shots).unwrap();
    assert!(plain.accents.is_empty() && plain.muffled.is_empty());
}

#[test]
fn an_fpv_film_flies_goes_black_drops_and_jumps_ahead() {
    let (clips, mut reports) = footage(8);
    let mut calm = film_shots(&clips, &reports, &[]);
    for shot in reports.iter_mut().flat_map(|(_, r)| &mut r.shots) {
        shot.speed *= 3;
    }
    let shots = film_shots(&clips, &reports, &[]);
    let mut jumped = 0;
    for seed in 0..6 {
        let mut wish = request("fpv", 75);
        wish.seed = seed;
        wish.music = Some(music());
        wish.title = "Let".into();
        let plan = plan_film(&wish, &shots).unwrap();
        check_clips(&plan, &shots);
        assert!(plan.clips.iter().all(|c| c.transition_frames == 0));
        // One flight with the name over it, black at its end, then the drop.
        let (flight, drop) = (&plan.clips[0], &plan.clips[1]);
        assert_eq!((flight.act.as_str(), drop.act.as_str()), ("flight", "drop"));
        assert!(flight.frames > 3 * drop.frames, "{}", flight.frames);
        assert_eq!(flight.effect, ClipEffect::Blackout);
        let (from, to) = flight.effect_part.unwrap();
        assert_eq!(to, flight.frames);
        assert!((18..=20).contains(&(to - from)), "{}", to - from);
        let title = plan.title.as_ref().unwrap();
        assert!(title.at_frame + title.frames <= from);
        let black = plan.clips.iter().filter(|c| c.effect != ClipEffect::None);
        assert_eq!(black.count(), 1);

        // The ids stay different and a shot that jumps goes only ahead.
        let ids: std::collections::BTreeSet<ClipId> =
            plan.clips.iter().map(|c| c.clip_id).collect();
        assert_eq!(ids.len(), plan.clips.len());
        assert!(!ids.contains(&title.clip_id));
        for pair in plan.clips.windows(2) {
            if pair[0].shot == pair[1].shot {
                jumped += 1;
                let end = pair[0].in_frame + pair[0].frames * u64::from(pair[0].speed_pct) / 100;
                assert!(pair[1].in_frame >= end + 20, "{pair:?}");
                assert_eq!(pair[0].act, "ride");
            }
        }
        let mut s = session(&clips);
        let before = s.revision_state().revision;
        apply_film(&mut s, before, &plan).unwrap();
        let kept = s.timeline_view().unwrap();
        assert!(kept.clips[0].effect_range.is_some());
    }
    assert!(jumped >= 4, "{jumped}");
    // In a slow flight a jump would look like a fault of the video.
    calm.iter_mut().for_each(|s| s.speed = s.speed.min(300));
    let plan = plan_film(&request("fpv", 75), &calm).unwrap();
    assert!(plan.clips.windows(2).all(|p| p[0].shot != p[1].shot));

    // Music made for the film: the first picture after the black comes with the
    // drop, a bar sooner or later too, however long the shots are.
    for (seconds, drop_ms) in [(60, 8_000), (60, 10_400), (75, 12_800), (90, 14_000)] {
        for seed in 0..4 {
            let mut wish = request("fpv", seconds);
            wish.seed = seed;
            let mut made = music();
            made.beats.peak_ms = drop_ms;
            wish.music = Some(made);
            // The same when somebody chose the shots.
            if seed % 2 == 1 {
                wish.picks = (shots.iter().step_by(3).take(14))
                    .map(|s| Pick {
                        shot: s.id.clone(),
                        milliseconds: None,
                        speed_pct: None,
                    })
                    .collect();
            }
            let plan = plan_film(&wish, &shots).unwrap();
            let (_, start, _) = plan.music.clone().unwrap();
            let cut_ms = start + u32::try_from(plan.clips[0].frames * 1001 / 30).unwrap();
            assert!(
                cut_ms.abs_diff(drop_ms) <= 40,
                "{seconds} s: {cut_ms} for {drop_ms}"
            );
        }
    }

    let mut plain = request("fpv", 75);
    plain.template = plain.template.tuned(Pace::AsTemplate, Effects::None);
    let plain = plan_film(&plain, &shots).unwrap();
    assert!(plain.clips.iter().all(|c| c.effect == ClipEffect::None));
    assert!(plain.clips.windows(2).all(|p| p[0].shot != p[1].shot));
}

#[test]
fn moving_transitions_are_heard_and_soft_ones_are_not() {
    use aero_core::model::TransitionKind as T;
    assert_eq!(sound_of(T::WhipLeft), Some(Accent::Whoosh));
    assert_eq!(sound_of(T::LightLeak), Some(Accent::Shimmer));
    assert_eq!(sound_of(T::Fade), None);
    let (clips, reports) = footage(8);
    let shots = film_shots(&clips, &reports, &[]);
    let plan = plan_film(&request("speed-ramp", 60), &shots).unwrap();
    for (clip, before) in plan.clips.iter().skip(1).zip(&plan.clips) {
        let heard = plan.accents.iter().any(|a| a.clip_id == clip.clip_id);
        let wanted = clip.transition_frames > 0 && sound_of(clip.transition).is_some();
        assert!(heard || !wanted, "{} after {}", clip.shot, before.shot);
    }
}

#[test]
fn templates_are_checked() {
    let good = serde_json::to_value(template("energia")).unwrap();
    let with = |key: &str, value: serde_json::Value| {
        let mut changed = good.clone();
        changed[key] = value;
        Template::from_json(&changed.to_string())
    };
    assert_eq!(
        Template::from_json(&good.to_string()).unwrap(),
        template("energia")
    );
    for (key, value) in [
        ("id", serde_json::json!("../x")),
        ("name", serde_json::json!("")),
        ("mood", serde_json::json!("loud")),
        ("tempo", serde_json::json!([10, 20])),
        ("grain", serde_json::json!(101)),
        ("acts", serde_json::json!([])),
        ("look", serde_json::json!("lut3d=x.cube")),
        ("filter", serde_json::json!("x")),
    ] {
        assert!(with(key, value).is_err(), "{key}");
    }
}

/// How much shot lengths differ from their average, in percent of it.
fn variety(plan: &FilmPlan) -> u64 {
    let count = plan.clips.len() as u64;
    let off: u64 = plan
        .clips
        .iter()
        .map(|c| (c.frames * count).abs_diff(plan.frames))
        .sum();
    off * 100 / (plan.frames * count)
}

#[test]
fn shots_are_never_equally_long() {
    let (clips, reports) = footage(8);
    let shots = film_shots(&clips, &reports, &[]);
    for template in Template::bundled() {
        for (length, tune) in [(45, Some(music())), (90, None)] {
            let mut wish = request(&template.id, length);
            wish.music = tune;
            let plan = plan_film(&wish, &shots).unwrap();
            let found = variety(&plan);
            // A film of a few long views has less room for it.
            let least = if template.id == "velke-vyhlady" {
                15
            } else {
                28
            };
            assert!(found >= least, "{} {length}: {found}", template.id);

            // The same when a director chooses the shots and not their lengths.
            wish.picks = shots
                .iter()
                .step_by(3)
                .map(|s| Pick {
                    shot: s.id.clone(),
                    milliseconds: None,
                    speed_pct: None,
                })
                .collect();
            let chosen = plan_film(&wish, &shots).unwrap();
            assert_eq!(chosen.clips.len(), wish.picks.len());
            let found = variety(&chosen);
            assert!(found >= 28, "{} {length} chosen: {found}", template.id);
        }
    }
}

#[test]
fn a_lively_film_has_moments_where_the_edit_does_something() {
    let (clips, reports) = footage(8);
    let shots = film_shots(&clips, &reports, &[]);
    let mut wish = request("energia", 60);
    wish.music = Some(music());
    let plan = plan_film(&wish, &shots).unwrap();
    check_clips(&plan, &shots);
    // Some shots race and slow down on their subject.
    assert!(plan.clips.iter().any(|c| c.ramp == SpeedRamp::Dip));
    // A transition is over the beat, and its sound is heard there.
    let rushing = plan
        .clips
        .iter()
        .find(|c| c.transition_frames > 0 && sound_of(c.transition).is_some())
        .unwrap();
    let heard = plan
        .accents
        .iter()
        .find(|a| a.clip_id == rushing.clip_id)
        .unwrap();
    let late = i64::try_from(rushing.change_frames() * 1001 / 30).unwrap();
    assert!((i64::from(heard.offset_ms) - late).abs() <= 1);

    // Nothing of that when the person wants a plain film.
    wish.template = wish.template.tuned(Pace::AsTemplate, Effects::None);
    let plain = plan_film(&wish, &shots).unwrap();
    assert!(plain.clips.iter().all(|c| {
        c.ramp == SpeedRamp::None && c.effect == ClipEffect::None && c.transition_frames == 0
    }));
}

#[test]
fn fast_films_rest_between_their_runs_and_never_jolt() {
    let (clips, reports) = footage(8);
    let shots = film_shots(&clips, &reports, &[]);
    for template in Template::bundled() {
        for effects in [Effects::AsTemplate, Effects::Many] {
            for tune in [Some(music()), None] {
                let mut wish = request(&template.id, 60);
                wish.template = template.clone().tuned(Pace::AsTemplate, effects);
                wish.music = tune;
                let plan = plan_film(&wish, &shots).unwrap();
                check_clips(&plan, &shots);
                assert!(plan.clips.iter().all(|c| !c.effect.jolts()));
                let inside = &plan.clips[1..plan.clips.len() - 1];
                let calm = inside
                    .iter()
                    .filter(|c| c.speed_pct <= 100 && c.ramp == SpeedRamp::None)
                    .filter(|c| c.frames >= 75);
                assert!(
                    calm.count() >= usize::from(template.rests / 2),
                    "{} {effects:?}",
                    template.id
                );
            }
        }
    }
}

#[test]
fn a_film_never_reaches_behind_the_written_length_of_a_video() {
    // Real recordings of one drone end seven ticks before their last frame does.
    let (mut clips, reports) = footage(3);
    for video in &mut clips {
        video.time_base = Rational32::new(1, 30_000);
        video.duration = SrcTime::new(1800 * 1001 - 7, video.time_base);
        assert_eq!(video.whole_frames(), 1799);
    }
    assert_eq!(footage(1).0[0].whole_frames(), 1800);
    let shots = film_shots(&clips, &reports, &[]);
    let mut wish = request("cisty-strih", 20);
    wish.seconds = None;
    // The last ten seconds of a video, wanted whole.
    wish.picks = vec![Pick {
        shot: "S2-06".into(),
        milliseconds: Some(20_000),
        speed_pct: None,
    }];
    let plan = plan_film(&wish, &shots).unwrap();
    let mut s = session(&clips);
    let before = s.revision_state().revision;
    apply_film(&mut s, before, &plan).unwrap();
}

/// A style learnt from films somebody cut by hand.
#[test]
fn a_learnt_style_keeps_the_run_of_lengths_and_the_shares_of_transitions() {
    use TransitionKind::{Dissolve, ZoomPunch};
    let (media, reports) = footage(30);
    let shots = film_shots(&media, &reports, &[]);
    for seed in 0..6 {
        let mut wanted = request("pokojna-krajina", 120);
        wanted.seed = seed;
        wanted.template.blend_ms = Some(1000);
        for act in &mut wanted.template.acts {
            act.phrases = vec![vec![16, 4, 8], vec![6, 12, 4]];
            act.hard_cuts = 0;
            act.transitions = vec![Dissolve, Dissolve, Dissolve, ZoomPunch];
        }
        let plan = plan_film(&wanted, &shots).unwrap();
        let joins: Vec<TransitionKind> = plan
            .clips
            .iter()
            .filter(|c| c.transition_frames > 0)
            .map(|c| c.transition)
            .collect();
        let quick = joins.iter().filter(|k| **k == ZoomPunch).count();
        assert!(joins.len() > 12, "{joins:?}");
        assert!(quick.abs_diff(joins.len() / 4) <= 1, "{joins:?}");
        let blends = plan.clips.iter().filter(|c| c.transition == Dissolve);
        let longest = blends.map(|c| c.transition_frames).max().unwrap();
        assert!((28..=31).contains(&longest), "{longest}");
        let mut lengths: Vec<u64> = plan.clips.iter().map(|c| c.frames).collect();
        lengths.sort_unstable();
        assert!(lengths[0] * 2 < lengths[lengths.len() - 1], "{lengths:?}");
        // Learnt from films of eight minutes, its shots are shorter here.
        wanted.template.model_seconds = Some(480);
        let shorter = plan_film(&wanted, &shots).unwrap();
        let (more, less) = (shorter.clips.len(), plan.clips.len());
        // Not twice as many: what would be too short to see is joined.
        assert!(more * 10 > less * 12, "{more} {less}");
    }
}
