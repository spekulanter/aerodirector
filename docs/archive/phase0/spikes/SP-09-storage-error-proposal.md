# SP-09: Storage Error Handling & Resilience Proposal

## 1. Context and Provenance
This document proposes a formalized storage error taxonomy and resilience mechanisms for Aerodirector's SQLite-backed store. It iterates on the design introduced in [PR #11 (cb8d61b)](https://github.com/spekulanter/aerodirector/pull/11) and aligns with the accepted project contracts in `docs/SECURITY.md`, `docs/DECISIONS.md`, and `AGENTS.md`.

**Clarifications & Accepted Baselines**:
- **G1 `atomic1–50 timeline_apply`**: Already an accepted baseline, not an owner choice (PR15 is separate).
- **Store Location Rule**: The accepted rule protects user source originals from writes and restricts SQLite writes to the project-owned guarded store. It does not impose a blanket ban on merely adjacent directories.
- **Unapproved Policies**: `S1-withoutlock`, unsafe native byte0 lock/capability exceptions, and specific readonly corruption recovery (`quickcheck` vs `integrity`) remain unapproved prototype proposals or unresolved issues.

*Note: All structural patterns in this document are PROPOSALS, not final architectural decisions.*

## 2. SQLite Transaction & Error Semantics
Nuanced resilience claims must rely on exact SQLite documentation rather than assumed behavior.

*   **Autocommit & Rollback**: As per the [C/C++ Interface `sqlite3_get_autocommit()`](https://www.sqlite.org/c3ref/get_autocommit.html), we can determine if a transaction automatically rolled back (returning to autocommit mode). However, this **cannot alone prove whether a failed `COMMIT` was durably committed**.
*   **Commit Ambiguity**: As detailed in [BEGIN/COMMIT documentation](https://www.sqlite.org/lang_transaction.html), a `SQLITE_BUSY` during a `COMMIT` may leave the transaction active. A conservative actor fault and failclosed response is a proposal to handle this, not a universal native fact.
*   **Result Codes**: Refer to [SQLite Result Codes](https://www.sqlite.org/rescode.html) for exact error semantic definitions.
*   **Durability Guarantees**: Refer to [SQLite Pragma Statements](https://www.sqlite.org/pragma.html) (e.g., `synchronous`, `journal_mode`) regarding IO and flush guarantees. Process kill does not equal physical power loss, and we make no assumptions of power loss solely based on VM shutdown.

## 3. Failure Phases and Authoritative State

Never assert that a blanket early IO error before an acknowledged `COMMIT` means no durable data. We must distinguish between verified rollback and true uncertainty.

### 3.1 Detailed Phase Table (Proposed)

| Phase & Scenario | SQLite State | Proposed Aerodirector Handling |
| :--- | :--- | :--- |
| **Executed Operation Error** (e.g. constraint) | Active transaction | Verified explicit rollback, return failure, safe to retry. |
| **Pre-Commit IO Error** | Verified rollback via `autocommit` | Return failure, no durable mutation. |
| **Commit: `SQLITE_BUSY`** | Active transaction (commit blocked) | Abort or bounded retry; do not assume rollback. |
| **Commit: Rollback Failure** | Ambiguous Outcome | `failclosed`, panic or reopen to establish authoritative state. |
| **Commit: Uncertainty (Ack Loss/Process Kill)** | `OutcomeUnknown` | Re-evaluate state on restart. |
| **Commit: Success + Ack Lost** | Durable, client unnotified | Preserve outbox; replay identical request to fetch receipt. |

### 3.2 Replay and Full State Preservation
*   **Replay**: The identical request must be replayed *after* authorization (`replayafterauth`).
*   **Atomic State**: Preserve FULL atomic state, history, receipt, and outbox. Enforce `authbeforelookup`, `replaybeforepreconditions`, and `publish+ackaftercommit`.

## 4. Proposed Internal vs. Public Error Mapping

This is a proposal for enriching internal diagnostic distinctions while mapping them to existing public error boundaries (like `INTERNAL` or `BUSY`). The boundaries and retryable meanings are not finalized accepted semantics.

| Internal Diagnostic Cause | Proposed Public Mapping | Retryable / Meaning |
| :--- | :--- | :--- |
| `DiskFull` (`SQLITE_FULL`) | `INTERNAL` | Requires environment intervention; abort. |
| `Permission` (vs other `CANTOPEN`) | `INTERNAL` | Distinguish access denied from missing paths. |
| `Busy` (`SQLITE_BUSY`) | `BUSY` (or `actorqueuefull`) | Bounded retry. |
| `Locked` (`SQLITE_LOCKED`) | `BUSY` / `INTERNAL` | Conflict within same connection OR shared-cache. |
| `Corrupt` / `Io` | `INTERNAL` | Failclosed, potential unapproved recovery paths. |
| `OutcomeUnknown` | `INTERNAL` (Transient) | Reopen state, verify outbox/receipts. |

## 5. Future Verification Requirements

Meaningful specific future tests must be added to cover:
*   Each distinct path: verified rollback, ambiguity, ack loss, and replay.
*   Idempotent replay without false acks or double mutations.
*   Protection of atomic state, receipt, and outbox mechanisms.
*   *(Note: Warm p95 ≤ 20ms and p99 ≤ 100ms are potential targets only; no claim is made that they are currently measured or achieved.)*
