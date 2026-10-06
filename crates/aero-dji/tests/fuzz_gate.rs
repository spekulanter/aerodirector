//! Time-boxed mutation fuzz gate for the SRT families (SP-08 / ROADMAP:
//! "all SRT families parse without panic and fuzz for ten minutes each").
//!
//! `cargo-fuzz` needs a nightly toolchain and libFuzzer, which this pinned
//! stable toolchain does not provide, so this is a seeded, deterministic
//! mutation runner over the synthetic family fixtures. Each iteration derives
//! its RNG from (seed, iteration), so a failure is reproducible with
//! `AERO_FUZZ_SEED` and the printed iteration number.
//!
//! It is `#[ignore]`d in normal runs. Example (10 minutes, family 2b):
//!   AERO_FUZZ_FAMILY=2b AERO_FUZZ_SECONDS=600 \
//!     cargo test --release -p aero-dji --test fuzz_gate -- --ignored --nocapture
use aero_dji::{
    Claim, ReadBudget, ResolveInput, SourceTime, UserOverrides, build_telemetry_series, parse_srt,
    parse_telemetry_text, resolve_summary,
};
use std::time::{Duration, Instant};

const FAMILIES: [(&str, &str); 6] = [
    ("1", include_str!("fixtures/family1.srt")),
    ("2", include_str!("fixtures/family2.srt")),
    ("2b", include_str!("fixtures/family2b.srt")),
    ("2c", include_str!("fixtures/family2c.srt")),
    ("3", include_str!("fixtures/family3.srt")),
    ("3b", include_str!("fixtures/family3b.srt")),
];
const BUDGET: ReadBudget = ReadBudget {
    max_bytes: 64 * 1024,
    max_samples: 256,
    max_claims: 1024,
    max_boxes: 128,
};
const TOKENS: [&str; 24] = [
    "GPS(",
    "HOME(",
    "F.PRY(",
    "G.PRY(",
    "-->",
    "[latitude: ",
    "[longitude: ",
    "[color_md: ",
    "F/",
    "SS ",
    "H.S",
    "V.S",
    "FrameCnt: ",
    "DZOOM",
    "fnum: ",
    "shutter: 1/",
    "99999999999999999999",
    "1/0",
    "-0.0",
    "00:00:00,000",
    "\r\n\r\n",
    "<font>",
    "</font",
    "\u{feff}",
];

struct Rng(u64);
impl Rng {
    fn next(&mut self) -> u64 {
        self.0 ^= self.0 >> 12;
        self.0 ^= self.0 << 25;
        self.0 ^= self.0 >> 27;
        self.0.wrapping_mul(0x2545_F491_4F6C_DD1D)
    }
    fn below(&mut self, n: usize) -> usize {
        (self.next() % n.max(1) as u64) as usize
    }
}

fn mutate(rng: &mut Rng, base: &str) -> String {
    let mut bytes = base.as_bytes().to_vec();
    for _ in 0..=rng.below(8) {
        let len = bytes.len();
        match rng.below(8) {
            0 if len > 0 => {
                let i = rng.below(len);
                bytes[i] ^= 1 << rng.below(8);
            }
            1 if len > 0 => {
                let i = rng.below(len);
                bytes[i] = rng.next() as u8;
            }
            2 if len > 0 => {
                let a = rng.below(len);
                let b = (a + rng.below(64)).min(len);
                bytes.drain(a..b);
            }
            3 if len > 0 => {
                let a = rng.below(len);
                let b = (a + rng.below(128)).min(len);
                let chunk = bytes[a..b].to_vec();
                for _ in 0..=rng.below(20) {
                    bytes.splice(a..a, chunk.iter().copied());
                }
            }
            4 => {
                let at = rng.below(len + 1);
                let token = TOKENS[rng.below(TOKENS.len())];
                bytes.splice(at..at, token.bytes());
            }
            5 => {
                let at = rng.below(len + 1);
                let other = FAMILIES[rng.below(FAMILIES.len())].1.as_bytes();
                let a = rng.below(other.len());
                let b = (a + rng.below(256)).min(other.len());
                bytes.splice(at..at, other[a..b].iter().copied());
            }
            6 => bytes.truncate(rng.below(len + 1)),
            _ => {
                let at = rng.below(len + 1);
                let c = char::from_u32(rng.next() as u32 % 0x11_0000).unwrap_or('\u{fffd}');
                let mut buf = [0; 4];
                bytes.splice(at..at, c.encode_utf8(&mut buf).bytes());
            }
        }
    }
    String::from_utf8_lossy(&bytes).into_owned()
}

fn exercise(text: &str) -> usize {
    let cues = parse_srt(text, BUDGET);
    let mut claims: Vec<Claim> = cues.iter().flat_map(|c| c.claims.iter().cloned()).collect();
    claims.extend(parse_telemetry_text(
        text,
        SourceTime {
            ticks: 0,
            timescale: 30_000,
        },
        "fuzz",
        BUDGET,
    ));
    let series = build_telemetry_series(&claims, BUDGET);
    let summary = resolve_summary(ResolveInput {
        claims: &claims,
        ffprobe: None,
        telemetry: Some(&series),
        overrides: &UserOverrides::default(),
    });
    assert!(claims.len() <= 2 * BUDGET.max_claims);
    usize::from(summary.color_profile.is_some()) + series.samples.len()
}

#[test]
#[ignore = "time-boxed fuzz gate: set AERO_FUZZ_FAMILY and AERO_FUZZ_SECONDS"]
fn srt_family_fuzz() {
    let env = |k: &str| std::env::var(k).ok();
    let family = env("AERO_FUZZ_FAMILY").expect("AERO_FUZZ_FAMILY = 1|2|2b|2c|3|3b");
    let seconds: u64 = env("AERO_FUZZ_SECONDS").map_or(10, |s| s.parse().expect("seconds"));
    let seed: u64 = env("AERO_FUZZ_SEED").map_or(0x5EED_0008, |s| s.parse().expect("seed"));
    let base = FAMILIES
        .iter()
        .find(|(n, _)| *n == family)
        .expect("known family")
        .1;
    // The unmutated fixture must be accepted before anything else.
    assert!(exercise(base) > 0);
    let started = Instant::now();
    let limit = Duration::from_secs(seconds);
    let (mut iterations, mut checksum) = (0u64, 0usize);
    while started.elapsed() < limit {
        for _ in 0..64 {
            let mut rng = Rng(seed ^ iterations.wrapping_mul(0x9E37_79B9_7F4A_7C15) | 1);
            let input = mutate(&mut rng, base);
            let result = std::panic::catch_unwind(|| exercise(&input));
            match result {
                Ok(n) => checksum = checksum.wrapping_add(n),
                Err(panic) => {
                    eprintln!("FUZZ_PANIC family={family} seed={seed} iteration={iterations}");
                    eprintln!("input ({} bytes): {input:?}", input.len());
                    std::panic::resume_unwind(panic);
                }
            }
            iterations += 1;
        }
    }
    println!(
        "FUZZ_RESULT family={family} seed={seed} seconds_requested={seconds} seconds_actual={:.1} iterations={iterations} panics=0 checksum={checksum}",
        started.elapsed().as_secs_f64(),
    );
}
