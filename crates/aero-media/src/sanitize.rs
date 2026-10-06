//! Redaction of machine-identifying text (paths, user names) before tool
//! output is stored in a report or log.

/// Replaces registered secrets with placeholders. Matching is ASCII
/// case-insensitive (Windows paths are) and treats `\` and `/` as equal.
#[derive(Clone, Debug, Default)]
pub struct Sanitizer {
    rules: Vec<(String, String)>,
}

impl Sanitizer {
    pub fn new() -> Self {
        Self::default()
    }

    /// Redacts `needle` as `placeholder`. Empty or very short needles are
    /// ignored so that, for example, a one-letter user name cannot shred the
    /// whole log.
    pub fn redact(&mut self, needle: impl Into<String>, placeholder: impl Into<String>) {
        let needle = needle.into();
        if needle.trim().len() < 3 {
            return;
        }
        self.rules.push((needle, placeholder.into()));
        // Longest first, so a full path wins over the user name inside it.
        self.rules.sort_by_key(|(n, _)| std::cmp::Reverse(n.len()));
    }

    /// Adds the conventional environment-derived redactions: profile
    /// directories, temp directories and the user/computer names.
    pub fn with_environment(mut self) -> Self {
        for (var, placeholder) in [
            ("TEMP", "<temp>"),
            ("TMP", "<temp>"),
            ("TMPDIR", "<temp>"),
            ("LOCALAPPDATA", "<localappdata>"),
            ("APPDATA", "<appdata>"),
            ("USERPROFILE", "<userprofile>"),
            ("HOME", "<home>"),
            ("USERNAME", "<user>"),
            ("USER", "<user>"),
            ("COMPUTERNAME", "<computer>"),
            ("USERDOMAIN", "<domain>"),
        ] {
            if let Ok(value) = std::env::var(var) {
                self.redact(value, placeholder);
            }
        }
        self
    }

    pub fn apply(&self, text: &str) -> String {
        let mut out = text.to_owned();
        for (needle, placeholder) in &self.rules {
            out = replace_path_insensitive(&out, needle, placeholder);
        }
        scrub_device_instances(&out)
    }
}

/// Keeps vendor and device IDs of PnP device instance paths
/// (`PCI\VEN_8086&DEV_A788&SUBSYS_...&REV_..\<instance>`) and drops the
/// subsystem, revision and machine-specific instance ID.
fn scrub_device_instances(text: &str) -> String {
    const PREFIX: &str = "pci\\ven_";
    let lower = text.to_ascii_lowercase();
    let mut out = String::with_capacity(text.len());
    let mut copied = 0;
    let mut search = 0;
    while let Some(found) = lower[search..].find(PREFIX) {
        let start = search + found;
        let end = text[start..]
            .find(|c: char| c.is_whitespace() || matches!(c, '\'' | '"' | ',' | ')' | ']'))
            .map_or(text.len(), |i| start + i);
        let path = &text[start..end];
        let kept: Vec<&str> = path.split('&').take(2).collect();
        out.push_str(&text[copied..start]);
        out.push_str(&kept.join("&"));
        if path.split('&').count() > 2 || path[PREFIX.len()..].contains('\\') {
            out.push_str("&<device-instance>");
        }
        copied = end;
        search = end.max(start + 1);
    }
    out.push_str(&text[copied..]);
    out
}

fn fold(c: u8) -> u8 {
    if c == b'\\' {
        b'/'
    } else {
        c.to_ascii_lowercase()
    }
}

fn replace_path_insensitive(haystack: &str, needle: &str, placeholder: &str) -> String {
    let h = haystack.as_bytes();
    let n = needle.as_bytes();
    if n.is_empty() || h.len() < n.len() {
        return haystack.to_owned();
    }
    let mut out = String::with_capacity(haystack.len());
    let mut i = 0;
    let mut copied = 0;
    while i + n.len() <= h.len() {
        let hit = h[i..i + n.len()]
            .iter()
            .zip(n)
            .all(|(a, b)| fold(*a) == fold(*b));
        // Only split on char boundaries; the needle starts with a full char
        // when it matches, so check both ends.
        if hit && haystack.is_char_boundary(i) && haystack.is_char_boundary(i + n.len()) {
            out.push_str(&haystack[copied..i]);
            out.push_str(placeholder);
            i += n.len();
            copied = i;
        } else {
            i += 1;
        }
    }
    out.push_str(&haystack[copied..]);
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn redacts_case_and_separator_insensitively() {
        let mut s = Sanitizer::new();
        s.redact(r"C:\Users\Alice\AppData\Local\Temp", "<temp>");
        s.redact("Alice", "<user>");
        let out = s.apply(
            "Error opening c:/users/alice/appdata/local/temp/aero-1/x.mp4; \
             C:\\Users\\ALICE\\Desktop by alice",
        );
        assert_eq!(
            out,
            "Error opening <temp>/aero-1/x.mp4; C:\\Users\\<user>\\Desktop by <user>"
        );
    }

    #[test]
    fn scrubs_device_instance_paths() {
        let s = Sanitizer::new();
        assert_eq!(
            s.apply("x='PCI\\VEN_8086&DEV_A788&SUBSYS_3E3A17AA&REV_04\\3&11583659&1&10' y"),
            "x='PCI\\VEN_8086&DEV_A788&<device-instance>' y"
        );
        assert_eq!(s.apply("pci\\ven_10de&dev_2d59"), "pci\\ven_10de&dev_2d59");
        assert_eq!(s.apply("no devices here"), "no devices here");
    }

    #[test]
    fn ignores_short_needles_and_keeps_unicode() {
        let mut s = Sanitizer::new();
        s.redact("al", "<user>");
        s.redact("", "<x>");
        assert_eq!(s.apply("Intel® UHD al"), "Intel® UHD al");
        s.redact("UHD", "<gpu>");
        assert_eq!(s.apply("Intel® UHD ünï"), "Intel® <gpu> ünï");
    }
}
