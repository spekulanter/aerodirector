//! Retry behavior is tested without a dedup ledger or a fake persistence claim.
use aero_core::command::{Command, Edge};
use aero_core::history::Rev;
use aero_core::ids::*;
use aero_core::model::ClipContent;
use aero_core::receipts::*;
use aero_core::snapshot::SnapshotHash;
use aero_core::time::{SeqRange, SeqTime};
use proptest::prelude::*;

fn key() -> RequestId {
    RequestId::new("request-1").unwrap()
}
fn scope() -> Namespace {
    Namespace::Task {
        project: ProjectId(1),
        grant: GrantId(2),
        task: TaskId(3),
    }
}
fn edit_at(rev: u64) -> Request {
    Request::timeline_apply(
        scope(),
        key(),
        DraftId(4),
        Rev(rev),
        vec![Command::RemoveClip { clip: ClipId(5) }],
    )
    .unwrap()
}
fn saved(request: Request) -> Receipt {
    Receipt::new(
        request,
        SavedEffect::DraftEdited {
            draft: DraftId(4),
            rev: Rev(8),
            transaction: TransactionId(6),
            snapshot_hash: SnapshotHash([7; 32]),
        },
    )
    .unwrap()
}
fn bootstrap() -> Request {
    Request::task_start(ProjectId(1), GrantId(2), key(), None, None).unwrap()
}

#[test]
fn request_ids_have_exact_unicode_identity_and_validated_deserialization() {
    for (id, error) in [
        ("".to_owned(), ReceiptError::EmptyRequestId),
        ("a".repeat(65), ReceiptError::LongRequestId),
        ("hi\n".to_owned(), ReceiptError::ControlRequestId),
        ("hi\u{85}".to_owned(), ReceiptError::ControlRequestId),
        ("a\u{200B}b".to_owned(), ReceiptError::ControlRequestId),
        ("a\u{200F}".to_owned(), ReceiptError::ControlRequestId),
        ("a\u{202E}b".to_owned(), ReceiptError::ControlRequestId),
        ("a\u{2066}b".to_owned(), ReceiptError::ControlRequestId),
        ("a\u{2069}".to_owned(), ReceiptError::ControlRequestId),
        ("\u{FEFF}a".to_owned(), ReceiptError::ControlRequestId),
    ] {
        assert_eq!(RequestId::new(id.clone()), Err(error));
        assert!(serde_json::from_str::<RequestId>(&serde_json::to_string(&id).unwrap()).is_err());
    }
    for id in [
        " a ".to_owned(),
        "😀".repeat(64),
        "é".to_owned(),
        "e\u{301}".to_owned(),
    ] {
        let parsed = RequestId::new(id.clone()).unwrap();
        assert_eq!(parsed.as_str(), id);
        assert_eq!(
            serde_json::from_str::<RequestId>(&serde_json::to_string(&parsed).unwrap()).unwrap(),
            parsed
        );
    }
    assert_ne!(
        RequestId::new("é").unwrap(),
        RequestId::new("e\u{301}").unwrap()
    );
}

#[test]
fn bootstrap_defaults_resolve_before_digest_and_title_is_not_trimmed() {
    assert_eq!(
        bootstrap().digest(),
        Request::task_start(
            ProjectId(1),
            GrantId(2),
            key(),
            Some(TaskType::FootageSearch),
            None
        )
        .unwrap()
        .digest()
    );
    assert_ne!(
        bootstrap().digest(),
        Request::task_start(ProjectId(1), GrantId(2), key(), None, Some(String::new()))
            .unwrap()
            .digest()
    );
    for title in ["x".repeat(257), "bad\n".to_owned()] {
        assert_eq!(
            Request::task_start(ProjectId(1), GrantId(2), key(), None, Some(title)),
            Err(ReceiptError::InvalidTitle)
        );
    }
    assert!(
        Request::task_start(
            ProjectId(1),
            GrantId(2),
            key(),
            None,
            Some("😀".repeat(256))
        )
        .is_ok()
    );
}

#[test]
fn matching_bootstrap_retry_returns_same_saved_task_handle() {
    let request = bootstrap();
    let receipt = Receipt::new(
        request.clone(),
        SavedEffect::TaskStarted {
            task: TaskId(91),
            task_type: TaskType::FootageSearch,
        },
    )
    .unwrap();
    for _ in 0..5 {
        assert_eq!(
            lookup_after_authorization(&request, Some(&receipt)),
            Ok(Lookup::Replay(receipt.effect()))
        );
    }
    assert_eq!(
        receipt.effect(),
        &SavedEffect::TaskStarted {
            task: TaskId(91),
            task_type: TaskType::FootageSearch
        }
    );
    assert_eq!(
        lookup_after_authorization(&request, None),
        Ok(Lookup::Execute)
    );
}

#[test]
fn saved_matching_input_replays_before_stale_revision_preconditions() {
    let request = edit_at(7);
    let receipt = saved(request.clone());
    // A caller authorizes first. The revision guard runs only on Execute.
    let current_rev = Rev(100);
    match lookup_after_authorization(&request, Some(&receipt)).unwrap() {
        Lookup::Replay(effect) => assert_eq!(effect, receipt.effect()),
        Lookup::Execute => {
            assert_eq!(current_rev, Rev(7));
            panic!("would duplicate edit");
        }
    }
    assert_eq!(
        lookup_after_authorization(&edit_at(current_rev.0), Some(&receipt)),
        Err(ReceiptError::RequestIdReused)
    );
}

#[test]
fn project_grant_task_and_bootstrap_receipts_never_cross_scopes() {
    let receipt = saved(edit_at(7));
    let scopes = [
        Namespace::Task {
            project: ProjectId(9),
            grant: GrantId(2),
            task: TaskId(3),
        },
        Namespace::Task {
            project: ProjectId(1),
            grant: GrantId(9),
            task: TaskId(3),
        },
        Namespace::Task {
            project: ProjectId(1),
            grant: GrantId(2),
            task: TaskId(9),
        },
    ];
    for namespace in scopes {
        let request = Request::timeline_apply(
            namespace,
            key(),
            DraftId(4),
            Rev(7),
            vec![Command::RemoveClip { clip: ClipId(5) }],
        )
        .unwrap();
        assert_ne!(request.digest(), edit_at(7).digest());
        assert_eq!(
            lookup_after_authorization(&request, Some(&receipt)),
            Err(ReceiptError::WrongNamespace)
        );
    }
    assert_eq!(
        lookup_after_authorization(&bootstrap(), Some(&receipt)),
        Err(ReceiptError::WrongNamespace)
    );
    let boot = Receipt::new(
        bootstrap(),
        SavedEffect::TaskStarted {
            task: TaskId(3),
            task_type: TaskType::FootageSearch,
        },
    )
    .unwrap();
    assert_eq!(
        lookup_after_authorization(&edit_at(7), Some(&boot)),
        Err(ReceiptError::WrongNamespace)
    );
    for (project, grant) in [(ProjectId(9), GrantId(2)), (ProjectId(1), GrantId(9))] {
        let other = Request::task_start(project, grant, key(), None, None).unwrap();
        assert_eq!(
            lookup_after_authorization(&other, Some(&boot)),
            Err(ReceiptError::WrongNamespace)
        );
    }
}

#[test]
fn same_id_with_changed_target_command_expected_rev_or_task_start_args_is_reused() {
    let receipt = saved(edit_at(7));
    for request in [
        Request::timeline_apply(
            scope(),
            key(),
            DraftId(99),
            Rev(7),
            vec![Command::RemoveClip { clip: ClipId(5) }],
        )
        .unwrap(),
        Request::timeline_apply(
            scope(),
            key(),
            DraftId(4),
            Rev(7),
            vec![Command::RemoveClip { clip: ClipId(99) }],
        )
        .unwrap(),
        edit_at(8),
    ] {
        assert_eq!(
            lookup_after_authorization(&request, Some(&receipt)),
            Err(ReceiptError::RequestIdReused)
        );
    }
    let boot = Receipt::new(
        bootstrap(),
        SavedEffect::TaskStarted {
            task: TaskId(3),
            task_type: TaskType::FootageSearch,
        },
    )
    .unwrap();
    for request in [
        Request::task_start(ProjectId(1), GrantId(2), key(), Some(TaskType::Edit), None).unwrap(),
        Request::task_start(ProjectId(1), GrantId(2), key(), None, Some("title".into())).unwrap(),
    ] {
        assert_eq!(
            lookup_after_authorization(&request, Some(&boot)),
            Err(ReceiptError::RequestIdReused)
        );
    }
}

#[test]
fn wrong_lookup_key_is_rejected_instead_of_replaying_other_result() {
    let other = Request::timeline_apply(
        scope(),
        RequestId::new("other").unwrap(),
        DraftId(4),
        Rev(7),
        vec![Command::RemoveClip { clip: ClipId(5) }],
    )
    .unwrap();
    assert_eq!(
        lookup_after_authorization(&other, Some(&saved(edit_at(7)))),
        Err(ReceiptError::WrongRequestId)
    );
}

#[test]
fn canonical_digest_golden_uses_domain_version_and_decimal_revision() {
    let r = edit_at(u64::MAX);
    let expected = "{\"digest_version\":2,\"request\":{\"namespace\":{\"kind\":\"task\",\"project\":\"prj_0000000000000001\",\"grant\":\"grt_0000000000000002\",\"task\":\"tsk_0000000000000003\"},\"request_id\":\"request-1\",\"input\":{\"operation\":\"timeline_apply\",\"draft\":\"dft_0000000000000004\",\"expected_rev\":\"18446744073709551615\",\"commands\":[{\"type\":\"remove_clip\",\"clip\":\"clp_0000000000000005\"}]}}}";
    assert_eq!(r.canonical_bytes(), expected.as_bytes());
    let mut h = blake3::Hasher::new();
    h.update(b"aerodirector/mutation-input/v1\n");
    h.update(expected.as_bytes());
    assert_eq!(r.digest().hash(), h.finalize().as_bytes());
    assert_eq!(r.digest().version(), 2);
    let reordered = r#"{"input":{"commands":[{"clip":"clp_0000000000000005","type":"remove_clip"}],"expected_rev":"18446744073709551615","draft":"dft_0000000000000004","operation":"timeline_apply"},"request_id":"request-1","namespace":{"task":"tsk_0000000000000003","grant":"grt_0000000000000002","project":"prj_0000000000000001","kind":"task"}}"#;
    assert_eq!(
        serde_json::from_str::<Request>(reordered).unwrap().digest(),
        r.digest()
    );
}

fn all_commands() -> Vec<Command> {
    vec![
        Command::AddClip {
            track: TrackId(1),
            clip_id: ClipId(8),
            content: ClipContent::Title {
                text: "not a raw op".into(),
                style: Default::default(),
            },
            start: SeqTime(i64::MAX),
            duration: SeqTime(1),
            protected: true,
        },
        Command::RemoveClip { clip: ClipId(5) },
        Command::MoveClip {
            clip: ClipId(5),
            track: TrackId(2),
            start: SeqTime(i64::MIN),
        },
        Command::TrimClip {
            clip: ClipId(5),
            edge: Edge::In,
            delta: SeqTime(-1),
        },
        Command::SplitClip {
            clip: ClipId(5),
            at: SeqTime(999),
            new_clip_id: ClipId(8),
        },
        Command::RippleDelete {
            track: TrackId(1),
            range: SeqRange {
                start: SeqTime(0),
                end: SeqTime(123),
            },
        },
        Command::Reorder {
            clip: ClipId(5),
            to_index: usize::MAX,
        },
    ]
}

#[test]
fn typed_commands_preserve_order_and_lossless_integer_wire_without_compiling() {
    let commands = all_commands();
    let request =
        Request::timeline_apply(scope(), key(), DraftId(4), Rev(u64::MAX), commands.clone())
            .unwrap();
    assert_eq!(request.commands(), Some(commands.clone()));
    let json = serde_json::to_string(&request).unwrap();
    assert!(json.contains("\"start\":\"9223372036854775807\""));
    assert!(json.contains("\"start\":\"-9223372036854775808\""));
    assert!(json.contains(&format!("\"to_index\":\"{}\"", usize::MAX)));
    let restored: Request = serde_json::from_str(&json).unwrap();
    assert_eq!(restored, request);
    let mut reversed = commands;
    reversed.reverse();
    assert_ne!(
        request.digest(),
        Request::timeline_apply(scope(), key(), DraftId(4), Rev(u64::MAX), reversed)
            .unwrap()
            .digest()
    );
}

#[test]
fn unsupported_operations_and_namespace_operation_confusion_are_refused() {
    let mut value = serde_json::to_value(bootstrap()).unwrap();
    for op in ["job_cancel", "render_final", "draft_create", "shell"] {
        value["input"]["operation"] = op.into();
        assert!(serde_json::from_value::<Request>(value.clone()).is_err());
    }
    let mut value = serde_json::to_value(edit_at(7)).unwrap();
    value["namespace"] = serde_json::to_value(bootstrap().namespace()).unwrap();
    assert!(serde_json::from_value::<Request>(value).is_err());
    assert_eq!(
        Request::timeline_apply(
            bootstrap().namespace(),
            key(),
            DraftId(4),
            Rev(7),
            vec![Command::RemoveClip { clip: ClipId(5) }]
        ),
        Err(ReceiptError::OperationNamespaceMismatch)
    );
}

#[test]
fn command_batch_limits_checked_on_construction_and_restore() {
    for count in [0, 51] {
        assert_eq!(
            Request::timeline_apply(
                scope(),
                key(),
                DraftId(4),
                Rev(7),
                vec![Command::RemoveClip { clip: ClipId(5) }; count]
            ),
            Err(ReceiptError::InvalidCommandCount)
        );
        let mut value = serde_json::to_value(edit_at(7)).unwrap();
        value["input"]["commands"] =
            serde_json::to_value(vec![value["input"]["commands"][0].clone(); count]).unwrap();
        assert!(serde_json::from_value::<Request>(value).is_err());
    }
    assert!(
        Request::timeline_apply(
            scope(),
            key(),
            DraftId(4),
            Rev(7),
            vec![Command::RemoveClip { clip: ClipId(5) }; 50]
        )
        .is_ok()
    );
}

#[test]
fn effect_operation_target_and_next_revision_consistency_are_validated() {
    for effect in [
        SavedEffect::TaskStarted {
            task: TaskId(3),
            task_type: TaskType::Edit,
        },
        SavedEffect::DraftEdited {
            draft: DraftId(99),
            rev: Rev(8),
            transaction: TransactionId(6),
            snapshot_hash: SnapshotHash([7; 32]),
        },
        SavedEffect::DraftEdited {
            draft: DraftId(4),
            rev: Rev(9),
            transaction: TransactionId(6),
            snapshot_hash: SnapshotHash([7; 32]),
        },
    ] {
        assert_eq!(
            Receipt::new(edit_at(7), effect),
            Err(ReceiptError::InvalidEffect)
        );
    }
    assert_eq!(
        Receipt::new(
            bootstrap(),
            SavedEffect::TaskStarted {
                task: TaskId(3),
                task_type: TaskType::Edit
            }
        ),
        Err(ReceiptError::InvalidEffect)
    );
    assert_eq!(
        Receipt::new(
            edit_at(u64::MAX),
            SavedEffect::DraftEdited {
                draft: DraftId(4),
                rev: Rev(0),
                transaction: TransactionId(6),
                snapshot_hash: SnapshotHash([7; 32])
            }
        ),
        Err(ReceiptError::InvalidEffect)
    );
}

#[test]
fn valid_record_roundtrip_and_tampered_records_fail_closed() {
    let receipt = saved(edit_at(7));
    let value = serde_json::to_value(&receipt).unwrap();
    assert_eq!(
        serde_json::from_value::<Receipt>(value.clone()).unwrap(),
        receipt
    );
    for (path, bad) in [
        (vec!["receipt_version"], serde_json::json!(99)),
        (vec!["digest", "version"], serde_json::json!(99)),
        (
            vec!["request", "input", "draft"],
            serde_json::json!("dft_0000000000000099"),
        ),
        (
            vec!["effect", "draft"],
            serde_json::json!("dft_0000000000000099"),
        ),
        (vec!["effect", "rev"], serde_json::json!("9")),
        (vec!["request", "request_id"], serde_json::json!("")),
        (
            vec!["request", "input", "expected_rev"],
            serde_json::json!(7),
        ),
        (
            vec!["request", "input", "expected_rev"],
            serde_json::json!("07"),
        ),
        (
            vec!["request", "input", "expected_rev"],
            serde_json::json!("+7"),
        ),
    ] {
        let mut mutated = value.clone();
        let mut field = &mut mutated;
        for name in path {
            field = &mut field[name];
        }
        *field = bad;
        assert!(serde_json::from_value::<Receipt>(mutated).is_err());
    }
    let mut bad_hash = value.clone();
    bad_hash["digest"]["hash"][0] = serde_json::json!(256);
    assert!(serde_json::from_value::<Receipt>(bad_hash).is_err());
    let mut unknown = value.clone();
    unknown["path"] = serde_json::json!("arbitrary");
    assert!(serde_json::from_value::<Receipt>(unknown).is_err());
    let duplicate =
        serde_json::to_string(&receipt)
            .unwrap()
            .replacen("{", "{\"receipt_version\":1,", 1);
    assert!(serde_json::from_str::<Receipt>(&duplicate).is_err());
    let boot = Receipt::new(
        bootstrap(),
        SavedEffect::TaskStarted {
            task: TaskId(91),
            task_type: TaskType::FootageSearch,
        },
    )
    .unwrap();
    assert_eq!(
        serde_json::from_str::<Receipt>(&serde_json::to_string(&boot).unwrap()).unwrap(),
        boot
    );
}

proptest! {
    #![proptest_config(ProptestConfig::with_cases(1000))]
    #[test]
    fn retry_and_changed_precondition_have_distinct_outcomes(rev in 0u64..u64::MAX) {
        let request = edit_at(rev);
        let receipt = Receipt::new(request.clone(), SavedEffect::DraftEdited { draft: DraftId(4), rev: Rev(rev+1), transaction: TransactionId(6), snapshot_hash: SnapshotHash([7;32]) }).unwrap();
        prop_assert_eq!(lookup_after_authorization(&request, Some(&receipt)), Ok(Lookup::Replay(receipt.effect())));
        prop_assert_eq!(lookup_after_authorization(&edit_at(rev+1), Some(&receipt)), Err(ReceiptError::RequestIdReused));
        let restored: Receipt = serde_json::from_str(&serde_json::to_string(&receipt).unwrap()).unwrap();
        prop_assert_eq!(restored, receipt);
    }
}

#[test]
fn digest_covers_source_anchor_offset_and_every_edit_argument() {
    use aero_core::source::{ExactTime, SourceMap};
    use aero_core::time::{Rational32, SrcTime};
    let media = ClipContent::Media {
        media: MediaId(90),
        source: SourceMap {
            anchor: SrcTime::new(i64::MAX, Rational32::new(1, 90000)),
            offset: ExactTime::new(1, 3).unwrap(),
        },
    };
    let add = Command::AddClip {
        track: TrackId(1),
        clip_id: ClipId(8),
        content: media,
        start: SeqTime(0),
        duration: SeqTime(1),
        protected: true,
    };
    let make = |command| {
        Request::timeline_apply(scope(), key(), DraftId(4), Rev(7), vec![command]).unwrap()
    };
    let original = make(add.clone());
    let json = serde_json::to_string(&original).unwrap();
    assert!(json.contains("\"ticks\":\"9223372036854775807\""));
    assert_eq!(serde_json::from_str::<Request>(&json).unwrap(), original);
    for change in 0..9 {
        let mut changed = add.clone();
        if let Command::AddClip {
            track,
            clip_id,
            content,
            start,
            duration,
            protected: _,
        } = &mut changed
        {
            match change {
                0 => *track = TrackId(2),
                1 => *clip_id = ClipId(9),
                2 => *start = SeqTime(1),
                3 => *duration = SeqTime(2),
                _ => {
                    if let ClipContent::Media { media, source } = content {
                        match change {
                            4 => *media = MediaId(91),
                            5 => source.anchor.ticks -= 1,
                            6 => source.anchor.time_base.den = 90001,
                            7 => source.offset = ExactTime::new(2, 3).unwrap(),
                            8 => source.offset = ExactTime::new(1, 4).unwrap(),
                            _ => unreachable!(),
                        }
                    }
                }
            }
        }
        assert_ne!(
            make(changed).digest(),
            original.digest(),
            "add field {change}"
        );
    }
    let variants = [
        (
            Command::MoveClip {
                clip: ClipId(5),
                track: TrackId(1),
                start: SeqTime(0),
            },
            Command::MoveClip {
                clip: ClipId(5),
                track: TrackId(1),
                start: SeqTime(1),
            },
        ),
        (
            Command::TrimClip {
                clip: ClipId(5),
                edge: Edge::In,
                delta: SeqTime(1),
            },
            Command::TrimClip {
                clip: ClipId(5),
                edge: Edge::Out,
                delta: SeqTime(1),
            },
        ),
        (
            Command::SplitClip {
                clip: ClipId(5),
                at: SeqTime(1),
                new_clip_id: ClipId(6),
            },
            Command::SplitClip {
                clip: ClipId(5),
                at: SeqTime(1),
                new_clip_id: ClipId(7),
            },
        ),
        (
            Command::RippleDelete {
                track: TrackId(1),
                range: SeqRange::new(SeqTime(0), SeqTime(1)),
            },
            Command::RippleDelete {
                track: TrackId(1),
                range: SeqRange::new(SeqTime(0), SeqTime(2)),
            },
        ),
        (
            Command::Reorder {
                clip: ClipId(5),
                to_index: 0,
            },
            Command::Reorder {
                clip: ClipId(5),
                to_index: 1,
            },
        ),
    ];
    for (first, second) in variants {
        assert_ne!(make(first).digest(), make(second).digest());
    }
}

#[test]
fn deserialization_rejects_unknown_task_type() {
    let mut value = serde_json::to_value(bootstrap()).unwrap();
    value["input"]["task_type"] = serde_json::json!("unknown_type");
    assert!(serde_json::from_value::<Request>(value).is_err());
}

#[test]
fn deserialization_rejects_invalid_title() {
    let mut value = serde_json::to_value(bootstrap()).unwrap();
    value["input"]["title"] = serde_json::json!("x".repeat(257));
    assert_eq!(
        serde_json::from_value::<Request>(value.clone())
            .unwrap_err()
            .to_string(),
        "task title exceeds 256 Unicode scalar values or contains controls"
    );
    value["input"]["title"] = serde_json::json!("bad\n");
    assert_eq!(
        serde_json::from_value::<Request>(value)
            .unwrap_err()
            .to_string(),
        "task title exceeds 256 Unicode scalar values or contains controls"
    );
}

#[test]
fn validation_rejects_unreduced_offset_and_invalid_time_base() {
    use aero_core::source::{ExactTime, SourceMap};
    use aero_core::time::{Rational32, SrcTime};

    let make = |source| {
        let media = ClipContent::Media {
            media: MediaId(90),
            source,
        };
        let add = Command::AddClip {
            track: TrackId(1),
            clip_id: ClipId(8),
            content: media,
            start: SeqTime(0),
            duration: SeqTime(1),
            protected: true,
        };
        Request::timeline_apply(scope(), key(), DraftId(4), Rev(7), vec![add])
    };

    // Valid case
    let valid_source = SourceMap {
        anchor: SrcTime::new(100, Rational32::new(1, 90000)),
        offset: ExactTime::new(1, 3).unwrap(),
    };
    assert!(make(valid_source).is_ok());

    // Unreduced offset
    let mut unreduced = valid_source;
    unreduced.offset = ExactTime { num: 2, den: 6 }; // Intentionally bypassing constructor
    assert_eq!(make(unreduced), Err(ReceiptError::InvalidCommandArgument));

    // Deserialization must catch an unreduced offset (and accept the reduced form).
    let json_for = |num: &str, den: &str| {
        serde_json::json!({
            "namespace": {"kind": "task", "project": "prj_0000000000000001", "grant": "grt_0000000000000002", "task": "tsk_0000000000000003"},
            "request_id": "request-1",
            "input": {
                "operation": "timeline_apply",
                "draft": "dft_0000000000000004",
                "expected_rev": "7",
                "commands": [{
                    "type": "add_clip",
                    "track": "trk_0000000000000001",
                    "clip_id": "clp_0000000000000008",
                    "content": {
                        "type": "media",
                        "media": "med_000000000000005a",
                        "source": {
                            "anchor": {"ticks": "100", "time_base": {"num": 1, "den": 90000}},
                            "offset": {"num": num, "den": den}
                        }
                    },
                    "start": "0",
                    "duration": "1"
                }]
            }
        })
    };
    let ok = serde_json::from_value::<Request>(json_for("1", "3"));
    assert!(ok.is_ok(), "reduced control JSON must parse: {ok:?}");
    assert!(serde_json::from_value::<Request>(json_for("2", "6")).is_err());

    // Negative den in offset
    let mut neg_den = valid_source;
    neg_den.offset = ExactTime { num: -1, den: -3 };
    assert_eq!(make(neg_den), Err(ReceiptError::InvalidCommandArgument));

    // Zero time base
    let mut zero_tb = valid_source;
    zero_tb.anchor.time_base.den = 0;
    assert_eq!(make(zero_tb), Err(ReceiptError::InvalidCommandArgument));
}

fn protection_commands() -> Vec<Command> {
    use aero_core::ids::MediaId;
    use aero_core::model::{PinnedRange, SourceRule, SourceRuleKind};
    use aero_core::source::ExactTime;
    vec![
        Command::AddClip {
            track: TrackId(1),
            clip_id: ClipId(8),
            content: ClipContent::Title { text: "t".into(), style: Default::default() },
            start: SeqTime(0),
            duration: SeqTime(1),
            protected: false,
        },
        Command::ToggleProtection {
            clip: ClipId(5),
            protected: false,
        },
        Command::TogglePinnedRange {
            pinned: PinnedRange {
                track: TrackId(1),
                seq: SeqRange {
                    start: SeqTime(i64::MIN),
                    end: SeqTime(i64::MAX),
                },
            },
            add: true,
        },
        Command::ToggleSourceRule {
            rule: SourceRule {
                kind: SourceRuleKind::NeverUse,
                media: MediaId(3),
                start: ExactTime::new(-i128::MAX, 7).unwrap(),
                end: ExactTime::new(i128::MAX, 11).unwrap(),
            },
            add: false,
        },
    ]
}

fn protection_request(commands: Vec<Command>) -> Request {
    Request::timeline_apply(scope(), key(), DraftId(4), Rev(7), commands).unwrap()
}

#[test]
fn protection_commands_round_trip_with_lossless_decimal_wire() {
    let commands = protection_commands();
    let request = protection_request(commands.clone());
    assert_eq!(request.commands(), Some(commands));
    let json = serde_json::to_string(&request).unwrap();
    // Pinned range uses the receipt module's decimal-string convention, not
    // raw JSON numbers (SeqTime's own serde is a bare i64 number).
    assert!(
        json.contains("\"start\":\"-9223372036854775808\""),
        "{json}"
    );
    assert!(json.contains("\"end\":\"9223372036854775807\""), "{json}");
    // ExactTime already serializes both components as decimal strings.
    assert!(
        json.contains(&format!("\"num\":\"{}\"", i128::MAX)),
        "{json}"
    );
    // Default-protected AddClip omits the field; unprotected states it.
    assert!(json.contains("\"protected\":false"));
    assert_eq!(serde_json::from_str::<Request>(&json).unwrap(), request);
    let plain = serde_json::to_string(&protection_request(vec![Command::AddClip {
        track: TrackId(1),
        clip_id: ClipId(8),
        content: ClipContent::Title { text: "t".into(), style: Default::default() },
        start: SeqTime(0),
        duration: SeqTime(1),
        protected: true,
    }]))
    .unwrap();
    assert!(!plain.contains("protected"));
}

#[test]
fn digest_distinguishes_protection_pin_and_rule_changes() {
    use aero_core::model::SourceRuleKind;
    let base = protection_commands();
    let digest = |c: Vec<Command>| protection_request(c).digest();
    let d0 = digest(base.clone());
    let mut seen = vec![d0];
    let mut variants: Vec<Vec<Command>> = Vec::new();
    for i in 0..base.len() {
        let mut v = base.clone();
        match &mut v[i] {
            Command::AddClip { protected, .. } => *protected = true,
            Command::ToggleProtection { protected, .. } => *protected = true,
            Command::TogglePinnedRange { pinned, .. } => {
                pinned.seq.end = SeqTime(i64::MAX - 1);
            }
            Command::ToggleSourceRule { rule, .. } => rule.kind = SourceRuleKind::Prefer,
            _ => unreachable!(),
        }
        variants.push(v);
    }
    let mut add_flip = base.clone();
    if let Command::TogglePinnedRange { add, .. } = &mut add_flip[2] {
        *add = false;
    }
    variants.push(add_flip);
    for v in variants {
        let d = digest(v);
        assert!(!seen.contains(&d), "digest collision");
        seen.push(d);
    }
}
