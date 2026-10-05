# Polly synthesis — rulings on the remaining disagreements

Process so far: research (4 reports, `docs/research/`) → Claude proposal
(`ARCHITECTURE_PROPOSAL.md`) → Codex critique (`CODEX_CRITIQUE.md`, 5 BLOCKER /
19 MAJOR / 1 MINOR) → Claude response (`CLAUDE_RESPONSE.md`, 15 ACCEPT /
10 ACCEPT-MODIFIED / 0 REJECT). All five blockers are resolved in
`CLAUDE_RESPONSE.md`; its consolidated decision table is the baseline.

The precedence order for anyone writing the documentation set is:

1. This file.
2. The decision table and resolutions in `CLAUDE_RESPONSE.md`.
3. `ARCHITECTURE_PROPOSAL.md`, wherever it was not amended by 1 or 2.
4. The research reports.

## Ruling 1 — Renderer tie-break (wgpu vs D3D11 control)

**Decision:** SP-03 gates decide. A renderer that fails any fixed gate is out,
regardless of preference. If both pass every gate, pick **wgpu** when its
end-to-end export throughput and preview frame-time p95 are within 15% of the
D3D11 control. Otherwise pick whichever is faster.

**Rationale:** the brief (§16–17) explicitly plans WGSL/WebGPU custom and
AI-generated shader effects. One shader language across preview, export and
future generated effects is a real product requirement, not a taste
preference. It is a legitimate tie-breaker but cannot rescue a failing
renderer. (Claude's position, bounded by Codex's "results first" rule.)

## Ruling 2 — Stale drafts in the MVP

**Decision:** the MVP exit criterion (V2) requires only **strict accept**. A
draft can be accepted only if main is unchanged since the draft's base
revision. When stale, the UI offers:

- **Regenerate**: re-run the agent request against current main.
- **Review only**: keep the draft for A/B viewing.

The conservative rebase (re-run commands into a new draft, excluding commands
that touch user-changed entities) is a **V2 stretch goal**. It is the first
item cut if V2 slips and is not required for MVP acceptance.

**Rationale:** correctness over feature count (brief §61). Strict accept is
trivially correct; rebase has subtle semantics that deserve their own test
suite. (Codex's position as the floor; Claude's rebase kept as stretch.)

## Ruling 3 — Sequence time representation

**Decision:** sequence positions are stored as **integer flicks** (Claude's
position). The model crate must also expose canonical frame-index and
sample-index conversions with property tests proving round-trip exactness for
every supported rate. No code may do float arithmetic on time. Source
positions keep native rational PTS, per the response to C01.

**Rationale:** low-stakes and reversible behind the model API. Flicks give one
exact integer for both audio and video.

## Ruling 4 — Repository location

The proposal decides to move the repo to `C:\dev\aerodirector`, outside
Nextcloud. Nextcloud sync of `target/`, `node_modules/` and SQLite/WAL files is
a known source of corruption and slowness.

**Decision:** adopt it. The move happens **before SP-01** (the first code). The
planning docs may stay here until then. The owner may veto the move.

## Ruling 5 — Product license (open question)

The documentation is **license-neutral**:

- The default build profile is the LGPL FFmpeg build.
- No GPL, AGPL or non-commercial dependencies are linked.
- The GPL build profile and "Sign in with ChatGPT" are documented as
  options gated on the owner's licensing decision.

## Ruling 6 — Subscription integration stance

- **Mode A** (the user's own Claude Code or Codex connects to the AeroDirector
  MCP server, plus "Open in Claude Code/Codex" launch buttons) is the shipped
  default and satisfies MVP criteria 15–17.
- **Mode B** (the app spawns the user's subscription-authenticated CLI
  headlessly) is not built in the MVP. It is revisited only after written
  confirmation from Anthropic and OpenAI, or under OpenAI's official "Sign in
  with ChatGPT" program if the license qualifies.
- The in-app AI Director chat in the MVP therefore drives an **externally
  launched** agent session, or arrives in Phase 3 with an API-key provider.
  This needs the owner's confirmation (open question Q2).

## Open questions for the owner (only these three)

- **Q1 — License and business model.** This decides x264/x265 bundling,
  software HEVC encoding and eligibility for "Sign in with ChatGPT".
- **Q2 — Mode A as the MVP subscription story.** Is Mode A acceptable for the
  MVP?
- **Q3 — DJI sample footage.** Which drone models must the MVP support, and who
  supplies private sample footage? SP-08 is blocked until this is answered.
