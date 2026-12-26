---
name: diagnostics
description: Choose, capture, or investigate Nimrod's metadata-only Diagnostic logs, full-content Transcript debug logs, or timing-only Performance diagnostics. Includes the Pi/Codemode transcript overflow investigation and storage design.
---

# Nimrod diagnostics

Start with the smallest capture that can answer the question:

| Capture | Use for | References |
| --- | --- | --- |
| **Diagnostic logs** | Connection, configuration and Resume metadata. Integration-owned allowlists; not a conversation trace. | [Contract](../features/references/diagnostic-logs.md) · [Guide](../../../docs/diagnostic-logs.md) |
| **Transcript debug logs** | Native conversation, tool, streaming, history and request/reply traffic. Full content may include secrets. | [Contract](../features/references/transcript-logs.md) · [Guide and decoder](../../../docs/transcript-logs.md) |
| **Performance diagnostics** | Timing/queue/render investigation without conversation payloads. | [Contract](../features/references/performance-diagnostics.md) · [Guide](../../../docs/performance-diagnostics.md) |

Use capture/session/connection IDs and timestamps for correlation. Preserve relevant
rotating segments before more logging prunes them. Prefer reporting aggregate
counts and timing, not excerpts from private payloads. Use [verification](../features/references/verification.md)
for executed checks and acceptance limits.

## Slow initial Transcript or session switch

Enable [Performance diagnostics before opening history](../../../docs/performance-diagnostics.md#investigating-a-slow-session-open). Compare first population, parked catch-up and warm reveal with nearby frame gaps. [Initial population and settlement](../features/references/performance-diagnostics.md#initial-population-and-settlement) explains peak timestamps, phase boundaries and asynchronous intervals.

## Slow pickers or a sluggish project window

Use **Performance diagnostics**. Compare attached elements for the active session against the whole document, then check mounted/total turns and collapsed groups, deferred rows and mounted bodies. A low turn count can conceal thousands of tools. Compare synchronous modal samples with nearby frame gaps separately. See [large-history triage](../performance-optimizations/references/large-history-dom.md#how-to-investigate-a-regression) and the [Linux captures](../features/references/verification.md#linux-large-history-modal-latency).

## Case study: Pi/Codemode overflow, 2026-12-18

The application notice strip showed 1,017 dropped transcript records while another
session was selected. The Pi files contained **74 sequence gaps totaling 1,017**
around events from one connection, over roughly 94 seconds. The trace continued
and recorded settlement. Among the surviving records were **913 Codemode progress
snapshots (~50 MiB)**, with **~46 MiB of unchanged child-call entries** repeated
from the immediately preceding snapshot for the same tool call. One invocation
emitted 272 snapshots totaling ~17 MiB; its largest child-call list was ~126 KiB.

This was measurable payload amplification, not evidence of slow disk writes
or lock contention. A single native writer batches appends; the warning combines
frontend overflow and native rejection and cannot attribute the loss to a
specific queue. The writer also parses/groups JSON, resolves the rotation
segment, opens/checks the destination, and prunes after each batch, but this
incident did not time those stages.

The fix targets the amplification **before the frontend queue and native IPC**:
encode eligible Pi/Codemode progress against periodic full checkpoints. Deltas
reuse unchanged array entries from a checkpoint, not from other deltas, so
one missing delta does not invalidate subsequent deltas. A missing checkpoint
does make its dependents unrecoverable; the offline reader reports that instead
of inventing a native update. Tool starts/completions, live session processing
and all other harnesses are unchanged. See the [format and bounds](../features/references/transcript-logs.md#pi-codemode-progress-encoding).
This is not a no-drop redesign. Before increasing buffers or sharding files,
measure loss by admission stage and, if needed, native parse/lock-wait/append/retention time.
