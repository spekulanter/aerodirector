# ADR 0029 — Audio

Status: accepted planning decision; runtime gates pending. Decision-table coverage: #21.

## Context

Predicted callback timestamps and per-frame rounding cannot ensure audible sync.

## Decision

Adopt full C13 A-1…A-19 contract in VIDEO_ENGINE: 48 kHz stereo absolute samples, deterministic mixer, per-instance swr, own WASAPI audible-time clock/QPC fallback, identical offline mix before AAC.

## Alternatives

- **CPAL predicted timestamps as master:** rejected because the approach does not establish audible endpoint timing.
- **Rounded 1602 samples per frame:** rejected because it accumulates drift at 29.97 fps.
- **A separate export mixer:** rejected because it can diverge from preview sample counts and processing.

## Consequences

Externally calibrate speaker/display timing; callback only copies. Correct C13's printed 29.97 pattern to its ceiling formula. Item atempo differs from shuttle mute.

## Overturned-by-spike

SP-06 counts/seek/AAC/loudness/external sync/hot-unplug/Bluetooth; implemented documented fallback if resampler seek equality fails.

Evidence: [Claude response, C13](../proposal/CLAUDE_RESPONSE.md#1-verdicts-per-critique-item), [Polly rulings](../proposal/POLLY_SYNTHESIS.md).

