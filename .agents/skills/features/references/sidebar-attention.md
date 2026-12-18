# Session sidebar views: implementation reference

**Status: implemented.** This reference owns current specifications and implementation details. [Verification status](verification.md) separates fixture evidence from native acceptance; [historical records](history/feature-records.md#sidebar-attention) retain prior execution records.

Read the [human guide](../../../../docs/session-sidebar.md#views) and
[UI vocabulary](../../nimrod-ui-vocabulary/SKILL.md). Paths below are repository-root relative.

## Specification and acceptance criteria

All/Unread/Working filter open membership without unloading or selecting new arrivals. Counts exclude settled retained rows; local Send advances prompt-only recency immediately within its pin group and reveals the sending row in the current recency-ordered view. Routine state/time updates preserve reading position and authoritative session state.

## Code map

- `src/workspace-shell.tsx`: Solid All / Unread / Working tablist, shared tabpanel, live counts, keyed session elements and stable empty-state nodes. `index.html` supplies the retained slot container.
- `src/workspace.css`: compact view tabs, theme-token colors; existing session rows and conversation geometry remain intact.
- `src/session-navigation.ts`: shared membership/order, views/counts, named selection and cleanup policies; see [session navigation](session-navigation.md).
- `src/session-attention.ts`: pure inbox ordering and selected-row retention, consumed by navigation.
- `src/session-recency.ts`: timestamp validation/monotonic use ordering, identity-bound closed-session cache, stable All sort, zoom-aware viewport anchoring and explicit row reveal.
- `src/open-session.tsx` owns an open row's Solid root and host controls. `src/session-sidebar.ts` and `src/session-row.tsx` bind shared title, harness, time and activity fields in open, linked and picker rows; minute/foreground time refresh does not touch ordering or selection.
- `src-tauri/src/sessions.rs`, `session_catalog.rs`: bounded read-only `lastUserMessageAt` metadata shared by catalog/exact-file inspection. `session_deletion.rs` prunes confirmed successes from closed-project recency caches.
- `src/main.ts` and `src/app/project-session.ts`: attention reasons, `isWorking` membership shared by counts/filter/empty status, view persistence, change-driven membership invalidation, focus and keyboard navigation. Bulk transitions publish rows before one structural list update; content-only changes do not re-sort. Read connection and a single harness presentation for a row, not a full conversation snapshot. The Solid store decides which fields changed; only shared title, harness, status and timestamp changes also patch linked content. Keep notice guards, MCP priming, eligibility and membership independent of row content. See the [change-driven sidebar](../../performance-optimizations/references/change-driven-sidebar.md).
- `src/pi/session.ts`: existing Pi attention callback for live settled completion, final run/process failures; input dialog lifetime is tracked by the shell's `withTabDialog`.

Per-row Pin/Close controls are siblings of the conversation-selection button in all three views. Hover/focus-within reveals both without changing row geometry; a pressed pin remains visible, and non-hover devices show both controls. Delete is available through the native row menu, Project bar and palette, not an inline trash button; see [session deletion](session-deletion.md#sidebar-action-and-review-ui).

## Pinning and native row menus

- `Tab.pinned` is Nimrod-owned organization, not harness history or a lifecycle gate. Stable-partition each existing view projection into pinned/unpinned groups. All and Working retain recency within groups; Unread retains its own arrival order within groups. Filters, counts, attention resolution and selected-row retention are unchanged. Show a subtle separator before the first visible unpinned row only when both groups exist. All/Switch/cycling share pin-aware order; connected-first cleanup still ranks pure recency with insertion-order ties.
- Pin/Unpin is immediate local state through `runSessionRowAction`, shared by the inline toggle, palette, configurable `pin` action (no default shortcut), and native menu. Pinning never activates/connects, marks read, changes recency, touches drafts/transcripts or alters view membership. Keep mounted rows and preserve focus; apply the explicit [sidebar scroll intent](#sidebar-scroll-intent) after normal anchor restoration. Closing/deleting a pin is permitted through the existing safeguards.
- Saved open-session layout entries support optional `pinned:true`; decode only literal `true`, with absent/malformed values unpinned. Keep existing keys and identity validation. Unsaved sessions retain runtime pins through first-save identity promotion; temporary pins remain memory-only. Close removes membership and its pin; Resume starts unpinned. No persistent closed-session pin cache or auto-resume.
- `src/session-context-menu.ts` listens only to its owning WebviewWindow, stamps each popup request with a fresh ID, suppresses duplicate/stale/closed-target events and dispatches captured actions only after live eligibility revalidation. Right-click/Control-click opens without selecting, focusing or connecting the row. Menu key/Shift+F10 opens at the focused row's bottom edge; consume repeats and the webview default menu on rows. Other surfaces' context menus are unchanged. Popup errors use the clicked session's notice owner.
- `src-tauri/src/session_menu.rs` builds OS-rendered Pin/Unpin, [Rename session…](session-naming.md), Close, separator, capability-aware Delete. Native item IDs encode the exact window/request/action; `main.rs` routes events back to that window, not whichever window/session is focused later. Keep one native menu per project window until replacement/destruction (Linux popup completion is not portable dismissal). No accumulating JS menu channels/resources. Physical popup positions use CSS coordinates multiplied by devicePixelRatio; native DPI/webview zoom and keyboard positioning need platform acceptance. Pi Delete is labelled **Delete session tree…**, SDK Delete **Delete session…**; unavailable deletion remains disabled. The popup does not set a window/app menu or alter native File/Edit menus.

Fixtures: navigation pin groups/traversal/filter counts/cleanup; saved-layout decoding; shell background pinning, exact popup/window routing, stale action suppression, saved Pi/SDK restoration, palette action, keyboard/default suppression, owned errors and existing deletion scenarios moved to menu actions. `test/browser/sidebar-pinning.spec.ts` covers hover/focus/pressed persistence, hit geometry, retained draft/pane and native popup intent only. It cannot render or accept a native OS menu; macOS/Linux menu appearance, dismissal, click/keyboard delivery, accessibility and native zoom remain unverified.

## Sidebar scroll intent

**Prefer the top, but keep the relevant session visible.** This section is the canonical policy for pinning and startup sidebar positioning.

| Intent | Scroll policy |
| --- | --- |
| Pin (unpinned → pinned) | After the local pin reorder, start from list top. If the entire newly pinned row fits there, leave `scrollTop = 0`; otherwise minimally reveal the row from that origin. Do not reorder existing pins to manufacture visibility. |
| Unpin | No explicit reveal or top reset. Preserve ordinary surviving-row viewport anchoring. |
| Project/window startup restoration | Once the remembered selection is presented and layout exists, start from list top. Leave it there if the entire selected row fits; otherwise minimally reveal that row from the origin. This is not a nearest-edge reveal relative to an inherited/restored scroll offset. |
| Ordinary row clicks, view restoration and cleanup | Keep existing behavior: no top reset or new reveal. Returning to All retains its existing selected-row reveal. |
| Explicit picker/shortcut/New/Resume/notification navigation | Keep existing minimum reveal relative to the current viewport, not a top reset. |
| Background activity, time refresh, connection/RPC results | No new scrolling and no replay of a pin/startup effect. |

Minimum reveal is **not centering**: for a normal row below the top viewport, align its bottom edge with the viewport bottom, keeping as much of the list's top visible as possible. Both pin/startup effects are immediate, one-shot and confined to `#sidebar-session-panel`; they do not change selection, focus, recency, drafts, transcript reading/follow state, or connection policy. Pinning a background row reveals that row without selecting it.

Respect the current All/Unread/Working filter. If it excludes the target, do not change views or scroll looking for it. A collapsed/non-layout sidebar also does nothing; do not expand it or queue a delayed reveal. Pinning does not bypass membership, retention or counts. No sidebar scroll-position persistence is introduced.

Implementation: `src/session-recency.ts::revealSidebarRow` accepts `nearest` (default) or `prefer-top`. The latter checks hidden/collapsed guards **before** setting the panel to zero, then uses the shared zoom-aware minimum-reveal geometry. `runSessionRowAction` requests `prefer-top` only on actual Pin transitions; `activate` requests it only for a presented `startup` selection. Routine render anchoring runs first and cannot overwrite the explicit effect afterward; no timer, RPC completion or later layout update repeats it.

Regressions: `test/session-recency.test.ts` covers zero-origin versus current-viewport reveal, bottom rather than center alignment, zoom and hidden/collapsed no-ops; `test/shell.test.ts` covers inherited startup offsets, visible/deep selected rows, filters/collapse, no repeat on activity, background pinning, deep pin groups and unpin anchor/focus/draft/recency preservation. `test/browser/sidebar-pinning.spec.ts` adds actual overflow/125% CSS-zoom pin/reveal/unpin coverage. These fixtures do not establish native WKWebView/WebKitGTK geometry or visual acceptance.

## Membership and resolution

`needsAttention(tab)` is inputCount > 0, unread completion, or a failure flag.

- Completion comes only from the existing Pi `attention('completed')` callback: live `agent_start` followed by idle `agent_settled`. Another presented session, Unread hiding the remembered session, or Settings covering the conversation makes completion unread. History, ordinary snapshots, `agent_end`, intermediate retry errors and tool output do not create unread work.
- Visiting clears unread completion. It does not answer a dialog or clear a failure.
- `inputCount` tracks outstanding shell-mediated Pi input/select/confirm dialogs (including a Pi `/name` input), until their promise resolves/cancels. Pending dialogs retain their existing global modality and originating session identity. The palette's local name/model steps are not outstanding Pi dialogs.
- Final run/process failures use existing `attention('failed')`. Startup/resume/stop/restart notices also flag the session through `showNotice`. Generic extension notifications and isolated tool errors are not failures.
- A new non-compacting, available busy run clears a prior failure. Explicit relaunch clears it at its start; a failed launch/stop restores it. Merely reading never clears it. There is no manual dismiss in this first pass.
- Desktop notification settings/focus suppression do not govern sidebar membership. No new OS alerts are emitted by the sidebar itself.
- Existing token, close/reload and unload guards remain authoritative; do not derive failure from arbitrary status strings or infer semantics from historical messages.

## Stable ordering and selection

The Session sidebar is a non-scrolling flex column. New session and the view controls remain fixed; `#sidebar-session-panel` is the independently scrolling, shrinkable viewport for rows and the empty status. Scroll capture/restoration and explicit row reveal target that panel, never the outer sidebar. Settings' shared `.layout-sidebar` scrolling is unchanged.

`SessionAttention.reconcile` retains the current inbox order, removes closed/resolved unselected sessions, and appends new attention arrivals. Order is independent of the `tabs` array and repeated activity. No timestamps or recency sort.

A resolved row already in the inbox remains while selected. The count measures actual outstanding attention, so a retained read row may coexist with count 0. It disappears after selecting another session. Unresolved input/failure remains regardless of selection. Explicitly selecting a non-attention session through the palette/shortcuts switches to All before showing its conversation. New/resumed sessions follow the same rule. It never inserts an ordinary session into the inbox.

[Session navigation](session-navigation.md#contracts) owns canonical All/Switch/cycling order, insertion and activation. Sidebar supplies prompt-only recency metadata and DOM effects; it must not maintain a parallel sort or connection policy.

`lastUserMessageAt`, never mtime or resume time. Exact-file/last-session opens use read-only inspection when no seed is available. Legacy unknown layout entries are inspected before insertion; UI session actions stay disabled through that asynchronous initial restoration. Late metadata cannot resurrect a confirmed deletion or create duplicates. Unreadable legacy entries/drafts remain for explicit recovery, without fabricated timestamps.

`lastUserMessageAt` is read-only user-message recency metadata across stored branches; the catalog chooses the latest record with a usable timestamp while exact-file inspection retains its maximum-timestamp semantics (see [catalog specification](projects-and-sessions.md#ownership-discovery-and-persistence)); it is navigation metadata, not a composer acknowledgement or reconstruction of active Pi context. Prefer nested numeric message milliseconds, falling back to the record's RFC3339 timestamp (including offsets). Ignore assistant/tool/rename/compaction/control entries, malformed/nonpositive/out-of-range timestamps and file mtime. Existing exact-file/catalog byte/record limits and read-only behavior remain. No new live history polling, Pi launch, transcript replay or editable-draft mutation for this metadata.

Live `touchTab` is driven only by synchronous `ViewHost.promptSubmitted` at locally valid Send (ordinary/steering/follow-up, image-only and prompt slash expansions), before payload preparation or RPC dispatch. `/name`, `/compact` and locally blocked sends do not invoke it. Apply the [optimistic interaction policy](architecture.md#optimistic-interaction-policy): advance recency once, immediately; later success, rejection, cancellation or uncertainty never advances it again or rolls it back. `SessionUi.promptAccepted` has been removed. If the sending session is current in All/Working, reset `#sidebar-session-panel.scrollTop` to zero for a pinned row or when no pins exist; otherwise minimally reveal the unpinned row below the pin group. Do not change focus or transcript follow/reading. Unread retains its arrival order and viewport; Send never switches filters. Selection, cycling, reading, model/metadata changes, compaction, snapshots, background output/completion and automatic Close/deletion selection do not mark use. Do not reconnect navigation or timer refresh to `touchTab`. Timestamp validation rejects unsafe integers and values outside JavaScript Date's range; monotonic advancement handles same-millisecond use/clock rollback. Sidebar Up/Down/Home/End follow displayed order; Switch session/cycling still cover all open entries independently of the filter. Switch and cycling follow All's pinned-first recency order, not underlying open order or Unread's arrival order.

The shell's `setSidebar` captures the committed list before the first publication in a batch. The layout effect runs after keyed row placement and summary bindings, even when only visibility changed. It sets visibility and pin boundaries, restores the anchor and eligible focus, then applies any still-current explicit `scrollSidebar` intent before returning to the browser. Do not restore geometry immediately after a signal setter or defer it to a later frame. See `test/browser/sidebar-batch.spec.ts`.

`renderSidebar` publishes stable row wrappers in display order; never rebuild rows or transcripts, dispose renderers, start/stop children, clear drafts, or focus the composer in response to a filter change. It uses `captureSidebarScroll` to preserve the first surviving visible row at the same pixel offset, not merely preserve scrollTop. The deliberately moved row is excluded from routine anchoring; local Send explicitly reveals its row in the current All/Working panel afterward, within its pin group. No late RPC result reorders or scrolls the list. Row clicks do not move rows at all. Fallback is the previous scrollTop if no visible anchor survives. Rect deltas are normalized to layout pixels for native and fixture CSS zoom; `overflow-anchor:none` avoids competing browser anchoring. Focus on a DOM-moved row is restored with preventScroll, without changing the focused element. `revealSidebarRow` changes only sidebar scrollTop for explicit palette/shortcut/New/Resume navigation, pinning, startup restoration or returning to All. Pin/startup use the [prefer-top policy](#sidebar-scroll-intent); other navigation retains minimum reveal from the current viewport. Startup remains presented-only, filter-preserving and focus-free. View-switch restoration, sidebar row clicks and automatic replacement disable that reveal (returning to All has its existing explicit reveal). Routine updates and connection results do not repeat startup reveal. Focus on a filtered-away row/Close falls back to the selected view tab, unless a dialog owns focus. Browser scroll clamping when content becomes shorter is unavoidable.

## Row time and state presentation

`rowTime` is a mounted `<time>` inside the secondary `small`, with a machine-readable `datetime`. A separate mounted `rowHarness` span follows the time; the row's `aria-describedby` references both IDs. Format `relative time · local date · harness`; include the year when it differs from the current year. Sub-minute/future-relative values show Just now; missing timestamps show No message time, followed by the harness. Otherwise show whole elapsed minutes (`m`), hours (`h`), or days (`d`), switching at 60 minutes and 24 hours and retaining days for older sessions. One visible-only 60,000ms window timer and visibility/focus listeners refresh only time text on foreground return; they never call `renderSidebar`, persist state, request IPC/history, navigate or refocus, and cannot erase the harness label. Dispose them on unload. Write only changed text/attributes; no live region or row tooltip.

State remains in the row's accessible name and the left indicator's `data-state`. Precedence: deleting/recovery/restarting/closing/starting, input, failure, inactive/unavailable, compaction/working (including known subagents), unread, pending prompt/rename RPC, ready. The Sending indicator queries the existing transport map, not composer state. Unread completion outranks an otherwise idle pending receipt: a response can settle before its acknowledgement, without requiring its RPC result. Draft clearing and Send recency already occurred at submission. Hollow circle = inactive, small dot = ready, ringed dot = unread, ? = input, ! = failure, ↻ = recovery. Working/sending/lifecycle transitions share a stable CSS ring; distinct accessible labels preserve their meanings. A deletion preview/confirmation lock does not change the underlying indicator: the `deleting` indicator input reflects `Tab.deletionExecuting`, not the `Tab.deleting` safety lock. Only the native post-confirmation quarantine/shutdown phase starts the Deleting ring, and unlocking clears it. Working counts/membership exclude the entire deletion transaction. Spinners respect reduced motion. Apply the transform compositing hint only to the animated CSS ring, not the whole row or sidebar. Reduced-motion rings and non-spinning states do not request a layer. Keep animation independent of Transcript scroll handlers and row publications. The sidebar ring (900 ms) and tool/Status area rings (800 ms) share the non-inheriting CSS angle registered in `src/pi/transcript.css`. Keep the angle on the rotating element or pseudo-element itself. See [WebKit evidence and retirement criteria](verification.md#spinner-motion) before changing the animation path.

Sidebar and session pickers consume the same [SessionListEntry](session-history.md#consumer-contracts) with a typed semantic `SessionStatus` projected from these existing inputs. `sessionStatusPresentation` alone maps it to accessible wording and glyphs; no lifecycle state is duplicated. All reuse `mountSessionRow` (`src/session-sidebar.ts`), the fields and layout in `src/session-row.tsx`, `updateSessionRowTime` and `.session-row`/`.session-indicator` styling. Both show title above muted relative time/date/harness, with indicator-only visible state and an accessible status name; Switch keeps status/Current search keywords without a visible Current prefix or status tooltip. Resume overlays matching open identities with the same sidebar projection (plus searchable/accessible Open membership, no badge); closed history shows a distinct dash. Pi row times retain identity-bound remembered/latest user-message recency; closed Copilot times use reported update metadata, not fabricated user-message times. Both session pickers append the shared selected-only, space-reserved Enter hint. History previews/path remain searchable but not a separate visible subtitle.

## Conversation visibility and blank surface

`active` remembers the navigation target for returning to All and cycling;
`presented` identifies the conversation actually visible. `sidebarTabs` retains
resolved rows only for `presented`, not a hidden remembered selection.
`SessionPresenter.show` owns renderer activation, root visibility/inertness and current-row markers. It publishes identity, eligibility and pop-out changes through the shell callbacks.
Restore parent/root visibility before activating the renderer so scroll geometry
is measured in the shown pane.

- A shown conversation must have a selected row in the current sidebar view.
  Entering Unread from a working/idle session without attention hides
  the entire conversation area, including transcript, status and composer. Do
  not automatically select another attention row. This also applies when the
  inbox contains other rows but none is selected.
- An empty Unread view has no conversation, empty-project buttons or
  prompts. Keep the Project bar and sidebar (including its working/idle status).
  Clear the session-mode badge; disable Reload/Delete; omit selected-session
  palette actions and ignore Cmd/Ctrl+W when no conversation is presented.
- Hide, never unload: suspend renderer geometry through `setActive(false)` and
  retain DOM, drafts, disclosures, follow intent/reader position and live children.
  Returning to All shows the remembered session without composer focus and
  requests its saved-session connection through the shared activation boundary.
  A persisted filtered view still boots blank without launching hidden entries.
- Completion of a hidden remembered session is unread and eligible for the
  existing background notification policy. New rows never automatically present
  their conversation or steal focus. Pending Pi dialogs keep existing modality.
- A completed row explicitly visited in Unread stays selected after its
  unread flag clears, so the response remains readable. This is not permission to
  retain an unrelated working session when entering the view.
- Explicit Switch session, cycling (even one hidden session), New and Resume
  reveal a target outside the inbox in All, persisting that view. Automatic
  Close/deletion replacement follows the [canonical navigation/connection policy](session-navigation.md#contracts), including inactive saved fallback connection after deletion barriers clear. Closing a hidden row never changes the presented conversation.
- Focus inside a newly hidden pane/row falls back to the current view tab unless
  a dialog owns focus. Hiding the sidebar itself does not hide the conversation;
  the invariant concerns view membership, not whether navigation is collapsed.
- Pop-outs synchronize with `presented` (null while blank), not `active`, so no
  reference window remains visible for an invisible conversation.

## Extension indicators

[Project extensions](project-extensions.md#ui-contributions) own the secondary-line indicator slot and optional collection views. Links are siblings of the selection button, never nested controls. Collections temporarily replace the list presentation, not navigation membership, the conversation or the persisted native filter. Discovery and link clicks must not select, resume, touch recency or mark anything read.

## Working view and counts

All counts all open `tabs`; Unread counts `needsAttention`; Working counts `isWorking`. Counts remain visible at zero, can overlap, and exclude retained resolved rows from the filtered counts. Header count text changes only when its value changes; muted parenthesized counts wrap as a unit at narrow sidebar widths.

`isWorking` requires an available session, no starting/closing/restarting/deleting/ended or input-waiting state, and authoritative `state.busy` (including compaction) or Pi-reported subagent activity via `presentActivity`. `agent_end` is not settlement. No polling, historical inference, new harness request or process lifecycle change.

The navigation model's second window-local `SessionAttention` instance tracks working membership/selected-row retention; the displayed Working rows filter its canonical All order, not arrival time. It reconciles on routine sidebar renders. Retention applies only while Working is selected; a selected run can settle without hiding the response being read, while its count falls to zero. Leaving the view removes that retention. A run arriving while blank does not open itself. Explicit filtered-out navigation switches to All; Close and deletion share connected-first replacement and fall back to All when needed, loading/reconnecting the selected saved replacement (deletion waits for completion). Working shares the existing mounted conversation, focus, draft, scroll and pop-out boundaries.

ArrowLeft/ArrowRight wrap All → Unread → Working; Home selects All and End selects Working. Roving tabindex and the panel's `aria-labelledby` follow the selected view.

## Empty-view working status

When Unread has no visible rows, `src/workspace-shell.tsx` displays the shared Working count from navigation. `src/app/project-session.ts` requires a connected session and its harness-reported `working` projection, excluding starting, closing, reloading, deleting, ended and input-waiting sessions. Display `1 session working…` or `N sessions working…`; only a zero count displays `No unread sessions.`. All's empty message remains `No open sessions.`. A retained selected row still suppresses the empty status.

The count is informational: it does not add working sessions to the inbox or change the attention badge. `agent_end` and compaction completion do not independently clear busy state; wait for Pi's reducer/snapshots to do so. No polling, native focus lookup or new harness requests.

Keep the status text and ellipsis nodes mounted, updating text only on actual count/state transitions so snapshots do not reset the CSS animation or repeatedly announce unchanged live-region text. Ellipsis is aria-hidden, pulses opacity without changing geometry, and stops animating under `prefers-reduced-motion: reduce`.

## Storage and boundaries

Sidebar width is independent of these views and recency; see [sidebar resizing](sidebar-resize.md) for its project-scoped app-state key, edge handle, zoom normalization and responsive caps.

App-managed state key: `nimrod.sidebar.view:<canonical cwd>` contains `all`, `unread` or `working`. Legacy `attention` restores as Unread and the next selection writes the new value. Missing/invalid values default All. It uses the existing Preferences state writer, not user settings or Pi session files. Each mounted window retains its chosen view; external state updates do not rebuild it.

The open layout remains `nimrod.tabs.v1:<canonical cwd>` with additive per-entry `lastUsed` and optional `pinned:true`; first-save identity promotion carries creation/local-Send recency into the verified canonical file. Previously persisted valid timestamps, including old selection-derived timestamps, remain compatible. `nimrod.recency.v1:<canonical cwd>` additionally maps canonical file paths to `{ sessionId, lastUsed }`, retaining recency after Close. The session ID must match before reuse; replaced files cannot inherit another session's timestamp. This cache holds no titles/conversation content. Temporary/demo sessions remain memory-only and are never recorded. `sessionBookkeeping.persist` in `src/app/project-state.ts` writes the cache only when metadata changes, not on every activity snapshot; selection and label refresh do not advance it.

Confirmed deletion removes cache entries in the mounted frontend and Rust's `deleted_state_updates`, including closed-project caches. Failed/unknown outcomes retain entries. Initial restoration also prunes cached success tombstones. Existing layout/cache recency wins over older historical metadata; opening history may discover newer real user-message time, but does not stamp use as now. Missing selection defaults to the most recent entry. External state broadcasts do not reorder an already-mounted window.

Attention reasons, ordering and selected-row retention are in-memory for the current window lifetime. They are not persisted or reconstructed from history on reopening. Restored inactive sessions are not attention by themselves. Selecting a view does not discover history, create sessions, delete files or change notification preferences. Revealing a remembered saved selection loads/reconnects its history through the normal activation boundary.

## Tests and verification

The counted-filter update adds shell coverage for overlapping counts, Working/compaction settlement and selected-row retention, blank arrivals, unchanged process ownership, three-view keyboard wrapping and Unread/Working restoration without hidden launches. Existing legacy `attention` restoration fixtures verify migration. Offline WebKit covers counted accessible tab names, Working selection/settlement and blank re-entry. Existing input/failure fixtures continue to cover Unread's broader attention semantics. A dedicated shell regression covers reported running/queued subagents, free-form status exclusion, input-waiting exclusion/resolution and unavailable/disconnected removal.

- `test/session.test.ts`: transport prompt/queue/rename/compaction results correlate independently; no acceptance-driven navigation hook remains. `test/native-view.test.ts` covers synchronous local Send effects for normal/steering/follow-up and image preparation, control/local-validation exclusions, and no repeat on late results.
- `test/session-sidebar.test.ts`: identity cache persistence/replacement/cleanup, relative/date thresholds and malformed/future values, indicator precedence, minute/visibility/focus timer cadence and disposal.
- Rust `sessions.rs`: exact-file/catalog parity, numeric/RFC3339 timestamp validation, ignored metadata/assistant/tool/compaction records and mtime independence; `session_deletion.rs`: confirmed-only closed-project cache pruning.
- `test/session-recency.test.ts`: timestamp validation, stable ties, immutable sorting, monotonic ordering, moved-row exclusion, zoom-aware anchoring and explicit reveal.
- `test/shell.test.ts`: startup selected-row prefer-top/minimum reveal with mocked geometry and inherited scroll offsets, top-visible reset, collapsed sidebar and persisted Unread/Working exclusions, unchanged navigation focus/recency and no repeat on activity (fixture coverage added; execution and native geometry acceptance pending); next/previous All-order cycling and wraparound, filtered/collapsed navigation, fresh order immediately on Send without navigation-derived recency, creation-time sorted insertion, minute refresh without IPC/state/order/focus/draft changes, historical Resume positioning, Close/Resume cache retention and confirmed-only cleanup, legacy metadata seeding distinct from RPC history, persisted All recency, no current-time refresh on selection/restore/rename, and accepted/rejected/unknown results after switching away without repeat recency, scroll or focus effects; current Working-to-top and unchanged Unread arrival order/scroll; existing selection/lifecycle tests identify sessions by mounted identity rather than sidebar indices.
- `test/browser/sidebar-recency.spec.ts`: fake-clock minute refresh preserving sidebar/transcript reading, draft/focus/order and process ownership; indicator shapes/spinner/reduced-motion checks; 15 independent offline children at 125% CSS zoom, immediate Send reorder/scroll-to-zero before a held RPC result, streaming/completion and a late background result preserving list position/draft/focus/conversation, row clicks and accepted renames preserving the complete order/viewport, and return-to-All reveal within the session panel; fixed New session/view-control geometry and a non-scrolling outer sidebar.
- `test/session-attention.test.ts`: arrival order, repeated updates, selected resolved retention, unresolved membership, close/removal, returned-array isolation.
- `test/shell.test.ts`: real shell/mocked IPC covers filtering, live completion, final failure/disconnect and input resolution, counts, full open-session palette, per-project view restore, history exclusion, keyboard order, unchanged child ownership, singular/plural working counts, stable pulse nodes, authoritative busy/compaction settlement, blank/inert conversations, restored attention views without hidden startup, action/Close suppression, hidden-session notification eligibility, and connected-first Close/deletion replacement, filtered-to-All fallback and inactive replacement (both reconnect; deletion waits for transaction release).
- `test/browser/workspace-tabs.spec.ts`: offline WebKit children cover arrival order, retained read row/count, view switching and user-driven All recency, hidden-session navigation switching to All, blank conversation surfaces, mounted draft/disclosure/reader-position restoration, independent live processes, empty working/idle transitions, real CSS pulse/reduced-motion behavior and existing layout/focus regressions.

When validation is explicitly requested, run `mise run test` and offline `npm run test:browser` for sidebar geometry/focus changes. Build/package the app only on explicit user request, then publish to main's CLI-visible app location per [build workflow](build-cache.md#explicit-build-and-publication-workflow). No real user sessions or OS notifications are used in fixtures. Native Tauri and Linux/Windows acceptance remain separate; ask the user to validate the visual feel in the packaged app.
