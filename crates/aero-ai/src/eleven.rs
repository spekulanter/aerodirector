//! Music from ElevenLabs, for a person who has a key of their own there.
//!
//! Only words and numbers leave the computer: what the music should be like,
//! how long it is and where its high point is. First the service writes a plan
//! of the track, which costs nothing. The plan is moved so that a part begins
//! exactly at the high point, and only then the track is made.

use std::{
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc::{RecvTimeoutError, channel},
    },
    time::Duration,
};

use serde_json::{Value, json};

use crate::helpers::codex::{FREE_HANDS, TrackOrder, clock};

const ADDRESS: &str = "https://api.elevenlabs.io";
const MODEL: &str = "music_v2_5";
/// Longest description the service takes.
const MOST_WORDS: usize = 4_000;
/// What a part of a track may last.
const SHORTEST_MS: i64 = 3_000;
const LONGEST_MS: i64 = 120_000;
const MOST_PARTS: usize = 30;
const MOST_STYLES: usize = 50;
/// What the part at the high point gets in addition.
const HIGH: [&str; 2] = ["the high point of the whole track", "full arrangement"];
/// A part of the plan this near to a wanted moment is moved there; otherwise a
/// part is cut in two.
const NEAR_MS: i64 = 6_000;
/// More than ten minutes in the best quality.
const MOST_BYTES: u64 = 64 * 1024 * 1024;

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Trouble {
    NoKey,
    /// The key is wrong or was taken back.
    Refused,
    /// The key is right but may not make music.
    NotAllowed,
    /// No credits, or a plan without music.
    Limit,
    Busy,
    /// Names of bands or songs are not taken. With what the service suggests.
    Words(String),
    Unreachable,
    Stopped,
    Failed(String),
}

impl std::fmt::Display for Trouble {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::NoKey => write!(f, "there is no ElevenLabs key yet"),
            Self::Refused => write!(f, "ElevenLabs refused the key"),
            Self::NotAllowed => write!(f, "the ElevenLabs key is not allowed to make music"),
            Self::Limit => write!(
                f,
                "ElevenLabs needs a paid plan with enough credits for this track"
            ),
            Self::Busy => write!(f, "ElevenLabs is busy, try again in a minute"),
            Self::Words(instead) if instead.is_empty() => {
                write!(
                    f,
                    "ElevenLabs takes no names of artists or songs; describe the music"
                )
            }
            Self::Words(instead) => write!(
                f,
                "ElevenLabs takes no names of artists or songs; it suggests: {instead}"
            ),
            Self::Unreachable => write!(f, "ElevenLabs could not be reached"),
            Self::Stopped => write!(f, "stopped"),
            Self::Failed(why) => write!(f, "{why}"),
        }
    }
}
impl std::error::Error for Trouble {}

/// What is known about the account behind a key.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Account {
    /// Without a paid plan there is no music over a key.
    pub free: bool,
    /// The last invoice was not paid, so the service may refuse.
    pub unpaid: bool,
    pub used_percent: Option<u8>,
}

pub struct Made {
    /// An MP3 file.
    pub audio: Vec<u8>,
    /// The plan it was made from, to make another take of it.
    pub plan: Option<Value>,
}

#[derive(Clone)]
pub struct Eleven {
    address: String,
    key: String,
}

impl Eleven {
    /// `None` for something that cannot be a key.
    pub fn new(key: &str) -> Option<Self> {
        Self::at(ADDRESS, key)
    }

    /// With a stand-in for the service, for tests. It has to be on this
    /// computer, so that a key never goes anywhere else.
    pub fn stand_in(address: &str, key: &str) -> Option<Self> {
        let port = address.strip_prefix("http://127.0.0.1:")?;
        port.parse::<u16>().ok()?;
        Self::at(address, key)
    }

    fn at(address: &str, key: &str) -> Option<Self> {
        let key = key.trim();
        let plain = (8..=200).contains(&key.len()) && key.chars().all(|c| c.is_ascii_graphic());
        plain.then(|| Self {
            address: address.to_owned(),
            key: key.to_owned(),
        })
    }

    /// What the key is good for. `None` when it is right but may not tell.
    pub fn account(&self, stop: &AtomicBool) -> Result<Option<Account>, Trouble> {
        let me = self.clone();
        let told = beside(stop, move || {
            me.answer(
                me.http(Duration::from_secs(10))?
                    .get(format!("{}/v1/user/subscription", me.address)),
            )
        });
        let told: Value = match told {
            Ok(bytes) => serde_json::from_slice(&bytes)
                .map_err(|_| Trouble::Failed("the answer could not be read".into()))?,
            Err(Trouble::NotAllowed) => return Ok(None),
            Err(other) => return Err(other),
        };
        let used = told["character_count"].as_u64();
        let most = told["character_limit"].as_u64().filter(|most| *most > 0);
        Ok(Some(Account {
            free: told["tier"].as_str() == Some("free"),
            unpaid: matches!(told["status"].as_str(), Some("past_due" | "incomplete")),
            used_percent: used.zip(most).map(|(used, most)| {
                u8::try_from((used.saturating_mul(100) / most).min(100)).unwrap_or(100)
            }),
        }))
    }

    /// Make one instrumental track. `like` is the plan of an earlier one, which
    /// is then changed as the order says.
    pub fn make_music(
        &self,
        order: &TrackOrder,
        like: Option<&Value>,
        stop: &AtomicBool,
    ) -> Result<Made, Trouble> {
        let words = words(order, like.is_some());
        let total = i64::from(order.seconds) * 1000;
        let mut ask = json!({ "prompt": words, "music_length_ms": total, "model_id": MODEL });
        if let Some(like) = like {
            ask["source_composition_plan"] = without_high(like);
        }
        let plan = match self.post("/v1/music/plan", ask, Duration::from_secs(120), stop) {
            Ok(bytes) => serde_json::from_slice::<Value>(&bytes)
                .ok()
                .and_then(|plan| fit(&plan, total, &marks(order), order.peak))
                .map(|plan| {
                    if order.has_choir() {
                        with_choir(plan)
                    } else {
                        plan
                    }
                }),
            // The track can also be made from the words alone.
            Err(Trouble::Failed(_)) => None,
            Err(other) => return Err(other),
        };
        let long = Duration::from_secs(600);
        if let Some(plan) = plan {
            let ask = json!({ "composition_plan": plan, "model_id": MODEL, "seed": order.seed });
            match self.post("/v1/music", ask, long, stop) {
                Ok(audio) => return track(audio, Some(plan)),
                // Refused before anything was made or paid.
                Err(Trouble::Failed(why)) if why.starts_with(NOT_TAKEN) => {}
                Err(other) => return Err(other),
            }
        }
        let ask = json!({
            "prompt": words,
            "music_length_ms": total,
            "model_id": MODEL,
            "force_instrumental": true,
        });
        track(self.post("/v1/music", ask, long, stop)?, None)
    }

    fn http(&self, most: Duration) -> Result<reqwest::blocking::Client, Trouble> {
        reqwest::blocking::Client::builder()
            .connect_timeout(Duration::from_secs(10))
            .timeout(most)
            // The key goes to this address and nowhere else.
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .map_err(|_| Trouble::Failed("no connection could be made".into()))
    }

    fn post(
        &self,
        path: &'static str,
        ask: Value,
        most: Duration,
        stop: &AtomicBool,
    ) -> Result<Vec<u8>, Trouble> {
        let me = self.clone();
        beside(stop, move || {
            me.answer(
                me.http(most)?
                    .post(format!("{}{path}", me.address))
                    .json(&ask),
            )
        })
    }

    fn answer(&self, ask: reqwest::blocking::RequestBuilder) -> Result<Vec<u8>, Trouble> {
        use std::io::Read;
        let answer = ask.header("xi-api-key", &self.key).send().map_err(|e| {
            match e.is_timeout() && !e.is_connect() {
                true => Trouble::Failed("ElevenLabs took too long".into()),
                false => Trouble::Unreachable,
            }
        })?;
        let status = answer.status();
        let mut bytes = Vec::new();
        answer
            .take(MOST_BYTES)
            .read_to_end(&mut bytes)
            .map_err(|_| Trouble::Failed("the answer broke off".into()))?;
        if status.is_success() {
            Ok(bytes)
        } else {
            Err(refusal(status.as_u16(), &bytes))
        }
    }
}

fn track(audio: Vec<u8>, plan: Option<Value>) -> Result<Made, Trouble> {
    if audio.len() < 1_000 {
        return Err(Trouble::Failed("no track came".into()));
    }
    Ok(Made { audio, plan })
}

/// Do slow work beside this thread, so that it can be left at once. What was
/// sent is not taken back; its answer is thrown away.
fn beside<T: Send + 'static>(
    stop: &AtomicBool,
    work: impl FnOnce() -> Result<T, Trouble> + Send + 'static,
) -> Result<T, Trouble> {
    let (done, wait) = channel();
    std::thread::spawn(move || {
        let _ = done.send(work());
    });
    loop {
        match wait.recv_timeout(Duration::from_millis(100)) {
            Ok(answer) => return answer,
            Err(RecvTimeoutError::Timeout) if stop.load(Ordering::Acquire) => {
                return Err(Trouble::Stopped);
            }
            Err(RecvTimeoutError::Timeout) => {}
            Err(RecvTimeoutError::Disconnected) => {
                return Err(Trouble::Failed("the request broke off".into()));
            }
        }
    }
}

const NOT_TAKEN: &str = "ElevenLabs did not take the order";

/// What a refusal means for the person. The service names the reason in
/// `status` or `code`; the number alone says too little.
fn refusal(number: u16, body: &[u8]) -> Trouble {
    let body: Value = serde_json::from_slice(body).unwrap_or_default();
    let detail = &body["detail"];
    let reason = [&detail["status"], &detail["code"], &detail["type"]]
        .into_iter()
        .filter_map(Value::as_str)
        .collect::<Vec<_>>()
        .join(" ")
        .to_ascii_lowercase();
    let says = |parts: &[&str]| parts.iter().any(|p| reason.contains(p));
    if says(&["bad_prompt", "bad_composition_plan"]) {
        let instead = detail["data"]["prompt_suggestion"]
            .as_str()
            .unwrap_or_default();
        return Trouble::Words(plain(instead, 400));
    }
    if says(&["missing_permission"]) {
        return Trouble::NotAllowed;
    }
    if says(&["quota", "credit", "paid", "payment", "subscription"]) || number == 402 {
        return Trouble::Limit;
    }
    match number {
        401 | 403 => Trouble::Refused,
        429 | 503 => Trouble::Busy,
        400 | 404 | 422 => Trouble::Failed(format!("{NOT_TAKEN} ({number})")),
        _ => Trouble::Failed(format!("ElevenLabs answered with an error ({number})")),
    }
}

/// Words of somebody else as one short line.
fn plain(text: &str, most: usize) -> String {
    text.split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .chars()
        .filter(|c| !c.is_control())
        .take(most)
        .collect()
}

fn words(order: &TrackOrder, again: bool) -> String {
    let mut text = String::new();
    if again {
        text.push_str("Keep the plan of this track and change only what is said here. ");
    }
    text.push_str(if order.has_choir() {
        "Music for a short film shot from a drone. A choir sings without words; no lyrics and no \
         lead singer. "
    } else {
        "Instrumental music for a short film shot from a drone. No vocals and no lyrics. "
    });
    text.push_str(FREE_HANDS);
    text.push_str(
        " Steady tempo, clean and wide mix, a real ending. The description may be in any \
         language; write the styles in English.",
    );
    if let Some(peak) = order.peak.filter(|p| *p > 0).map(clock) {
        text.push_str(&format!(
            " The music builds up and its high point starts at second {peak}."
        ));
    }
    for (from, to, music) in &order.sections {
        text.push_str(&format!("\n{from} to {to} s: {music}"));
    }
    text.push_str(&format!("\nThe music: {}", order.brief));
    if !order.story.is_empty() {
        text.push_str("\nWhat the film shows meanwhile, for the mood and the pace:");
        for (from, to, what) in &order.story {
            text.push_str(&format!("\n{} to {} s: {what}", clock(*from), clock(*to)));
        }
    }
    if !order.ideas.is_empty() {
        text.push_str("\nSurprises to build in where they suit: ");
        text.push_str(&order.ideas.join("; "));
        text.push('.');
    }
    if !order.before.is_empty() {
        text.push_str("\nThe film already had this music, make something clearly different:");
        for piece in &order.before {
            text.push('\n');
            text.extend(piece.chars().take(200));
        }
    }
    text.chars().take(MOST_WORDS).collect()
}

/// Moments, in milliseconds, where a part has to begin. The high point counts
/// more than the sections around it.
fn marks(order: &TrackOrder) -> Vec<i64> {
    let total = i64::from(order.seconds) * 1000;
    let mut marks: Vec<i64> = Vec::new();
    let sections = order
        .sections
        .iter()
        .map(|(from, _, _)| from.saturating_mul(1000));
    for mark in order.peak.into_iter().chain(sections).map(i64::from) {
        let far = |other: i64| (mark - other).abs() >= SHORTEST_MS;
        if far(0) && far(total) && (0..total).contains(&mark) && marks.iter().all(|m| far(*m)) {
            marks.push(mark);
        }
    }
    marks.sort_unstable();
    marks
}

/// One part of a plan and where it begins.
#[derive(Clone)]
struct Part {
    from: i64,
    /// Somebody wanted a part to begin exactly here.
    fixed: bool,
    chunk: Value,
}

/// `plan` with its parts moved to `marks`, exactly `total` long and without
/// singing. `None` when the answer is not a plan of this kind.
/// `peak` in milliseconds.
fn fit(plan: &Value, total: i64, marks: &[i64], peak: Option<u32>) -> Option<Value> {
    let chunks: Vec<(&Value, i64)> = plan["chunks"]
        .as_array()?
        .iter()
        .filter(|c| c["positive_styles"].is_array())
        .filter_map(|c| Some((c, c["duration_ms"].as_i64().filter(|d| *d > 0)?)))
        .collect();
    let planned: i64 = chunks.iter().map(|(_, long)| long).sum();
    if planned == 0 {
        return None;
    }
    let mut at = 0;
    let mut parts: Vec<Part> = Vec::new();
    for (chunk, long) in chunks {
        parts.push(Part {
            from: at * total / planned,
            fixed: false,
            chunk: chunk.clone(),
        });
        at += long;
    }
    parts[0].fixed = true;
    let mut last = 0;
    for mark in marks {
        let near = (last + 1..parts.len())
            .filter(|i| (parts[*i].from - mark).abs() <= NEAR_MS)
            .min_by_key(|i| (parts[*i].from - mark).abs());
        last = match near {
            Some(i) => i,
            None => {
                let i = parts
                    .iter()
                    .rposition(|p| p.from < *mark)
                    .map_or(1, |i| i + 1)
                    .max(last + 1);
                let twin = parts[i - 1].clone();
                parts.insert(i, twin);
                i
            }
        };
        parts[last].from = *mark;
        parts[last].fixed = true;
        tidy(&mut parts, total, SHORTEST_MS);
        last = parts.iter().position(|p| p.from == *mark)?;
    }
    tidy(&mut parts, total, SHORTEST_MS);
    let mut shortest = SHORTEST_MS;
    while parts.len() > MOST_PARTS && shortest < 60_000 {
        shortest += 1_000;
        tidy(&mut parts, total, shortest);
    }
    let ends: Vec<i64> = parts
        .iter()
        .skip(1)
        .map(|p| p.from)
        .chain([total])
        .collect();
    let peak = peak.map(i64::from).filter(|p| *p > 0);
    let mut fitted = Vec::new();
    for (part, end) in parts.iter().zip(ends) {
        let high = peak == Some(part.from);
        let long = end - part.from;
        // Longer than a part may be: the same again.
        let pieces = (long + LONGEST_MS - 1) / LONGEST_MS;
        for n in 0..pieces {
            let piece = long * (n + 1) / pieces - long * n / pieces;
            fitted.push(dressed(&part.chunk, piece, fitted.is_empty(), high));
        }
    }
    (fitted.len() <= MOST_PARTS).then(|| json!({ "chunks": fitted }))
}

/// Leave out parts shorter than `shortest`. Fixed beginnings stay where they
/// are; the part before or after takes the room.
fn tidy(parts: &mut Vec<Part>, total: i64, shortest: i64) {
    let mut i = 0;
    while i < parts.len() {
        let next = parts.get(i + 1).map_or(total, |p| p.from);
        if next - parts[i].from >= shortest || parts.len() == 1 {
            i += 1;
            continue;
        }
        if !parts[i].fixed {
            parts.remove(i);
        } else if parts.get(i + 1).is_some_and(|p| !p.fixed) {
            // What comes next begins here instead.
            let from = parts[i].from;
            parts.remove(i);
            parts[i].from = from;
            parts[i].fixed = true;
        } else {
            i += 1;
            continue;
        }
        i = i.saturating_sub(1);
    }
}

/// A part as it is sent: how long, without words to sing, and louder where the
/// high point is.
fn dressed(chunk: &Value, long: i64, first: bool, high: bool) -> Value {
    let styles = |field: &str| -> Vec<String> {
        chunk[field]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(Value::as_str)
            .map(|s| plain(s, 200))
            .filter(|s| !s.is_empty())
            .collect()
    };
    let with = |mut all: Vec<String>, more: &[&str]| -> Vec<String> {
        all.retain(|s| !more.contains(&s.as_str()) && !HIGH.contains(&s.as_str()));
        all.truncate(MOST_STYLES - more.len());
        all.extend(more.iter().map(|s| (*s).to_owned()));
        all
    };
    let mut wanted: Vec<&str> = Vec::new();
    if first {
        wanted.extend(["instrumental", "great production quality"]);
    }
    if high {
        wanted.extend(HIGH);
    }
    json!({
        "text": without_words(chunk["text"].as_str().unwrap_or_default()),
        "duration_ms": long,
        "positive_styles": with(styles("positive_styles"), &wanted),
        "negative_styles": with(styles("negative_styles"), &["vocals", "singing", "spoken word"]),
        "context_adherence": chunk["context_adherence"]
            .as_str()
            .filter(|how| ["low", "medium"].contains(how))
            .unwrap_or("high"),
    })
}

/// An earlier plan without its high point, which may move in the next take.
fn without_high(plan: &Value) -> Value {
    let mut plan = plan.clone();
    for chunk in plan["chunks"].as_array_mut().into_iter().flatten() {
        if let Some(styles) = chunk["positive_styles"].as_array_mut() {
            styles.retain(|s| !s.as_str().is_some_and(|s| HIGH.contains(&s)));
        }
    }
    plan
}

/// The same plan for music with a choir, which still has nothing to say.
fn with_choir(mut plan: Value) -> Value {
    for chunk in plan["chunks"].as_array_mut().into_iter().flatten() {
        for (field, no, yes) in [
            ("positive_styles", "instrumental", "wordless choir"),
            ("negative_styles", "vocals", "lead vocals"),
            ("negative_styles", "singing", "lyrics"),
        ] {
            for style in chunk[field].as_array_mut().into_iter().flatten() {
                if style == no {
                    *style = yes.into();
                }
            }
        }
    }
    plan
}

/// The name of a part and directions in braces; lines to sing are left out.
fn without_words(text: &str) -> String {
    let kept: Vec<String> = text
        .lines()
        .map(str::trim)
        .filter(|l| {
            (l.starts_with('[') && l.ends_with(']')) || (l.starts_with('{') && l.ends_with('}'))
        })
        .map(|l| plain(l, 100))
        .take(30)
        .collect();
    if kept.is_empty() {
        "[Instrumental]".to_owned()
    } else {
        kept.join("\n")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn plan(long: &[i64]) -> Value {
        let chunks: Vec<Value> = long
            .iter()
            .enumerate()
            .map(|(n, long)| {
                json!({
                    "text": format!("[Part {n}]\nLa la la\n{{soft hit}}"),
                    "duration_ms": long,
                    "positive_styles": [format!("style {n}")],
                    "negative_styles": ["vocals"],
                    "context_adherence": "medium",
                })
            })
            .collect();
        json!({ "chunks": chunks })
    }

    /// Where the parts begin, which part of the plan they were, and the length.
    fn shape(fitted: &Value) -> (Vec<(i64, String)>, i64) {
        let mut at = 0;
        let mut all = Vec::new();
        for chunk in fitted["chunks"].as_array().unwrap() {
            let long = chunk["duration_ms"].as_i64().unwrap();
            assert!((SHORTEST_MS..=LONGEST_MS).contains(&long), "{long}");
            all.push((at, chunk["positive_styles"][0].as_str().unwrap().to_owned()));
            at += long;
        }
        (all, at)
    }

    fn fitted(long: &[i64], total: i64, marks: &[i64], peak: Option<u32>) -> Vec<(i64, String)> {
        let (all, end) = shape(&fit(&plan(long), total, marks, peak).unwrap());
        assert_eq!(end, total);
        all
    }

    fn at(list: &[(i64, &str)]) -> Vec<(i64, String)> {
        list.iter().map(|(a, s)| (*a, (*s).to_owned())).collect()
    }

    #[test]
    fn a_part_begins_exactly_at_the_high_point() {
        // The nearest part moves there.
        assert_eq!(
            fitted(&[10_000, 10_000, 20_000], 40_000, &[17_500], Some(17_500)),
            at(&[(0, "style 0"), (10_000, "style 1"), (17_500, "style 2")])
        );
        // Nothing near: a part is cut in two.
        assert_eq!(
            fitted(&[30_000, 10_000], 40_000, &[15_000], Some(15_000)),
            at(&[(0, "style 0"), (15_000, "style 0"), (30_000, "style 1")])
        );
        // The plan came in another length than ordered.
        assert_eq!(
            fitted(&[10_000, 10_000], 42_000, &[], None),
            at(&[(0, "style 0"), (21_000, "style 1")])
        );
    }

    #[test]
    fn parts_that_would_be_too_short_give_their_room_away() {
        assert_eq!(
            fitted(&[10_000, 4_000, 4_000, 22_000], 40_000, &[12_000], None),
            at(&[(0, "style 0"), (12_000, "style 2"), (18_000, "style 3")])
        );
        // Whatever the plan and the moments are, the rules of the service hold.
        for a in [1_000, 3_000, 9_000, 50_000] {
            for b in [500, 3_000, 20_000] {
                for marks in [
                    vec![3_000],
                    vec![3_000, 6_000, 9_000],
                    vec![5_000, 57_000],
                    vec![20_000, 23_000, 40_000],
                ] {
                    let all = fitted(&[a, b, a, b, b, a], 60_000, &marks, None);
                    for mark in marks {
                        assert!(all.iter().any(|(at, _)| *at == mark), "{mark} {all:?}");
                    }
                }
            }
        }
    }

    #[test]
    fn long_and_crowded_plans_fit_too() {
        assert_eq!(fitted(&[300_000], 300_000, &[], None).len(), 3);
        let many = vec![4_000; 40];
        assert!(fitted(&many, 160_000, &[70_000], None).len() <= MOST_PARTS);
    }

    #[test]
    fn nobody_sings() {
        let made = fit(&plan(&[10_000, 30_000]), 40_000, &[10_000], Some(10_000)).unwrap();
        let first = &made["chunks"][0];
        assert_eq!(first["text"], "[Part 0]\n{soft hit}");
        assert_eq!(
            first["negative_styles"],
            json!(["vocals", "singing", "spoken word"])
        );
        assert_eq!(first["context_adherence"], "medium");
        let high = made["chunks"][1]["positive_styles"].to_string();
        assert!(high.contains("high point") && !first.to_string().contains("high point"));
        assert_eq!(without_words("oh yeah"), "[Instrumental]");
        let sung = with_choir(made.clone());
        assert_eq!(
            sung["chunks"][0]["negative_styles"],
            json!(["lead vocals", "lyrics", "spoken word"])
        );
        // In another take the high point may be somewhere else.
        assert!(!without_high(&made).to_string().contains("high point"));
        let moved = fit(&made, 40_000, &[20_000], Some(20_000)).unwrap();
        assert_eq!(moved.to_string().matches("high point").count(), 1);
    }

    #[test]
    fn other_answers_are_not_plans() {
        for other in [
            json!({}),
            json!({ "chunks": [] }),
            json!({ "chunks": [{ "song_id": "x", "range": {} }] }),
            json!({ "sections": [{ "duration_ms": 10_000 }] }),
        ] {
            assert!(fit(&other, 40_000, &[], None).is_none(), "{other}");
        }
    }

    #[test]
    fn the_high_point_wins_over_a_section_beside_it() {
        let order = TrackOrder {
            seconds: 40,
            peak: Some(18_000),
            sections: vec![
                (0, 10, "calm".into()),
                (10, 17, "build".into()),
                (17, 39, "high".into()),
                (39, 40, "end".into()),
            ],
            ..TrackOrder::default()
        };
        assert_eq!(marks(&order), [10_000, 18_000]);
    }

    #[test]
    fn a_key_goes_only_where_it_belongs() {
        assert!(Eleven::new("  sk_0123456789 ").is_some());
        for wrong in [
            "",
            "short",
            "with space in it",
            "with\nnew-line",
            "kľúč-kľúč",
        ] {
            assert!(Eleven::new(wrong).is_none(), "{wrong}");
        }
        assert!(Eleven::stand_in("http://127.0.0.1:5000", "sk_0123456789").is_some());
        for wrong in [
            "http://example.com",
            "http://127.0.0.1:5000/x",
            "http://127.0.0.1:80@example.com",
            "https://127.0.0.1:5000",
        ] {
            assert!(
                Eleven::stand_in(wrong, "sk_0123456789").is_none(),
                "{wrong}"
            );
        }
    }

    #[test]
    fn refusals_say_what_to_do() {
        let no = |number, body: &str| refusal(number, body.as_bytes());
        let status = |s: &str| format!(r#"{{"detail":{{"status":"{s}","message":"x"}}}}"#);
        assert_eq!(no(401, &status("invalid_api_key")), Trouble::Refused);
        assert_eq!(no(401, &status("missing_permissions")), Trouble::NotAllowed);
        assert_eq!(no(401, &status("quota_exceeded")), Trouble::Limit);
        assert_eq!(
            no(403, r#"{"detail":{"code":"paid_plan_required"}}"#),
            Trouble::Limit
        );
        assert_eq!(no(402, ""), Trouble::Limit);
        assert_eq!(no(429, "not json"), Trouble::Busy);
        assert_eq!(
            no(
                400,
                r#"{"detail":{"status":"bad_prompt","data":{"prompt_suggestion":"An epic\nballad"}}}"#
            ),
            Trouble::Words("An epic ballad".into())
        );
        assert!(matches!(
            no(422, r#"{"detail":[{"msg":"x"}]}"#),
            Trouble::Failed(why) if why.starts_with(NOT_TAKEN)
        ));
        assert!(matches!(no(500, ""), Trouble::Failed(why) if !why.starts_with(NOT_TAKEN)));
    }
}
