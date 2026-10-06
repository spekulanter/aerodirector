# SP-09: Storage Error Handling & Resilience Proposal

## 1. Context and Scope
This document proposes a formalized storage error taxonomy and resilience mechanisms for Aerodirector's SQLite-backed store. It iterates on the initial SP09G3 report (Conversation `3d80e929ddcd46b1827fd690ad33127e`) and aligns with the reviewed PR11 (`cb8d61b`) design and accepted MCP/PROJECT/SECURITY contracts.

**Exclusions & Clarifications**:
- **G1 `atomic1–50 timeline_apply`**: Already accepted (not an owner choice). PR15 is ready separately. No changes proposed here.
- **S1-withoutlock**: This is a prototype proposal ONLY, NOT an unconditional implementation authorization.
- Unsafe native byte0 lock/capability exception remains unresolved, not a routine waiver.

**Storage Location Contract**: Guarded SQLite files (`db`, `wal`, `shm`) are project-owned store files and must **NEVER** be stored next to user source media.

## 2. Failure Phases and Transaction States

It is critical to distinguish between verified transaction state and ambiguous outcomes. Never assert that every IO error before an acknowledged `COMMIT` means nothing durable.

### 2.1 Commit Result Ambiguity
*   **Pre-commit Error**: Explicit, verified rollback. No active transaction.
*   **Rollback Failure / Commit Error**: Ambiguous outcome. We cannot know if the commit failed or succeeded without re-evaluating the database state.
*   **Commit Success + Ack Lost**: Transaction is durable, but the client did not receive acknowledgment.

### 2.2 Replay and Authoritative State
*   **Uncertain Rollback/Commit**: Must result in a `fault`/`failclosed`. Reopen the store to establish authoritative state.
*   **Replay**: The same request should be replayed *after* authorization. This prevents false success or double mutation.
*   **Full State Preservation**: Preserve FULL atomic state/history/receipt/outbox. Enforce `authbeforelookup`, `replaybeforepreconditions`, and `publish+ackaftercommit`.

### 2.3 SQLite Semantics
*   Nuanced claims rely on official SQLite transaction, autocommit, and result code semantics.
*   Do not assume a physical power loss is proven merely by a VM shutdown. Process kill != power loss.

## 3. Proposed Error Mapping (Internal to Public)

This mapping is explicitly a **PROPOSAL** for internal classification, extending semantics without silently settling a new public error taxonomy or finalizing readonly corruption recovery and `quickcheck` vs `integrity` policies.

*   `BUSY` (Currently mapped to `actorqueuefull`):
    *   Native SQLite `BUSY` / `LOCKED` mapping is a proposed semantic extension, not a settled contract.
    *   Compare `SQLITE_BUSY` (waiting on another process/connection) vs `SQLITE_LOCKED` (conflict within the same connection).
    *   Requires bounded retry. **No unsafe blind retries.**
*   `CANTOPEN`:
    *   Not necessarily "access denied". Preserve richer internal causes and private diagnostics.
*   *Performance Note*: Warm p95 ≤ 20ms and p99 ≤ 100ms are targets, not currently claimed or measured.

### 3.1 Failure-Phase Table

| Phase | Scenario | SQLite State / Result | Aerodirector Handling |
| :--- | :--- | :--- | :--- |
| **Begin/Exec** | IO Error | Verified rollback (no active txn) | Return failure, safe to retry |
| **Commit** | SQLite Error | Ambiguous / Error | `failclosed`, Reopen authoritative state |
| **Commit** | Process Kill | Ambiguous (Ack lost) | Replay on restart |
| **Concurrency**| `SQLITE_BUSY` | Locked by other process | Bounded retry (proposal) |
| **Concurrency**| `SQLITE_LOCKED` | Internal connection conflict | Abort/Re-evaluate |

## 4. Unresolved Dependencies & Future Fault Tests

*   Future tests must mock specific ambiguous commit failures and process kill states (not physical power loss) to verify replay idempotency.
*   S1-withoutlock requires further authorization before implementation.
*   Unsafe native byte0 lock/capability exception handling remains unresolved.
