//! Tests for per-clip lock/unlock functionality.

#[cfg(test)]
mod tests {
    use crate::command::Command;
    use crate::ids::ClipId;

    #[test]
    fn toggle_clip_lock_command_name() {
        let cmd = Command::ToggleClipLock {
            clip: ClipId(1),
            locked: true,
        };
        assert_eq!(cmd.name(), "toggle_clip_lock");
    }

    #[test]
    fn unlock_clip_command_name() {
        let cmd = Command::ToggleClipLock {
            clip: ClipId(1),
            locked: false,
        };
        assert_eq!(cmd.name(), "toggle_clip_lock");
    }

    #[test]
    fn locked_clip_serialization_omits_false() {
        // locked: false is the default and should be omitted from serialized form
        // for backward compatibility with older projects.
        let clip_json = r#"{
            "id": "clp_0000000000000001",
            "seq": { "start": 0, "end": 100 },
            "content": { "type": "title", "text": "hello" },
            "protected": true
        }"#;
        let clip: crate::model::Clip = serde_json::from_str(clip_json).unwrap();
        assert!(!clip.locked, "missing locked field defaults to false");
    }

    #[test]
    fn locked_clip_serialization_roundtrip() {
        let clip_json = r#"{
            "id": "clp_0000000000000001",
            "seq": { "start": 0, "end": 100 },
            "content": { "type": "title", "text": "hello" },
            "protected": true,
            "locked": true
        }"#;
        let clip: crate::model::Clip = serde_json::from_str(clip_json).unwrap();
        assert!(clip.locked);

        let serialized = serde_json::to_string(&clip).unwrap();
        assert!(serialized.contains("\"locked\":true"));
    }

    #[test]
    fn unlocked_clip_omits_locked_field() {
        let clip_json = r#"{
            "id": "clp_0000000000000001",
            "seq": { "start": 0, "end": 100 },
            "content": { "type": "title", "text": "hello" },
            "protected": true,
            "locked": false
        }"#;
        let clip: crate::model::Clip = serde_json::from_str(clip_json).unwrap();
        let serialized = serde_json::to_string(&clip).unwrap();
        assert!(!serialized.contains("locked"), "locked:false should be omitted");
    }
}
