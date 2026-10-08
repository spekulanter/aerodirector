//! Stable typed identifiers.
//!
//! IDs are minted by the caller (the actor in production, the test harness
//! here) and carried inside Commands, so compiling a Command is a pure
//! function of (Command, state) and redo/draft replay produce the same IDs.
//! Each ID serializes as `<prefix>_<16 lowercase hex digits>`; fixed width
//! keeps string order equal to numeric order in canonical maps.

use std::fmt;
use std::str::FromStr;

use serde::{Deserialize, Deserializer, Serialize, Serializer, de::Error};

macro_rules! typed_id {
    ($(#[$meta:meta])* $name:ident, $prefix:literal) => {
        $(#[$meta])*
        #[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash)]
        pub struct $name(pub u64);

        #[cfg(feature = "specta")]
        impl specta::Type for $name {
            fn inline(map: &mut specta::TypeCollection, generics: specta::Generics) -> specta::datatype::DataType {
                <String as specta::Type>::inline(map, generics)
            }
        }

        impl $name {
            pub const PREFIX: &'static str = $prefix;
        }

        impl fmt::Display for $name {
            fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
                write!(f, "{}_{:016x}", $prefix, self.0)
            }
        }

        impl FromStr for $name {
            type Err = IdParseError;

            fn from_str(s: &str) -> Result<Self, Self::Err> {
                let hex = s
                    .strip_prefix($prefix)
                    .and_then(|rest| rest.strip_prefix('_'))
                    .ok_or(IdParseError)?;
                let canonical = hex.len() == 16
                    && hex.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b));
                if !canonical {
                    return Err(IdParseError);
                }
                u64::from_str_radix(hex, 16).map($name).map_err(|_| IdParseError)
            }
        }

        impl Serialize for $name {
            fn serialize<S: Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
                s.collect_str(self)
            }
        }

        impl<'de> Deserialize<'de> for $name {
            fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
                let s = String::deserialize(d)?;
                s.parse().map_err(|_| {
                    D::Error::custom(format_args!("invalid {} id: {s:?}", $prefix))
                })
            }
        }
    };
}

/// The string did not have the expected `<prefix>_<16 hex>` form.
#[derive(Clone, Copy, Debug, PartialEq, Eq, thiserror::Error)]
#[error("malformed typed id")]
pub struct IdParseError;

typed_id!(
    /// A project.
    ProjectId,
    "prj"
);
typed_id!(
    /// A timeline track.
    TrackId,
    "trk"
);
typed_id!(
    /// A timeline item (media clip or title).
    ClipId,
    "clp"
);
typed_id!(
    /// A registered media file (Registry domain).
    MediaId,
    "med"
);
typed_id!(
    /// An AI draft branch.
    DraftId,
    "dft"
);
typed_id!(
    /// An authorization grant.
    GrantId,
    "grt"
);
typed_id!(
    /// An async task.
    TaskId,
    "tsk"
);
typed_id!(
    /// A committed timeline transaction.
    TransactionId,
    "txn"
);

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ids_round_trip_and_reject_other_prefixes() {
        let id = ClipId(42);
        assert_eq!(id.to_string(), "clp_000000000000002a");
        assert_eq!("clp_000000000000002a".parse::<ClipId>(), Ok(id));
        assert!("trk_000000000000002a".parse::<ClipId>().is_err());
        assert!("clp_2a".parse::<ClipId>().is_err());
        assert!("clp_000000000000002A".parse::<ClipId>().is_err());
        let json = serde_json::to_string(&MediaId(u64::MAX)).unwrap();
        assert_eq!(json, "\"med_ffffffffffffffff\"");
        assert_eq!(
            serde_json::from_str::<MediaId>(&json).unwrap(),
            MediaId(u64::MAX)
        );
    }
}

typed_id!(
    /// A persisted editable branch; minted by the project actor.
    BranchId,
    "brn"
);
