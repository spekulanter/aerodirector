//! Surprises for whoever composes. A kind of music says what is usual; without
//! something unusual every track of a kind ends up as its brother.

use serde::Deserialize;

const IDEAS: &str = include_str!("../ideas.json");

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Lists {
    lead: Vec<String>,
    groove: Vec<String>,
    colour: Vec<String>,
    form: Vec<String>,
    harmony: Vec<String>,
}

/// Numbers that look random and are the same for the same seed.
pub(crate) struct Dice(u64);

impl Dice {
    pub(crate) const fn new(seed: u64) -> Self {
        Self(seed)
    }

    fn roll(&mut self) -> u64 {
        self.0 = self.0.wrapping_add(0x9E37_79B9_7F4A_7C15);
        let mut z = self.0;
        z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        z ^ (z >> 31)
    }

    /// A number below `n`, which is not 0.
    pub(crate) fn below(&mut self, n: usize) -> usize {
        usize::try_from(self.roll() % n.max(1) as u64).unwrap_or(0)
    }

    pub(crate) fn shuffle<T>(&mut self, all: &mut [T]) {
        for i in (1..all.len()).rev() {
            all.swap(i, self.below(i + 1));
        }
    }
}

/// Five short ideas in English, one each for the lead, the rhythm, the sound,
/// the form and the harmony, in this order. What is in `used` comes only when
/// nothing else is left.
pub fn ideas(seed: u32, used: &[String]) -> Vec<String> {
    let lists: Lists = serde_json::from_str(IDEAS).expect("the bundled ideas are tested");
    let mut dice = Dice::new(u64::from(seed));
    [
        lists.lead,
        lists.groove,
        lists.colour,
        lists.form,
        lists.harmony,
    ]
    .into_iter()
    .filter_map(|mut list| {
        dice.shuffle(&mut list);
        let fresh = list.iter().position(|idea| !used.contains(idea));
        (!list.is_empty()).then(|| list.swap_remove(fresh.unwrap_or(0)))
    })
    .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::BTreeSet;

    #[test]
    fn ideas_do_not_come_back_while_there_are_others() {
        let mut used = Vec::new();
        for seed in 0..12 {
            let five = ideas(seed, &used);
            assert_eq!(five.len(), 5);
            assert!(five.iter().all(|idea| !used.contains(idea)), "{five:?}");
            used.extend(five);
        }
        // The shortest list is empty now, and it goes on.
        assert_eq!(ideas(77, &used).len(), 5);
        assert_eq!(ideas(5, &[]), ideas(5, &[]));
        let first: BTreeSet<_> = (0..60)
            .map(|seed| ideas(seed, &[]).swap_remove(0))
            .collect();
        assert!(first.len() > 20, "{}", first.len());
    }

    #[test]
    fn ideas_are_plain_short_words() {
        let lists: Lists = serde_json::from_str(IDEAS).unwrap();
        let all = [
            lists.lead,
            lists.groove,
            lists.colour,
            lists.form,
            lists.harmony,
        ]
        .concat();
        let different: BTreeSet<_> = all.iter().collect();
        assert_eq!(different.len(), all.len());
        for idea in &all {
            assert!(idea.chars().count() < 90, "{idea}");
            assert!(
                idea.chars()
                    .all(|c| c.is_ascii_alphabetic() || " ,-'".contains(c)),
                "{idea}"
            );
        }
    }
}
