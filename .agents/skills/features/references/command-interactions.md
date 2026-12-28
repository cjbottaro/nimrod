# Command interactions

**Status: implemented.** This reference owns current specifications and implementation details. [Verification status](verification.md) separates fixture evidence from native acceptance; [historical records](history/feature-records.md#command-interactions) retain prior execution records.

Human guide: [Command interactions](../../../../docs/command-palette.md#pickers-and-cancellation).

## Specification and acceptance criteria

One interaction owns every palette page and entry point. Escape dismisses the whole palette interaction, Back alone returns to commands, accepted actions run after focus restoration, and stale results cannot mutate or reopen dismissed pages. Ordinary one-shot choices resolve as cancelled; retained agent decisions follow [dismiss-and-resume](dismiss-and-resume.md), leaving the underlying request pending.

[Session creation](session-creation.md) owns the default-harness and creation-type contract. `namedSession` always combines the name field and inline Harness listbox in this same shell, with shared footer navigation, Cancel and post-close acceptance. Its required choices argument carries adapter-filtered options and the effective default. Name-field Up/Down selects a harness without moving focus, changing the name or filtering choices; the list is separately Tab-focusable. Composition/modified editing keys stay native. `SelectionRequest.chooseItems` accepts optional non-error guidance for explicit default fallback.

## Ownership and extension points

`src/command-palette.ts` owns the window-local command interaction. Commands, session pickers, model/thinking selections and naming are pages within that interaction—not a stack of parent dialogs. Direct picker entry opens the shell without building or ranking Commands; explicit Back draws that page on demand. `src/solid-palette-view.tsx` owns the reactive page, query, matches, selection, status and committed layout; `src/solid-palette-row.tsx` keys option content by ID, occurrence and row kind. The native input owns editing and IME. `src/main.ts` composes commands with `src/app/session-actions.ts` and `src/app/session-pages.ts`; `src/keybindings.ts` supplies entry-point dispatch. `index.html` supplies the shared modal and Escape hint.

A draw can be nested inside a Solid batch, including when a retained decision opens. Capture the old anchor before publication; reveal the selected row or restore the anchor only after the corresponding page's rows and bindings commit. Replacement, close or disposal must invalidate pending layout. Keep preview callbacks and explicit keyboard navigation synchronous. See `test/command-palette.test.ts`.

Color-theme preview uses `startPreviewSelection()` with lifecycle-owned rollback; see [themes](themes.md#bundled-catalog-and-command-palette-picker). Its hover handling is preview-only and leaves other picker behavior unchanged.

Ordinary Settings field choices use `startSelection` with an explicit open Settings parent, alongside the existing theme preview exception. They cannot replace an already-open palette or bypass unrelated nested-dialog priority; cancellation leaves preferences unchanged and restores the field opener. [Control patterns](controls.md#settings-choice-lifecycle) owns this composition; field commits remain with the concrete Settings controllers.

MCP inspection uses `startInspection()` in the same lifecycle: details follow the selected row, Enter in the search field does not execute a row action, and explicit action buttons stay in the details pane. Each open requests a new snapshot, and Escape/Back/cancellation suppress stale presentation. See [MCP inspector](mcp-inspector.md).

Add a picker through `startSelection()` or the existing page lifecycle, not a feature-specific dialog key handler. `beginPage()` owns query reset, Back/Retry controls and request generation. Page content may differ; dismissal must not branch on page mode or entry point. There is no new generic harness or global modal framework.

Repeated deletion is one deliberate nested-dialog interaction: the shared deletion session page stays mounted and visible while its tree review owns focus and Escape. Only that executing page authorizes review coverage; all other dialogs retain priority. Discovery continues while review owns focus; accumulated publications are buffered without changing the covered picker. Settlement applies the latest buffered page, filters authoritative tombstones and reconciles keyed survivors without rediscovery. Cancel retains the selected identity; deletion chooses a surviving pre-review neighbor rather than a new arrival. Screen anchors are preserved. Escape from the picker dismisses the interaction. Generation/disposal guards reject stale completions after API closure or newer pages; no automatic reopening. See [deletion picker](session-deletion.md#repeated-deletion-picker).

Project navigation is another shared page, not a separate modal controller; see [recent-project picker](projects-and-sessions.md#recent-project-picker). Its recent-directory page uses inline project rows and has no OS folder-chooser action; native File Open / Cmd/Ctrl+O is separate.
Command-list sorting and accepted-command history are independent of page lifecycle; see [Command ranking](command-ranking.md). Subordinate picker order is unchanged.

## Retained decision interactions

[Dismiss-and-resume](dismiss-and-resume.md) owns the shared UX workflow.
`startRetainedSelection` is its shared presentation lifecycle used by
[Copilot permissions](copilot-sdk.md#permission-choices-and-interaction) and
[agent questions](copilot-sdk.md#questions-and-custom-answers).
It refuses to replace an already-open dialog; its standalone page hides
application Back/Retry and does not enter command rankings. `show` supplies
operation context and choices, `query` reads the current page's exact filter text (empty after invalidation), `remaining` patches only header text, and `focus`
restores the filter only when no child/higher-priority dialog is open. Choosing
runs the guarded page action without closing the shell; the concrete owner
advances it or explicitly cancels it when empty.

Escape/native close still dismisses the whole palette interaction and invalidates
callbacks synchronously. Unlike `chooseItems`, this API does not own a harness
decision promise: dismissal notifies the concrete owner, which leaves its queue
pending behind its Pending-action banner (**Review requests** for permissions,
**Answer question** for questions). It never translates Escape into a harness response.
A nested host input dialog is a deliberate exception for denial feedback or custom answers: only
the top modal handles Escape; cancellation returns to the mounted picker, submit
advances it. Owner-generation/AbortSignal guards retire both on cancellation.
Existing one-shot selections and post-close application actions are unchanged.

### Question row presentation

The shared `src/question-interaction.ts` marks offered answers with a typographic bullet, **Enter your own answer…** with a pencil, and the adapter-opted-in **Ignore question** with a circle-slash. All use the same muted 14px leading gutter; selected markers inherit the selection foreground. Offered answers and utility actions have distinct `PaletteItem.group` values. `src/solid-palette-row.tsx` computes spacing between adjacent visible groups after filtering, so utility-only lists have no leading gap and Ignore does not acquire a second divider. No headings, extra listbox options, destructive colors or numeric shortcuts are added.

If free text is the sole action (no offered choices or Ignore), the retained page uses form presentation with an initially focused textarea, no filter/list, and **Submit answer**. Enter submits, Shift+Enter inserts a newline, and IME/repeated Enter cannot submit. Blank or over-limit input stays open with field validation. Dismissal/navigation retains the unsent field with the pending entry, not in the Composer or persistent drafts. The same shell can advance between form and choice pages.

When the adapter allows freeform input alongside other actions, the custom-answer action opts into `PaletteItem.alwaysVisible`: filtering never removes it, even with no matching choices. Activating it opens the existing nested input prefilled with the exact query; it does not submit until **Submit answer** (or Enter in the input). Cancelling retains the parent query and pending request. Literal choices still filter normally, and adapters that forbid freeform do not gain it. Copilot and Codex integration UI forward the prefill to `Dialogs.input`; response semantics remain adapter-owned.

`PaletteItem.marker` is opt-in decorative presentation rendered by `src/palette-item-marker.ts`: markers are aria-hidden, SVGs are non-focusable, and labels, native answer payloads, search text and existing model/current markers remain unchanged. Copilot and both Codex question paths share this presentation; Ignore availability stays adapter-owned. Count-only updates do not reset the focused field, filter or nested input. `test/copilot-questions.test.ts` and `test/codex-questions.test.ts` cover markers, literal answers, filtering/group boundaries and conditional Ignore. [Verification](verification.md#shared-question-picker-presentation) owns execution and visual acceptance status.

## Copilot harness choices

[Copilot SDK slash commands](copilot-commands.md) can request modal choices through
`startSelection(..., standalone:true)` and `chooseItems()`. Rows retain opaque
IDs and supplied labels/descriptions; standalone pages hide application Back and
Retry. They reuse Escape, close-time focus restoration and stale-page guards,
without registering app actions or ranking usage. The shell checks exact session,
connection, presentation, Settings/modal state and the command's AbortSignal;
background/late results never open or replace a modal. Switching away, Stop and
disconnect cancel the owning command interaction. Existing palette model actions
remain independent. See [offline validation](verification.md#offline-test-gate).

## ACP POC commands

Only registered product actions enter the palette/shared shortcut dispatcher. `new-acp` and `acp-options` are removed; their saved overrides are inert. Generic ACP adapters remain internal, with no creation/options pages. Pi and Copilot contribute their supported session actions, revalidated against the originating session. Resume and Delete use their separate history/deletion sources. Model/thinking controls keep session-bound choices; background or stale results never open another session's picker. [ACP scope](acp-harnesses.md#boundaries-and-code-map) records the retained infrastructure boundary.

The [presentation extraction rationale](harness-presentation.md) documents this internal contribution boundary, distinct from public card-content plugins. New/updated extraction and mode fixtures pass in the full offline gates; native acceptance remains pending.

## Lifecycle contract

- Escape from any control and the native dialog `cancel` event call `closeInteraction()` with no action. Public `close()` and an active selection request's `cancel()` use the same path. All dismiss the entire palette interaction; none invoke commands or navigate backward. For retained decisions this closes presentation only, not the underlying request.
- `closeInteraction(action?)` is the sole controlled close boundary. It synchronously invalidates request generations, resolves a pending choice to `undefined`, clears naming/Retry callbacks, and closes the modal. Metadata RPCs may finish in the background, but cannot update or reopen a dismissed page or mutate a preference through a canceled choice.
- Resume passes an AbortSignal and generation-bound page publisher to history composition. Each source/page can publish usable rows before other sources finish; these rows are actionable without waiting for all discovery. Closing, Back, Refresh, replacing the page or disposal aborts the consumer and rejects stale publications. This does not stop project-owned discovery or send ACP turn cancellation. Resume sorts each publication by displayed recency across sources after overlaying open rows; equal times retain source order. The current query/selected identity is retained across incremental results. Explicit Resume/Delete discovery queries every registered history source without requiring prior project association; session rows reconcile by key and preserve a visible screen anchor. Deletion review pauses presentation, not discovery; its settlement follows the [deletion picker contract](session-deletion.md#repeated-deletion-picker).
- Successful selection/naming passes an action to that same boundary. After the real modal close, the controlled path retires the page, restores the original workspace focus and invokes the accepted action once before accepting subsequent input. Canceling is distinct from accepting an action; failure never replays it.
- [Shared modal motion](modal-layout.md#modal-motion) may retain only an inert decorative snapshot after `closeModal` performs the real native close. It never gates callbacks/focus or counts as an open dialog; a new modal retires old snapshots. Page-to-page picker updates remain mounted without replaying entrance motion.
- Native `close` events are queued. Controlled close does not wait for that event to permit the next shortcut. Ignore notifications if already closed, closing synchronously or reopened; a previous notification cannot invalidate a new page, replace its opener, or steal its focus. Activation also requires an open dialog. Duplicate input after closing is inert.
- The close listener retains cleanup for external/native closes. Focus restoration checks that the opener is connected, visible/not inert, and no higher-priority dialog is open.
- Only the explicit Back button calls `commands()`. Back cancels pending choice/naming state, invalidates stale results and restores the command query while keeping the modal open. Naming retains its compact UI without a Back button.
- IME/229 remains excluded from keyboard cancellation/activation. Native modality and the shell dispatcher preserve higher-priority Pi dialogs. Genuine nested dialogs (Pi extension above the palette, recorder inside Settings) retain their own cancellation; Escape is not a global close-all-dialogs command.

## Creation selection markers

Creation pickers use the same aria-hidden 14px typographic-dot gutter as configuration choices, but their dot tracks the **highlighted candidate**, not an applied/default value. Normal/temporary creation opts into `chooseItems(..., current, guidance, 'selection')`; named creation uses this policy intrinsically. The effective default only initializes navigation. Keyboard navigation, filtering and pointer movement/clicks keep dot and `aria-selected` together, with one dot among the visible rows (none for an empty list). Marker changes patch the mounted row spans; pointer navigation preserves name/filter focus and does not auto-scroll the list. Pointer movement in named creation changes the candidate only; it never creates or modifies the typed name. Acceptance, cancellation, preference storage and capabilities are unchanged.

Selection-tracking choices publish no `aria-current` or fixed Current search alias; `aria-selected` and the existing active-descendant/selected-harness live status expose the candidate. Page entry and ordinary choices reset marker policy to `current`, preserving model/thinking/Settings applied-value dots, configuration pointer behavior, project membership markers, preview and retained-choice semantics. Marker-policy, named-list, shell routing and offline browser fixtures do not establish native visual acceptance.

## Model and thinking-level selection markers

`SelectionRequest.choose()` maps Pi's acknowledged current value to `PaletteItem.current`, independently of the navigation index. Selection pages render an aria-hidden typographic `•` in a fixed 14px `.palette-selection-marker` slot for every row (empty for unselected values); `src/workspace.css` sizes it at 1.1em with the separator's muted foreground. No session-indicator primitive, circle background or Current subtitle is used. The Open recent project page reuses this marker/blank-slot presentation with `PaletteItem.projectOpen` rather than `current`: dots mean open project-window membership (potentially multiple rows), not the current project. Project-specific CSS narrows only that page's dot slot to 8px with a 4px name gap (model/thinking slots remain 14px); the right-aligned Enter hint follows `aria-selected` visibility with its space always reserved. It uses an accessible Open project window label rather than `aria-current`; Open remains a search alias. `aria-current=true` exposes the current value, while the existing `aria-selected`/`aria-activedescendant` contract continues to track keyboard navigation. Row highlights and hover remain separate from the bullet, including after filtering. Pi acknowledgement, cancellation and focus behavior are unchanged.

## Regression coverage

- `test/command-palette.test.ts`: all current page kinds and a future-feature selection, direct/palette entry, keyboard/native/API dismissal, pending-choice cancellation, deferred native close, stale metadata, explicit Back/query retention, accepted action after focus restoration, IME/repeated Enter and refresh/error paths.
- `test/shell.test.ts`: direct session/model/thinking shortcuts and status controls now assert one-Escape closure, with drafts, session lifecycle and prompt-free behavior retained; Pi dialog priority is unchanged.
- `test/browser/preferences.spec.ts`: both picker bullet markers, blank-slot label alignment and separator-relative size, independent keyboard/hover highlights, and acknowledged effort changes without submitting the draft.
- `test/browser/keybindings.spec.ts`: direct shortcuts dismiss in one press and retain composer focus/draft.
- `test/browser/workspace-tabs.spec.ts`: offline streaming continues under the palette; explicit Back retains the command query and one Escape from Resume restores the untouched composer. Naming cancellation retains the live session.

When validation is explicitly requested, run `mise run test` and offline `npm run test:browser`. Build/package the app only on explicit user request, then publish to main's CLI-visible app location per [build workflow](build-cache.md#explicit-build-and-publication-workflow). Fixture/WebKit coverage does not establish native Tauri focus acceptance or Linux/Windows parity. Do not launch or interrupt the user's app for validation.
