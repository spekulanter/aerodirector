//! Deterministic canonical serialization and the snapshot hash.
//!
//! Canonical bytes are compact JSON (serde_json) of the whole editable
//! `Project`. Determinism comes from the types, not from a post-pass: field
//! order is declaration order, every map is a `BTreeMap` keyed by fixed-width
//! IDs, there are no floats, and >2^53 source ticks are decimal strings.
//! The hash is BLAKE3 over a versioned domain-separation prefix plus those
//! bytes, so equal hashes mean byte-identical editable state.

use std::fmt;

use serde::{Deserialize, Serialize};

use crate::model::Project;

/// Editable snapshot schema version. Slice-1 snapshots require an explicit
/// future migration; this pure spike has no persisted store to migrate.
pub const SNAPSHOT_SCHEMA_VERSION: u32 = 2;

const DOMAIN: &[u8] = b"aerodirector/editable-snapshot/v2\n";

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Snapshot {
    schema_version: u32,
    project: Project,
}

/// Canonical bytes of the editable state.
pub fn canonical_bytes(project: &Project) -> Vec<u8> {
    serde_json::to_vec(&Snapshot {
        schema_version: SNAPSHOT_SCHEMA_VERSION,
        project: project.clone(),
    })
    .expect("project serialization is infallible")
}

/// Parse canonical bytes back into a project.
pub fn from_canonical_bytes(bytes: &[u8]) -> Result<Project, serde_json::Error> {
    let snapshot: Snapshot = serde_json::from_slice(bytes)?;
    if snapshot.schema_version != SNAPSHOT_SCHEMA_VERSION {
        return Err(<serde_json::Error as serde::de::Error>::custom(
            "unsupported snapshot schema",
        ));
    }
    Ok(snapshot.project)
}

#[derive(Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct SnapshotHash(pub [u8; 32]);

impl fmt::Display for SnapshotHash {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        for b in self.0 {
            write!(f, "{b:02x}")?;
        }
        Ok(())
    }
}

impl fmt::Debug for SnapshotHash {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "SnapshotHash({self})")
    }
}

pub fn snapshot_hash(project: &Project) -> SnapshotHash {
    let mut h = blake3::Hasher::new();
    h.update(DOMAIN);
    h.update(&canonical_bytes(project));
    SnapshotHash(*h.finalize().as_bytes())
}
