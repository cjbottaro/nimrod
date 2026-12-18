# Make Session sidebar updates change-driven

**Status: implemented.** See [Phase 5 evidence](../../features/references/verification.md#phase-5-targeted-performance).

## What changed and why

Pi already suppresses ordinary content-only shell notifications. Other adapters can suppress them too, but status, metadata and lifecycle events can still reach the shell with no visible row change. `src/app/project-session.ts` reads the connection and a narrow harness snapshot without spreading the mounted session or projecting the conversation. The open row compares against its existing Solid store before patching. Avoid serializing saved identity and publishing linked content for a row-control-only change. `SessionPresenter` guards repeated inert/ARIA writes and avoids resending an identical Project bar identity. The controls still check eligibility independently.

For extensions the old equivalent refresh made no visible writes but still scanned all 2,000 row rectangles. Retain the validated item when scalar fields, bounded JSON and indicators match. A successful list still checks associations, including independently changed saved links. Skip reconciliation and anchor geometry for an equivalent tree; real changes keep ordinary scroll restoration. This avoids work on unchanged polls without inventing virtual layout or estimating variable row heights.

## Constraints and current contracts

Read [sidebar views](../../features/references/sidebar-attention.md), [session navigation](../../features/references/session-navigation.md), [sidebar resizing](../../features/references/sidebar-resize.md) and the [optimistic interaction policy](../../features/references/architecture.md#optimistic-interaction-policy).

Local Send recency and sidebar reveal feedback within the sending row's pin group must remain immediate, independent of RPC results. Pin/Unpin is a local row/order dependency, not a harness publication: preserve stable group partitioning, filtered membership/counts, focus and conditional layout saves. Normal anchoring is overridden only by the explicit one-shot [Pin/startup prefer-top policy](../../features/references/sidebar-attention.md#sidebar-scroll-intent); Unpin keeps ordinary anchoring. Do not repeat these effects on routine publications or late connection results. Pin changes must not connect or trigger discovery, nor add per-token persistence/native-menu work. Working/Unread membership, arrival order, selected-row retention, failure/input attention and controls must update at their existing boundaries. Preserve minute/foreground timestamp refresh, filter focus recovery, sidebar reading position, shared Switch/cycling order and deletion-lock eligibility. Session notices must not become sidebar failure indicators.

## Regression risks and maintenance guardrails

- Keep the Pi-specific `shellPresentationChanged` predicate in `src/pi/integration.ts` separate from the cross-harness checks in `src/main.ts`, `src/app/project-session.ts` and `src/open-session.tsx`. The previous presentation cannot tell you if command eligibility changed.
- Extend `test/extension-scale.test.ts` for new inventory/link fields. Include a live status patch followed by an equivalent poll: it must not rescan row geometry. `test/extension-presentation.test.ts` checks that retained items do not reread earlier collection views during turnover. Do not trust author object identity, skip validation, drop arbitrary item data, or let a loading-state change trigger history discovery.

- **Likely erosion:** new row metadata omitted from a presentation signature produces stale rows; volatile token-level metadata included in it defeats no-op detection. New filters/actions can also add dependencies that a list invalidation check misses.
- **Reuse the boundary:** extend shared row presentation and navigation/attention projections, not a parallel sidebar state machine. A sidebar no-op must never short-circuit transcript/status updates, persistence or notifications elsewhere in `changed`.
- **Correctness traps:** include membership, ordering, attention, selection and action eligibility—not just title/text—in invalidation. Preserve local Send effects, minute/foreground timestamp refresh, deletion locks and focused/filtered rows; do not hide missing invalidation behind a debounce.
- **Extend fixtures when changing:** row fields, lifecycle controls, filters or recency/navigation. Add unchanged-token projection/geometry/mutation counters and explicit tests for each new dependency, using the shell and sidebar/navigation/attention/browser suites named below. Distinguish ordinary token no-ops from genuine immediate transitions.
- Shared `SessionListEntry`/`SessionStatus` now projects the same inputs for sidebar and history consumers. Keep history/open-row reconciliation at discovery/selection boundaries, not content-stream publications; discovery pages and errors must not call `touchTab` or create per-token layout saves. Existing unchanged-streaming IPC fixtures remain the guard.
- Deletion-operation availability also depends on project discovery capabilities and transaction state, independent of Reload. Refresh row/Project bar eligibility on discovery initialization/disconnection/publication and deletion lock/execution/settlement, not token content. Confirmed Copilot cleanup uses the existing per-scope draft writer and conditional layout save; retained picker survivors are not rebuilt by late discovery.

## Validation

After establishing the working indicator, repeated text-only deltas with unchanged row presentation should perform **no sidebar-wide projection/geometry work or row mutations**. Actual busy/idle/input/failure, rename, local Send, selection, filter, close and deletion transitions must still update immediately.

Count calls/mutations in bundled shell fixtures with increasing session counts. Retain navigation/recency/attention unit tests and offline WebKit workspace/sidebar/notification regressions, including focused/filtered rows and background arrivals. Measure idle-row versus actual-transition costs separately; do not infer native responsiveness from DOM counters alone.
