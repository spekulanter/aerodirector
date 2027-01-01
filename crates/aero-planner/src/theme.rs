//! What a film is about, read from the words of the notes about its shots.

use serde::{Deserialize, Serialize};

/// Where a film plays and what happens in it. It decides which music suits.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Theme {
    /// Mountains, woods, water, sky.
    Nature,
    /// Villages, fields, churches.
    Country,
    City,
    /// Sport, races, cars, boats, people who move fast.
    Action,
    /// Coasts, holidays, sights.
    Travel,
    /// People one knows: a party, a garden, children.
    Family,
}

/// Beginnings of words without accents, in Slovak, Czech and English. A word
/// with a space at its end has to be whole.
const SIGNS: [(Theme, &str); 6] = [
    (
        Theme::Nature,
        "les |lesy |lesn|lesom |hora |hory |hor |horsk|kopec|kopce|jazer|riek|rieck|vodopad|skal|hmla |hmly |\
         hmle |more |oblak|udoli|dolin|zapad slnka|vychod slnka|lake|river|forest|wood|mountain|hill|sea |ocean|cliff|\
         waterfall|valley|cloud|fog|mist |sunset|sunrise|snow|sneh",
    ),
    (
        Theme::Country,
        "dedin|vidiek|obec |obce |pole |polia |poli |poliach |luka |luky |luke |repk|slnecnic|vinic|vinohrad|\
         kostol|farma |farmy |village|field|meadow|farm|vineyard|church|rural|countryside",
    ),
    (
        Theme::City,
        "mesto |mesta |meste |mestom |mestsk|velkomest|ulic|budov|mrakodrap|vezov|panelak|sidlisk|namest|\
         krizovatk|doprav|centrum |centra |nabrez|elektrick|city|cities|downtown|urban|skyline|skyscraper|building|street|\
         traffic|tower|crossroad|intersection|tram|rooftop|highway",
    ),
    (
        Theme::Action,
        "sport|zavod|pretek|sutaz|trening|auto |auta |autom |aut |autami |motork|motokros|motocykel|bicykl|cyklist|\
         bajk|biker|bike|lyziar|lyzov|snowboard|surf|skok|skace|skac|drift|bezec|bezci|futbal|ihrisk|stadion|\
         kajak|kanoe|kanoist|raft|divoka voda|divokej vode|plavec|clny |cln |stvorkol|race|racing|car |cars |motorbike|motorcycle|cyclist|\
         skier|skiing|jump|runner|football|soccer|stadium|kayak|canoe|whitewater|white water|rapids|athlete|skate|wake|\
         jet ski|speedboat|paddl",
    ),
    (
        Theme::Travel,
        "plaz |plaze |plazi |dovolenk|ostrov|pobrez|pristav|hotel|hrad |hradu |hradom |zamok |zamku |palm|pamiatk|beach|\
         island|coast|harbour|harbor|resort|castle|palm|landmark|old town|monument|lagoon|bay |boat|lod |lode ",
    ),
    (
        Theme::Family,
        "rodin|deti |detsk|dieta |oslav|svadb|narodenin|zahrad|priatel|bazen|piknik|grilov|family|kids |children|child |\
         wedding|party|birthday|garden|friends|pool |picnic|dog |pes ",
    ),
];

fn plain(text: &str) -> String {
    let mut out = String::from(" ");
    for c in text.to_lowercase().chars() {
        out.push(match c {
            'á' | 'ä' | 'à' | 'â' => 'a',
            'č' => 'c',
            'ď' => 'd',
            'é' | 'ě' | 'è' => 'e',
            'í' => 'i',
            'ĺ' | 'ľ' => 'l',
            'ň' => 'n',
            'ó' | 'ô' | 'ö' => 'o',
            'ŕ' | 'ř' => 'r',
            'š' => 's',
            'ť' => 't',
            'ú' | 'ů' | 'ü' => 'u',
            'ý' => 'y',
            'ž' => 'z',
            c if c.is_alphanumeric() => c,
            _ => ' ',
        });
    }
    out.push(' ');
    out
}

/// What the parts of a film are about, each with its length and its words. The
/// strongest comes first; what fills less than a quarter of it is left out.
/// Water, woods and sky are in nearly every film from a drone, so for the order
/// they count half: a town by a lake is a town.
pub fn themes_of<'a>(parts: impl Iterator<Item = (u32, &'a str)>) -> Vec<Theme> {
    let mut found = SIGNS.map(|(theme, _)| (theme, 0u64));
    let mut whole = 0u64;
    for (long, words) in parts {
        let words = plain(words);
        let hit =
            SIGNS.map(|(_, signs)| signs.split('|').any(|s| words.contains(&format!(" {s}"))));
        let hits = hit.iter().filter(|h| **h).count() as u64;
        if hits > 0 {
            whole += u64::from(long);
        }
        for (one, _) in found.iter_mut().zip(hit).filter(|(_, hit)| *hit) {
            // A part that could be many things says less about each.
            one.1 += u64::from(long) / hits;
        }
    }
    let mut strong: Vec<_> = found
        .into_iter()
        .filter(|(_, long)| *long > 0 && *long * 4 >= whole)
        .collect();
    strong.sort_by_key(|(theme, long)| {
        std::cmp::Reverse(if *theme == Theme::Nature {
            *long / 2
        } else {
            *long
        })
    });
    strong.into_iter().map(|(theme, _)| theme).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn about(words: &[&str]) -> Vec<Theme> {
        themes_of(words.iter().map(|w| (4_000, *w)))
    }

    #[test]
    fn a_film_says_what_it_is_about() {
        for (words, first) in [
            (
                &["Nočné mesto zhora", "križovatka s autami", "mrakodrapy"][..],
                Theme::City,
            ),
            (
                &["downtown skyline at dusk", "traffic on a street"],
                Theme::City,
            ),
            (
                &["kajakár na divokej vode", "preteky, divoká voda", "diváci"],
                Theme::Action,
            ),
            (&["cyclist jumps on a trail", "racing cars"], Theme::Action),
            (&["dedina s kostolom", "polia s repkou"], Theme::Country),
            (&["jazero v horách", "hmla nad lesom"], Theme::Nature),
            (
                &["pláž a prístav", "old castle on the coast"],
                Theme::Travel,
            ),
            (
                &["rodinná oslava v záhrade", "deti pri bazéne"],
                Theme::Family,
            ),
        ] {
            assert_eq!(about(words).first(), Some(&first), "{words:?}");
        }
        // Words that only begin alike say nothing.
        assert_eq!(about(&["hlavne autumn mostly, carpet, polievka"]), []);
        assert_eq!(about(&[]), []);
    }

    #[test]
    fn what_is_seen_for_a_moment_does_not_count() {
        let parts = [
            (20_000, "mesto v noci"),
            (20_000, "ulice"),
            (4_000, "les za mestom"),
        ];
        assert_eq!(themes_of(parts.into_iter()), [Theme::City]);
        let parts = [(10_000, "jazero"), (12_000, "preteky člnov")];
        assert_eq!(themes_of(parts.into_iter()), [Theme::Action, Theme::Nature]);
        // A town by a lake is a town, a lake with a village on its shore a lake.
        let parts = [(15_000, "tiché jazero za šera"), (12_000, "sídlisko")];
        assert_eq!(themes_of(parts.into_iter()), [Theme::City, Theme::Nature]);
        let parts = [(21_000, "jazero v horách"), (8_000, "dedina")];
        assert_eq!(
            themes_of(parts.into_iter()),
            [Theme::Nature, Theme::Country]
        );
    }
}
