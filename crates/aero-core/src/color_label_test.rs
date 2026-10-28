//! Tests for per-clip color label functionality.

#[cfg(test)]
mod tests {
    use crate::command::Command;
    use crate::ids::ClipId;
    use crate::model::ColorLabel;

    #[test]
    fn set_color_label_command_name() {
        let cmd = Command::SetColorLabel {
            clip: ClipId(1),
            color: Some(ColorLabel::Red),
        };
        assert_eq!(cmd.name(), "set_color_label");
    }

    #[test]
    fn clear_color_label_command_name() {
        let cmd = Command::SetColorLabel {
            clip: ClipId(1),
            color: None,
        };
        assert_eq!(cmd.name(), "set_color_label");
    }

    #[test]
    fn color_label_serialization() {
        let label = ColorLabel::Blue;
        let json = serde_json::to_string(&label).unwrap();
        assert_eq!(json, "\"blue\"");

        let deserialized: ColorLabel = serde_json::from_str(&json).unwrap();
        assert_eq!(deserialized, ColorLabel::Blue);
    }

    #[test]
    fn color_label_optional_serialization() {
        let with_label: Option<ColorLabel> = Some(ColorLabel::Green);
        let json = serde_json::to_string(&with_label).unwrap();
        assert_eq!(json, "\"green\"");

        let without_label: Option<ColorLabel> = None;
        let json = serde_json::to_string(&without_label).unwrap();
        assert_eq!(json, "null");
    }
}
