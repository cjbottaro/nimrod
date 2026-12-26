# Transcript layout, scrolling and focus

**Status: implemented.** User guide: [Reading conversations](../../../../docs/reading-conversations.md). Related: [cards](transcript-cards.md), [composer](composer.md), [navigation](session-navigation.md), [notifications](notifications.md).

## Specification and acceptance criteria

The transcript is its own scroll pane above the in-flow Status area/composer. Transcript, status content, submission notices and composer use fluid width with 20 CSS-pixel side gutters, not inherited 920/960px caps. Status background/separators remain full-width; launch forms/modals retain independent compact sizing.

The transcript pane scrolls vertically only. Turns wrap prose and unbroken text, including links and inline code. Wide code blocks, tables and tool output retain their own overflow behavior within the turn; they must not widen the pane. The content wrapper clips any residual horizontal overflow without becoming a second scroll container for the sticky stack.

Preserve live follow versus older-history reading through incremental updates, card/content resizing, composer growth, native zoom and hidden-session switching. Routine snapshots never steal focus or rebuild connected disclosure/spinner nodes. Each mounted session owns geometry, nodes and draft selection. Session notices occupy a bounded in-flow row above and outside the transcript pane, aligned with its gutters; application notices reserve shell space separately. Notice appearance/disclosure uses existing resize/follow ownership, never forced bottom navigation. See [error presentation](error-presentation.md).

## ACP POC reuse

`src/acp/session.ts` publishes display snapshots and continuous row revisions to the same mounted engine as the other integrations, not Pi events. Antigravity uses this adapter without a generic profile UI. `src/acp/permissions.ts` binds permissions to the originating session through the shared retained picker. See [ACP infrastructure](acp-harnesses.md), `test/acp-session.test.ts`, `test/conversation-view.test.ts` and `test/shell.test.ts` for adapter and mounted-consumer coverage.

## Code map

- `src/pi/transcript-scroll.ts`: sole deferred transcript-follow owner; capture/request/flush, reader cancellation, resize recovery and active suspension.
- `src/transcript-paint.ts` builds one synchronous plan per paint. An empty delta is not a missing revision. Only fallback or structural placement may read authoritative history; `src/transcript-activity-model.ts` shares row classification with the retained activity renderer.
- `src/transcript-renderer.ts` owns mounted rows, tool identity, placement, disclosure, per-output capture and recovery. Read geometry before the caller commits the painted snapshot; on reveal, flush while automatic scroll intent remains suspended. `src/transcript-media.ts` owns Markdown, inline previews, deferred media changes and code/link/response actions.
- `src/conversation-view.ts`: ordered delivery, pending and painted snapshots, explicit reset, viewport observers and bottom-navigation bridge. `src/pi/webview-client.ts` is the Pi compatibility entry.
- `src/pi/tool-card.ts`: independently scrolling per-card output; disclosure state.
- `src/main.ts`, `src/session-presenter.ts`, `src/app/session-notifications.ts`: activation, focus, visibility and notification navigation.
- `src/pi/transcript.css`, `src/theme.css`, `src/workspace.css`: fluid surfaces, overflow and focus/layout styling.

## Transcript windowing

`src/transcript-window.ts` projects the shared Pi, Copilot, Codex, Claude and Antigravity top-level user rows into a soft turn window on structural paints. Sticky rows remain independent. Nested user rows do not split a tool. Keep the lazy dirty-row path: no window scan per token. Gaps use cached turn heights or estimates; scroll/resize near a gap requests a coalesced authoritative repaint. Preserve visible anchors and scroll intent separately. Reuse ordered spacer nodes through reconciliation. At the bottom only fill visible gaps, not the older overscan margin. A gap check must not requeue an unchanged projection indefinitely. Clamp elastic offsets for intent and settle changed spacer extents through the scroll owner before paint. Reattach parked transcripts before measuring. Per-view reset clears heights, pins, disclosure choices and diagnostics. Eviction disposes cards; private plugin state and browser search outside mounted DOM are not retained. Global limit 0 opts out.

## Scroll invariants

- Capture follow intent before mutation and request deferred follow through the same owner. Native/fixture layout growth is not user intent.
- Explicit upward wheel/touch/key input and meaningful upward scrollbar movement cancel follow. Horizontal code scrolling must not cancel transcript following merely for a smaller vertical delta.
- Near-bottom threshold is 80 CSS pixels. Fractional WebKit settlement of at most 2px when recorded positions represent bottom must not cancel follow or latch interruption. A delayed programmatic scroll can arrive after Send's follow frame has flushed and an image has grown the content. Compare against the prior settled bottom even without a pending frame; unchanged/rounded old offsets must request the existing follow owner without overwriting settled geometry with the new extent. Repeated delayed events retain that baseline until follow/resize settles, preventing cumulative rounding drift. Meaningful upward scrollbar movement and explicit wheel/touch/key input still cancel.
- Resize uses previously settled geometry; don't combine new viewport dimensions with old offsets. Content-only image decoding also recovers follow from settled scroll/max offsets even when the pane dimensions are unchanged and Send's follow frames have already flushed. It must not re-enable follow after reader interruption. Bottom clamping after collapse is layout, not upward navigation.
- Hidden views suspend transcript painting as well as scroll bookkeeping, retaining the latest presentation snapshot, follow intent, reader offset and independent tool inspection. Ordered state/queue/receipt processing and background attention/notices remain live. Hide cancels/guards queued paint and output-restoration callbacks. Reveal the root, synchronously catch up while scroll intent is suspended, then reactivate scroll/disclosure/composer sizing before shell focus restoration; do not interpret zero hidden dimensions or catch-up growth as navigation. Reset/disposal remain immediate, distinct boundaries.
- Per-tool output inspection is independent from transcript follow and other tool outputs. An initial deferred alignment must not overwrite a nonzero offset established after the viewport first mounted. Streaming paints capture only affected card viewports before mutations and use one guarded deferred batch for affected live outputs, not registry-wide per-card callbacks. `DomCardController` retains synchronous per-key output restoration for affected cards, including completion/multiple custom viewports. Hide/reveal deliberately captures/restores all suspended inspection positions; full structural reconciliation owns registry pruning. See [affected-output work](../../performance-optimizations/references/tool-output-scroll-work.md).
- Steering and queued follow-up operation cards share one bottom-sticky transcript stack, with bounded independent overflow, no separator/extra gap and ordinary user-turn styling/spacing. They stay visible during older-history reading without enabling auto-follow. Steering/Queued text shimmer never changes layout; reduced-motion labels are static and inactive/hidden presentation pauses it. Stack additions, streaming growth, consumption/error unpinning and recovery use the same capture/request path; never force-scroll or rebuild the adopted user article. [Composer](composer.md#pending-user-turns-in-the-transcript) owns delivery lifecycle.
- Local [configuration changes](model-thinking.md#local-configuration-transcript-entries) share the same sticky stack/shimmer and capture/request owner as steering/queued operation cards, but never create Send-style navigation or canonical harness messages. Same-key replacements patch the article/title span; terminal unpinning preserves reader intent and anchors the local marker before future turns. Hidden catch-up and reduced motion reuse existing boundaries.
- Explicit bottom-navigation actions (valid notification click and qualifying local message submission under the preference below) override reading position/re-enable follow. Ordinary switching preserves it.

## Auto-follow after sending

**Global Settings → Appearance → Auto-follow after sending** is a global-only, app-wide synchronized preference, stored as `appearance.autoFollowAfterSending`: `always`, `whenIdle` (default), or `never`. TypeScript and Rust reject other values; omitted/deleted settings use the default. Existing installations without the key also receive the new default. Older project-file copies of this key are ignored and preserved without promotion; [Preferences](preferences.md#project-layering) owns compatibility and scope.

- Always: every locally validated message submission jumps to bottom and enables auto-follow, including steering and explicit queued follow-ups.
- When idle: only submissions made while the main agent is idle jump/follow. Busy steering and follow-ups preserve scroll intent; idle Option/Alt+Enter is an ordinary send. Background subagents do not count as main-agent work.
- Never: preserve current reader/follow intent, not disable existing auto-follow.
- Read the live preference and latest observed main-agent activity at local submission, after validation/clearing the draft and before dispatch/image preparation. Plain-text previews render through the same deferred follow owner; image preparation later respects the resulting intent and any intervening upward navigation.
- Reuse `TranscriptScroll.scrollToBottom()`; do not introduce a second scroll owner, smooth-scroll animation, focus change or acknowledgement gate. Upward navigation cancels follow immediately.
- Supported prompt slash expansions count as messages; `/name`, `/compact`, empty/blocked submissions and Stop do not navigate. Errors, receipts, authoritative user events and image readiness never repeat or undo the local jump.
- Preference edits/broadcasts alone never move a transcript, disable active following, mutate drafts or restart sessions. Failed saves restore the committed picker value and use the application notice strip.

Code: `src/preferences.ts` / `src-tauri/src/preferences.rs` validate/persist; `index.html` / `src/settings-surface.ts` own the global-only picker, synchronization and live renderer getter; `src/conversation-view-host.ts` / `conversation-view.ts` apply integration-classified local intent using the existing scroll owner.

Coverage added in preferences/native validation, shell Settings synchronization/failure and bundled renderer mode/delivery matrix, upward cancellation, late acknowledgement, slash/control exclusion and gated image-preparation fixtures. Offline browser idle-send cases cover all modes from bottom/history; default busy steering/queue cases retain reading, and idle image cases now expect follow. See [offline validation](verification.md#offline-test-gate); native acceptance remains separate.

## Focus, reset and zoom

Global [typography](typography.md) changes content fonts/sizes independently of zoom. Changed-only root notifications bracket reflow: active mounted views capture existing follow/output inspection before CSS changes and restore through existing composer/scroll owners afterward; hidden views skip measurements and reuse activation restoration. No synthetic input events, draft writes, focus changes, harness work or disclosure recreation.

Routine state/history refresh never focuses the composer. Explicit launch focuses once only when its session is still selected and no modal owns focus. Mounted view switching uses unique IDs and stable `data-pi-id` hooks; never reuse one renderer across sessions.

Explicit resume/restart resets session-local disclosure/composer presentation through the established boundary, without resetting siblings or replaying prompts. Settings uses HTML modality over unchanged underlying layout and restores prior focus; startup cannot focus through it.

Whole-app native webview page zoom is global-only (including shortcuts invoked in a project window), 75–200%, default 125%; reset is 100%. Never use font-size or CSS transforms as replacement. Requests serialize and only successful changes persist. Zoom doesn't refocus, mutate drafts or change harness state; resize/follow owns resulting geometry. [Keybindings](keybindings.md) owns dispatch/modal policy.

## Native link navigation

- `src-tauri/src/webview_navigation.rs` owns the native navigation/new-window backstop, installed by every welcome/project creation path in `workspace_windows.rs` and the shared new/restored pop-out helper in `popouts.rs`.
- Ordinary transcript/plugin/pop-out clicks retain their validated native link handlers. WebKit's context-menu **Open Link / Open URL** bypasses DOM click handlers; native navigation callbacks must cancel HTTP(S) navigation and hand the URL to the OS default browser asynchronously. New-window requests use the same handoff and always deny creation of an embedded browsing window.
- Allow only the local app entry document (root/index.html, query and fragment variants) at the exact Tauri app origin; development additionally allows the configured dev-server origin. Production never trusts the configured development HTTP origin. Same-origin non-document resources and unsupported schemes are blocked, not loaded or passed to the browser. Existing file-link/editor handling remains frontend-owned; a native file-navigation attempt is blocked.
- The project Transcript’s shared link handler replaces the native context menu only for supported local-file hrefs, offering **Open Link**, **Copy Link**, and **Open location** on right-click or Menu key/Shift+F10. Native menu requests bind to the originating link and active session; stale selections do not retarget. This is host presentation shared by Pi, Copilot, Claude Code, Codex and Antigravity, not a harness capability. Web links, non-link content and separate pop-out windows retain their existing behavior.
- **Open location** resolves against the owning project window with the ordinary native file-link parser, ignoring editor positions. It requires an existing file and preserves a symlink’s directory entry. macOS uses Finder reveal; Linux requests `org.freedesktop.FileManager1.ShowItems` via `gdbus` and falls back to opening the parent when the interface or client is unavailable. Failures are session notices. Native Finder and Linux file-manager behavior remain unverified.
- Cancel before browser handoff completes; an opener failure never falls back to in-webview navigation. `nimrod-link-error` targets only the originating webview; shell/pop-out listeners route it to the shared notice strip without retries, focus changes, session navigation or Pi work.
- No app-level Cmd+` interception or change to native cycling eligibility. The user reported cycling failure after replacing a project webview via its link context menu, closing it and reopening the project; the cycling cause remains unconfirmed. Native acceptance should exercise context-menu link opening in project/new/restored reference windows, then close/reopen and normal project-window cycling. Do not infer a cycling fix from navigation-policy fixtures.

## Tests and remaining acceptance

The idle image Send regression covers an old-bottom scroll arriving after Send but before image-load recovery. Preserve follow intent across growth and fractional settlement without overriding explicit reader cancellation. See [image input](image-paste.md#tests-and-acceptance) and [verification](verification.md#offline-test-gate) for scope and limitations.

New hidden-paint coverage in `test/native-view.test.ts`, `test/shell.test.ts`, `test/tool-disclosure.test.ts` and `test/browser/hidden-session-painting.spec.ts` targets zero hidden paints, synchronous catch-up, raced callbacks, ordered queue transitions, retained cards/plugins, paused disclosure timers and reader/follow/output inspection. Packaged reveal latency/responsiveness and platform behavior remain unverified.

`test/transcript-scroll.test.ts`, `test/native-view.test.ts`, tool/disclosure tests and offline WebKit workspace/steering/sidebar/settings/notification regressions cover rounding, pause/resume, identity, hidden geometry, focus and independent reading positions. The historical rounding reproducer is preserved in [verification history](history/verification.md#fractional-zoom-auto-follow-regression).

Rust `webview_navigation::tests` covers app entry/reload/query/fragment URLs, exact development origins, HTTP(S) navigation and new-window cancellation with a fixture opener, unsupported schemes/resources, and guard coverage of every window-creation path. `test/shell.test.ts` verifies originating-window-only browser failure notices in project/reference routes without navigation, retry or Pi launch. These do not exercise WebKit's actual context menu or the OS browser opener; macOS native acceptance and Linux/possible Windows verification remain pending.

When validation of scrolling changes is explicitly requested, use `mise run test` and `npm run test:browser`; do not run tests/checks automatically. Fixtures use CSS zoom/mock native IPC, not native Tauri page zoom. Native trackpad/keyboard, 5K/multi-display geometry, animation timing and Linux/possible Windows webviews require user/platform acceptance.
