//! Pure telemetry time series built from SRT-cue / legacy-text-sample claims.
//! Recorded channels are kept verbatim; speed, heading and distance are
//! **derived** from consecutive GPS fixes and are always marked
//! [`Derivation::Derived`], never `Certain`. Integer arithmetic only.
//!
//! # Derivation (documented formula and units)
//!
//! For consecutive fixes `(φ1, λ1)` at `t1` and `(φ2, λ2)` at `t2`
//! (degrees, converted to integer nano-degrees, so 0.1 mm of latitude):
//!
//! * `Δφ = φ2 − φ1`, `Δλ = λ2 − λ1` wrapped into (−180°, 180°].
//! * Local tangent plane on the mean-radius sphere (R = 6 371 008.8 m,
//!   111 194.927 m per degree): `north = Δφ·K`, `east = Δλ·K·cos φm` where
//!   `φm = (φ1 + φ2)/2` and `cos` is a 1° table with linear interpolation
//!   (relative error < 4·10⁻⁵). For steps of a few hundred metres this
//!   equals the great-circle distance to far better than GPS noise.
//! * step distance (m) `= hypot(north, east)`, with millimetre resolution.
//! * speed (m/s) `= step distance / (t2 − t1)` with `t` exact rationals.
//! * heading (degrees, clockwise from true north, `[0, 360)`)
//!   `= atan2(east, north)` through a 1/256 arctangent table (error < 1e-4°),
//!   rounded to 0.001°. Heading is the direction of travel, not the yaw.
//! * cumulative distance (m) is the sum of accepted step distances.
//!
//! # Rules
//!
//! * Samples are keyed by exact source time (rational ticks/timescale);
//!   input order does not matter and mixed timescales compare exactly.
//! * Several claims for one field at one instant: the first one wins and the
//!   rest count as `duplicate_claims`.
//! * A pair of fixes more than [`MAX_GAP_SECONDS`] apart is a gap: nothing is
//!   derived across it (`gaps`) and the distance is *not* interpolated.
//! * A step faster than [`MAX_PLAUSIBLE_MM_PER_S`] is a GPS glitch and is
//!   rejected (`rejected_steps`); the later fix still becomes the new anchor.
//! * Steps shorter than [`MIN_HEADING_STEP_MM`] have speed and distance but no
//!   heading: a hovering drone has no direction of travel.
//! * Samples without a fix keep their other channels and derive nothing.
use crate::{Claim, Field, Rational, ReadBudget, SourceTime, Value};
use serde::Serialize;
use std::cmp::Ordering;

pub const MAX_GAP_SECONDS: i64 = 5;
pub const MAX_PLAUSIBLE_MM_PER_S: i128 = 100_000;
pub const MIN_HEADING_STEP_MM: i128 = 500;
const MM_PER_DEGREE: i128 = 111_194_927;
const NANO: i128 = 1_000_000_000;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
pub enum Derivation {
    Recorded,
    Derived,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
pub struct GpsFix {
    pub latitude: Rational,
    pub longitude: Rational,
}

/// Motion derived from the previous accepted fix to this sample's fix.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
pub struct DerivedMotion {
    /// Always [`Derivation::Derived`].
    pub derivation: Derivation,
    pub step_m: Rational,
    pub speed_mps: Rational,
    /// `None` for steps below [`MIN_HEADING_STEP_MM`].
    pub heading_deg: Option<Rational>,
    pub cumulative_m: Rational,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct TelemetrySample {
    pub time: SourceTime,
    pub fix: Option<GpsFix>,
    pub abs_alt_m: Option<Rational>,
    pub rel_alt_m: Option<Rational>,
    /// Recorded `H.S` / `V.S`, not derived.
    pub speed_h_mps: Option<Rational>,
    pub speed_v_mps: Option<Rational>,
    /// Recorded drone yaw (`F.PRY`), not a direction of travel.
    pub yaw_deg: Option<Rational>,
    pub derived: Option<DerivedMotion>,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize)]
pub struct TelemetrySeries {
    /// Strictly increasing in exact source time.
    pub samples: Vec<TelemetrySample>,
    pub duplicate_claims: usize,
    pub gaps: usize,
    pub rejected_steps: usize,
    /// Claims with no source time, a zero timescale or beyond the budget.
    pub skipped_claims: usize,
}

impl TelemetrySeries {
    pub fn fix_count(&self) -> usize {
        self.samples.iter().filter(|s| s.fix.is_some()).count()
    }
    pub fn total_distance_m(&self) -> Option<Rational> {
        self.samples
            .iter()
            .rev()
            .find_map(|s| s.derived.map(|d| d.cumulative_m))
    }
}

fn cmp_time(a: SourceTime, b: SourceTime) -> Ordering {
    (i128::from(a.ticks) * i128::from(b.timescale))
        .cmp(&(i128::from(b.ticks) * i128::from(a.timescale)))
}

/// Reduce `n/d` (d > 0) in i128 and narrow to a [`Rational`].
fn ratio(n: i128, d: i128) -> Option<Rational> {
    let (mut a, mut b) = (n.unsigned_abs(), d.unsigned_abs());
    while b != 0 {
        (a, b) = (b, a % b);
    }
    let a = i128::try_from(a).ok()?.max(1);
    Rational::new(i64::try_from(n / a).ok()?, u64::try_from(d / a).ok()?)
}

/// Round-half-away division for a positive divisor.
fn div_round(n: i128, d: i128) -> i128 {
    let half = d / 2;
    if n >= 0 {
        (n + half) / d
    } else {
        -((-n + half) / d)
    }
}

fn nano_degrees(v: Rational) -> i128 {
    div_round(i128::from(v.numerator) * NANO, i128::from(v.denominator))
}

pub fn build_telemetry_series(claims: &[Claim], budget: ReadBudget) -> TelemetrySeries {
    let mut series = TelemetrySeries::default();
    let usable = claims.len().min(budget.max_claims);
    series.skipped_claims = claims.len() - usable;
    let mut timed: Vec<(SourceTime, &Claim)> = Vec::with_capacity(usable);
    for claim in &claims[..usable] {
        match claim.provenance.time {
            Some(t) if t.timescale != 0 => timed.push((t, claim)),
            _ => series.skipped_claims += 1,
        }
    }
    // Stable: equal instants keep input order so "first claim wins" is defined.
    timed.sort_by(|a, b| cmp_time(a.0, b.0));
    let mut latitudes: Vec<Option<Rational>> = Vec::new();
    let mut longitudes: Vec<Option<Rational>> = Vec::new();
    for (time, claim) in timed {
        let new_instant = series
            .samples
            .last()
            .is_none_or(|s| cmp_time(s.time, time) != Ordering::Equal);
        if new_instant {
            if series.samples.len() >= budget.max_samples {
                series.skipped_claims += 1;
                continue;
            }
            series.samples.push(TelemetrySample {
                time,
                fix: None,
                abs_alt_m: None,
                rel_alt_m: None,
                speed_h_mps: None,
                speed_v_mps: None,
                yaw_deg: None,
                derived: None,
            });
            latitudes.push(None);
            longitudes.push(None);
        }
        let Value::Number { value, .. } = claim.value else {
            continue;
        };
        let last = series.samples.len() - 1;
        let sample = &mut series.samples[last];
        let slot = match claim.field {
            Field::Latitude => &mut latitudes[last],
            Field::Longitude => &mut longitudes[last],
            Field::AbsoluteAltitude => &mut sample.abs_alt_m,
            Field::RelativeAltitude => &mut sample.rel_alt_m,
            Field::HorizontalSpeed => &mut sample.speed_h_mps,
            Field::VerticalSpeed => &mut sample.speed_v_mps,
            Field::DroneYaw => &mut sample.yaw_deg,
            _ => continue,
        };
        if slot.is_some() {
            series.duplicate_claims += 1;
        } else {
            *slot = Some(value);
        }
    }
    for (i, sample) in series.samples.iter_mut().enumerate() {
        // Library callers may pass any claim: out-of-range coordinates are not a fix.
        if let (Some(latitude), Some(longitude)) = (latitudes[i], longitudes[i])
            && latitude.within(-90, 90)
            && longitude.within(-180, 180)
        {
            sample.fix = Some(GpsFix {
                latitude,
                longitude,
            });
        }
    }
    derive_motion(&mut series);
    series
}

fn derive_motion(series: &mut TelemetrySeries) {
    let mut anchor: Option<(usize, GpsFix)> = None;
    let mut cumulative_mm: i128 = 0;
    for i in 0..series.samples.len() {
        let Some(fix) = series.samples[i].fix else {
            continue;
        };
        let Some((j, previous)) = anchor.replace((i, fix)) else {
            // First fix: nothing travelled yet.
            continue;
        };
        let (t1, t2) = (series.samples[j].time, series.samples[i].time);
        let dt_num = i128::from(t2.ticks) * i128::from(t1.timescale)
            - i128::from(t1.ticks) * i128::from(t2.timescale);
        let dt_den = i128::from(t1.timescale) * i128::from(t2.timescale);
        if dt_num > i128::from(MAX_GAP_SECONDS) * dt_den {
            series.gaps += 1;
            continue;
        }
        let (north_mm, east_mm) = offset_mm(previous, fix);
        let step_mm = (isqrt(4 * (north_mm * north_mm + east_mm * east_mm)) + 1) / 2; // rounded
        // speed = step_mm / 1000 / (dt_num / dt_den)  [m/s]
        if step_mm * dt_den > MAX_PLAUSIBLE_MM_PER_S * dt_num {
            series.rejected_steps += 1;
            continue;
        }
        cumulative_mm += step_mm;
        let (Some(step_m), Some(speed_mps), Some(cumulative_m)) = (
            ratio(step_mm, 1000),
            ratio(step_mm * dt_den, 1000 * dt_num),
            ratio(cumulative_mm, 1000),
        ) else {
            continue;
        };
        let heading_deg = (step_mm >= MIN_HEADING_STEP_MM)
            .then(|| ratio(bearing_millidegrees(north_mm, east_mm), 1000))
            .flatten();
        series.samples[i].derived = Some(DerivedMotion {
            derivation: Derivation::Derived,
            step_m,
            speed_mps,
            heading_deg,
            cumulative_m,
        });
    }
}

/// (north, east) offset in millimetres from `a` to `b`.
fn offset_mm(a: GpsFix, b: GpsFix) -> (i128, i128) {
    let (lat1, lat2) = (nano_degrees(a.latitude), nano_degrees(b.latitude));
    let (lon1, lon2) = (nano_degrees(a.longitude), nano_degrees(b.longitude));
    let full = 360 * NANO;
    let mut dlon = (lon2 - lon1) % full;
    if dlon > full / 2 {
        dlon -= full;
    } else if dlon <= -full / 2 {
        dlon += full;
    }
    let north = div_round((lat2 - lat1) * MM_PER_DEGREE, NANO);
    let east = div_round(
        div_round(dlon * MM_PER_DEGREE, NANO) * cos_nano((lat1 + lat2) / 2),
        NANO,
    );
    (north, east)
}

/// cos(latitude) × 10⁹ for a latitude in nano-degrees, 1° table + lerp.
fn cos_nano(latitude_nano: i128) -> i128 {
    let a = latitude_nano.abs().min(90 * NANO);
    let whole = usize::try_from(a / NANO).unwrap_or(90);
    let frac = a % NANO;
    let lo = i128::from(COS_NANO[whole]);
    let hi = i128::from(COS_NANO[(whole + 1).min(90)]);
    lo + div_round((hi - lo) * frac, NANO)
}

/// Clockwise-from-north bearing in whole millidegrees, `[0, 360000)`.
fn bearing_millidegrees(north: i128, east: i128) -> i128 {
    let (n, e) = (north.abs(), east.abs());
    if n == 0 && e == 0 {
        return 0;
    }
    let (small, large) = if e <= n { (e, n) } else { (n, e) };
    // atan(small/large) in micro-degrees; ratio in 1/2^20 steps.
    let r = (small << 20) / large;
    let (index, frac) = (usize::try_from(r >> 12).unwrap_or(256), r & 0xfff);
    let lo = i128::from(ATAN_MICRODEG[index]);
    let hi = i128::from(ATAN_MICRODEG[(index + 1).min(256)]);
    let atan = lo + div_round((hi - lo) * frac, 4096);
    // Angle from the north axis inside the first quadrant.
    let first = if e <= n { atan } else { 90_000_000 - atan };
    let micro = match (north >= 0, east >= 0) {
        (true, true) => first,
        (false, true) => 180_000_000 - first,
        (false, false) => 180_000_000 + first,
        (true, false) => 360_000_000 - first,
    };
    div_round(micro, 1000) % 360_000
}

fn isqrt(n: i128) -> i128 {
    if n < 2 {
        return n;
    }
    let mut x = 1i128 << ((128 - n.leading_zeros()).div_ceil(2));
    loop {
        let y = (x + n / x) / 2;
        if y >= x {
            return x;
        }
        x = y;
    }
}

const COS_NANO: [i64; 91] = [
    1000000000, 999847695, 999390827, 998629535, 997564050, 996194698, 994521895, 992546152,
    990268069, 987688341, 984807753, 981627183, 978147601, 974370065, 970295726, 965925826,
    961261696, 956304756, 951056516, 945518576, 939692621, 933580426, 927183855, 920504853,
    913545458, 906307787, 898794046, 891006524, 882947593, 874619707, 866025404, 857167301,
    848048096, 838670568, 829037573, 819152044, 809016994, 798635510, 788010754, 777145961,
    766044443, 754709580, 743144825, 731353702, 719339800, 707106781, 694658370, 681998360,
    669130606, 656059029, 642787610, 629320391, 615661475, 601815023, 587785252, 573576436,
    559192903, 544639035, 529919264, 515038075, 500000000, 484809620, 469471563, 453990500,
    438371147, 422618262, 406736643, 390731128, 374606593, 358367950, 342020143, 325568154,
    309016994, 292371705, 275637356, 258819045, 241921896, 224951054, 207911691, 190808995,
    173648178, 156434465, 139173101, 121869343, 104528463, 87155743, 69756474, 52335956, 34899497,
    17452406, 0,
];
const ATAN_MICRODEG: [i64; 257] = [
    0, 223811, 447614, 671404, 895174, 1118916, 1342624, 1566291, 1789911, 2013475, 2236979,
    2460415, 2683775, 2907054, 3130245, 3353340, 3576334, 3799220, 4021990, 4244639, 4467159,
    4689544, 4911788, 5133884, 5355825, 5577605, 5799218, 6020656, 6241914, 6462986, 6683864,
    6904543, 7125016, 7345278, 7565321, 7785140, 8004729, 8224081, 8443191, 8662052, 8880659,
    9099006, 9317086, 9534894, 9752425, 9969672, 10186630, 10403293, 10619655, 10835712, 11051457,
    11266885, 11481991, 11696770, 11911215, 12125323, 12339087, 12552503, 12765566, 12978270,
    13190611, 13402583, 13614183, 13825404, 14036243, 14246695, 14456755, 14666419, 14875682,
    15084540, 15292988, 15501022, 15708638, 15915832, 16122599, 16328936, 16534838, 16740302,
    16945323, 17149899, 17354025, 17557697, 17760912, 17963666, 18165957, 18367779, 18569131,
    18770008, 18970408, 19170327, 19369762, 19568710, 19767169, 19965134, 20162604, 20359575,
    20556045, 20752011, 20947471, 21142421, 21336859, 21530784, 21724192, 21917080, 22109448,
    22301293, 22492612, 22683403, 22873665, 23063395, 23252592, 23441254, 23629378, 23816963,
    24004008, 24190510, 24376469, 24561882, 24746748, 24931066, 25114835, 25298053, 25480718,
    25662830, 25844388, 26025389, 26205835, 26385722, 26565051, 26743821, 26922030, 27099677,
    27276763, 27453287, 27629247, 27804643, 27979474, 28153741, 28327442, 28500577, 28673146,
    28845149, 29016584, 29187453, 29357754, 29527487, 29696653, 29865250, 30033280, 30200743,
    30367637, 30533964, 30699723, 30864914, 31029538, 31193595, 31357085, 31520009, 31682366,
    31844157, 32005383, 32166044, 32326140, 32485672, 32644640, 32803045, 32960888, 33118169,
    33274888, 33431047, 33586646, 33741685, 33896167, 34050090, 34203457, 34356267, 34508523,
    34660224, 34811372, 34961967, 35112011, 35261505, 35410448, 35558844, 35706691, 35853993,
    36000749, 36146961, 36292630, 36437757, 36582343, 36726389, 36869898, 37012869, 37155304,
    37297204, 37438572, 37579407, 37719711, 37859486, 37998732, 38137452, 38275647, 38413317,
    38550465, 38687092, 38823199, 38958787, 39093859, 39228415, 39362457, 39495987, 39629005,
    39761514, 39893515, 40025010, 40156000, 40286486, 40416470, 40545954, 40674940, 40803428,
    40931420, 41058919, 41185925, 41312441, 41438467, 41564006, 41689058, 41813627, 41937713,
    42061318, 42184443, 42307091, 42429263, 42550960, 42672185, 42792939, 42913223, 43033039,
    43152390, 43271276, 43389699, 43507662, 43625165, 43742211, 43858801, 43974936, 44090620,
    44205852, 44320635, 44434971, 44548861, 44662308, 44775312, 44887875, 45000000,
];

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{Unit, number};

    const BUDGET: ReadBudget = ReadBudget {
        max_bytes: 1 << 20,
        max_samples: 1000,
        max_claims: 10_000,
        max_boxes: 100,
    };
    fn at(ms: i64) -> SourceTime {
        SourceTime {
            ticks: ms,
            timescale: 1000,
        }
    }
    fn dec(s: &str) -> Rational {
        Rational::decimal(s).unwrap()
    }
    fn fix(t: SourceTime, lat: &str, lon: &str) -> Vec<Claim> {
        [(Field::Latitude, lat), (Field::Longitude, lon)]
            .into_iter()
            .map(|(f, v)| number(f, dec(v), Unit::Degrees, "test", "t".into(), Some(t)))
            .collect()
    }
    fn motion(series: &TelemetrySeries, i: usize) -> DerivedMotion {
        series.samples[i].derived.unwrap()
    }
    /// value × 1000, rounded, for readable integer assertions.
    fn milli(r: Rational) -> i128 {
        div_round(i128::from(r.numerator) * 1000, i128::from(r.denominator))
    }
    fn track(points: &[(i64, &str, &str)]) -> TelemetrySeries {
        let claims: Vec<Claim> = points
            .iter()
            .flat_map(|&(t, la, lo)| fix(at(t), la, lo))
            .collect();
        build_telemetry_series(&claims, BUDGET)
    }

    #[test]
    fn due_north_east_south_west_have_known_headings_and_distances() {
        // 0.00001° of latitude = 1.1119 m.
        for (lat, lon, heading) in [
            ("48.00001", "17.0", 0),
            ("48.0", "17.00001", 90),
            ("47.99999", "17.0", 180),
            ("48.0", "16.99999", 270),
        ] {
            let s = track(&[(0, "48.0", "17.0"), (1000, lat, lon)]);
            let m = motion(&s, 1);
            assert_eq!(m.derivation, Derivation::Derived);
            let step = milli(m.step_m);
            let expected = if heading % 180 == 0 { 1112 } else { 744 }; // × cos 48°
            assert!((step - expected).abs() <= 1, "{lat} {lon}: {step}");
            assert_eq!(milli(m.heading_deg.unwrap()) / 1000, heading, "{lat} {lon}");
            assert_eq!(milli(m.speed_mps), step);
        }
    }
    #[test]
    fn diagonal_and_exact_unit_values() {
        // At the equator equal degree offsets are equal metres: 45°, √2 × 1112 mm.
        let s = track(&[(0, "0.0", "0.0"), (1000, "0.00001", "0.00001")]);
        let m = motion(&s, 1);
        assert_eq!(milli(m.heading_deg.unwrap()), 45_000);
        assert_eq!(milli(m.step_m), 1573);
        // Exact rational speed: 2 s, 3.000 m north.
        let s = track(&[(0, "0.0", "0.0"), (2000, "0.0000269789", "0.0")]);
        assert_eq!(milli(motion(&s, 1).speed_mps), 1500);
        let s = track(&[
            (0, "0", "0"),
            (1000, "0.0001", "0.0001"),
            (2000, "0.0002", "0.0001"),
        ]);
        assert_eq!(
            s.samples[1].derived.unwrap().cumulative_m,
            motion(&s, 1).step_m
        );
        let total = s.total_distance_m().unwrap();
        assert_eq!(
            milli(total),
            milli(motion(&s, 1).step_m) + milli(motion(&s, 2).step_m)
        );
    }
    #[test]
    fn heading_table_matches_quadrants_and_small_angles() {
        let cases: [(i128, i128, i128); 8] = [
            (1000, 0, 0),
            (1000, 1000, 45_000),
            (0, 1000, 90_000),
            (-1000, 1000, 135_000),
            (-1000, 0, 180_000),
            (-1000, -1000, 225_000),
            (0, -1000, 270_000),
            (1000, -1000, 315_000),
        ];
        for (n, e, want) in cases {
            assert_eq!(bearing_millidegrees(n, e), want, "{n},{e}");
        }
        // 3-4-5 triangle: atan(3/4) = 36.8699°, atan(4/3) = 53.1301°.
        assert!((bearing_millidegrees(4000, 3000) - 36_870).abs() <= 1);
        assert!((bearing_millidegrees(3000, 4000) - 53_130).abs() <= 1);
        // Just west of north must not wrap to 0.
        assert_eq!(bearing_millidegrees(1_000_000, -10), 359_999);
    }
    #[test]
    fn zero_motion_has_speed_zero_and_no_heading() {
        let s = track(&[
            (0, "48.0", "17.0"),
            (1000, "48.0", "17.0"),
            (2000, "48.0", "17.0"),
        ]);
        for i in 1..3 {
            let m = motion(&s, i);
            assert_eq!(milli(m.step_m), 0);
            assert_eq!(milli(m.speed_mps), 0);
            assert_eq!(m.heading_deg, None);
        }
        assert_eq!(milli(s.total_distance_m().unwrap()), 0);
        assert!(s.samples[0].derived.is_none());
    }
    #[test]
    fn jitter_below_threshold_has_no_heading() {
        let s = track(&[(0, "48.0", "17.0"), (1000, "48.000002", "17.0")]); // 0.22 m
        let m = motion(&s, 1);
        assert_eq!(m.heading_deg, None);
        assert_eq!(milli(m.step_m), 222);
    }
    #[test]
    fn gap_is_not_bridged_but_series_continues() {
        let s = track(&[
            (0, "48.0", "17.0"),
            (1000, "48.00001", "17.0"),
            (9000, "48.001", "17.0"), // 8 s later
            (10_000, "48.00101", "17.0"),
        ]);
        assert_eq!(s.gaps, 1);
        assert!(s.samples[2].derived.is_none());
        let after = motion(&s, 3);
        // Cumulative holds only accepted steps: 1.112 + 1.112.
        assert_eq!(milli(after.cumulative_m), 2224);
        // Exactly five seconds is still a valid pair.
        let s = track(&[(0, "48.0", "17.0"), (5000, "48.00005", "17.0")]);
        assert_eq!(s.gaps, 0);
        assert!(s.samples[1].derived.is_some());
    }
    #[test]
    fn duplicates_and_unsorted_input_are_exact() {
        let mut claims = fix(at(2000), "48.00002", "17.0");
        claims.extend(fix(at(0), "48.0", "17.0"));
        claims.extend(fix(at(1000), "48.00001", "17.0"));
        // Same instant as t=1000 on a different timescale, different value.
        claims.extend(fix(
            SourceTime {
                ticks: 30_000,
                timescale: 30_000,
            },
            "49.0",
            "17.0",
        ));
        let s = build_telemetry_series(&claims, BUDGET);
        assert_eq!(s.samples.len(), 3);
        assert_eq!(s.duplicate_claims, 2);
        let times: Vec<_> = s.samples.iter().map(|x| x.time.ticks).collect();
        assert_eq!(times, [0, 1000, 2000]);
        assert_eq!(s.samples[1].fix.unwrap().latitude, dec("48.00001"));
        assert_eq!(s.rejected_steps, 0);
    }
    #[test]
    fn missing_fix_untimed_and_zero_timescale_claims() {
        let mut claims = fix(at(0), "48.0", "17.0");
        claims.push(number(
            Field::Latitude,
            dec("48.5"),
            Unit::Degrees,
            "t",
            "t".into(),
            Some(at(1000)),
        )); // lat only
        claims.push(number(
            Field::HorizontalSpeed,
            dec("3.5"),
            Unit::MetersPerSecond,
            "t",
            "t".into(),
            Some(at(1000)),
        ));
        claims.extend(fix(at(2000), "48.00002", "17.0"));
        claims.push(number(
            Field::Iso,
            dec("100"),
            Unit::Scalar,
            "t",
            "t".into(),
            None,
        ));
        claims.push(number(
            Field::Iso,
            dec("100"),
            Unit::Scalar,
            "t",
            "t".into(),
            Some(SourceTime {
                ticks: 1,
                timescale: 0,
            }),
        ));
        let s = build_telemetry_series(&claims, BUDGET);
        assert_eq!(s.skipped_claims, 2);
        assert_eq!(s.samples.len(), 3);
        assert!(s.samples[1].fix.is_none());
        assert_eq!(s.samples[1].speed_h_mps, Some(dec("3.5")));
        assert_eq!(s.fix_count(), 2);
        // The pair spans the fix-less sample: 2 s, 2.224 m.
        assert_eq!(milli(motion(&s, 2).speed_mps), 1112);
    }
    #[test]
    fn glitch_jump_is_rejected_and_antimeridian_wraps() {
        let s = track(&[
            (0, "48.0", "17.0"),
            (1000, "48.01", "17.0"), // 1.1 km in 1 s
            (2000, "48.01001", "17.0"),
        ]);
        assert_eq!(s.rejected_steps, 1);
        assert!(s.samples[1].derived.is_none());
        assert_eq!(milli(motion(&s, 2).step_m), 1112);
        let s = track(&[(0, "0.0", "179.99999"), (1000, "0.0", "-179.99999")]);
        let m = motion(&s, 1);
        assert_eq!(milli(m.step_m), 2224);
        assert_eq!(milli(m.heading_deg.unwrap()), 90_000);
    }
    #[test]
    fn recorded_channels_stay_recorded_and_yaw_is_not_heading() {
        let t = at(0);
        let claims = vec![
            number(
                Field::DroneYaw,
                dec("-12.5"),
                Unit::Degrees,
                "t",
                "t".into(),
                Some(t),
            ),
            number(
                Field::RelativeAltitude,
                dec("30.2"),
                Unit::Meters,
                "t",
                "t".into(),
                Some(t),
            ),
            number(
                Field::AbsoluteAltitude,
                dec("200.5"),
                Unit::Meters,
                "t",
                "t".into(),
                Some(t),
            ),
            number(
                Field::VerticalSpeed,
                dec("-1.5"),
                Unit::MetersPerSecond,
                "t",
                "t".into(),
                Some(t),
            ),
        ];
        let s = build_telemetry_series(&claims, BUDGET);
        let x = &s.samples[0];
        assert_eq!(x.yaw_deg, Some(dec("-12.5")));
        assert_eq!(x.rel_alt_m, Some(dec("30.2")));
        assert_eq!(x.abs_alt_m, Some(dec("200.5")));
        assert_eq!(x.speed_v_mps, Some(dec("-1.5")));
        assert!(x.derived.is_none() && x.fix.is_none());
    }
    #[test]
    fn budgets_and_empty_input() {
        assert_eq!(
            build_telemetry_series(&[], BUDGET),
            TelemetrySeries::default()
        );
        let claims: Vec<Claim> = (0..10)
            .flat_map(|i| fix(at(i * 1000), "48.0", "17.0"))
            .collect();
        let small = ReadBudget {
            max_samples: 4,
            ..BUDGET
        };
        let s = build_telemetry_series(&claims, small);
        assert_eq!(s.samples.len(), 4);
        assert!(s.skipped_claims >= 12);
        let small = ReadBudget {
            max_claims: 6,
            ..BUDGET
        };
        let s = build_telemetry_series(&claims, small);
        assert_eq!(s.samples.len(), 3);
        assert_eq!(s.skipped_claims, 14);
    }
    #[test]
    fn extreme_rationals_do_not_overflow() {
        let huge = Rational::new(i64::MAX, 1).unwrap();
        let claims: Vec<Claim> = [(0, "48.0"), (1000, "48.1")]
            .into_iter()
            .flat_map(|(t, v)| {
                vec![
                    number(
                        Field::Latitude,
                        dec(v),
                        Unit::Degrees,
                        "t",
                        "t".into(),
                        Some(at(t)),
                    ),
                    number(
                        Field::Longitude,
                        huge,
                        Unit::Degrees,
                        "t",
                        "t".into(),
                        Some(at(t)),
                    ),
                ]
            })
            .collect();
        let s = build_telemetry_series(&claims, BUDGET);
        assert_eq!(s.fix_count(), 0);
        let far = SourceTime {
            ticks: i64::MAX,
            timescale: u32::MAX,
        };
        let mut claims = fix(far, "10", "10");
        claims.extend(fix(
            SourceTime {
                ticks: i64::MIN,
                timescale: 1,
            },
            "11",
            "11",
        ));
        let _ = build_telemetry_series(&claims, BUDGET);
    }
    #[test]
    fn cos_table_is_close_at_odd_latitudes() {
        // cos(60°) = 0.5, cos(45.5°) = 0.700909...
        assert_eq!(cos_nano(60 * NANO), 500_000_000);
        assert!((cos_nano(45_500_000_000) - 700_909_264).abs() < 40_000);
        assert_eq!(cos_nano(-90 * NANO), 0);
        assert_eq!(isqrt(1_000_000_000_000), 1_000_000);
        assert_eq!(isqrt(99), 9);
    }
}
