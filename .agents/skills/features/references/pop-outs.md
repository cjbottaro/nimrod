# Nimrod pop-outs: implementation guide

**Status: implemented.** This reference owns current specifications and implementation details. [Verification status](verification.md) separates fixture evidence from native acceptance; [historical records](history/feature-records.md#pop-outs) retain prior execution records.

Read the [human feature guide](../../../../docs/pop-outs.md) and
[shared UI vocabulary](../../nimrod-ui-vocabulary/SKILL.md) first. Follow repository
`AGENTS.md` and [architecture](architecture.md). Paths below are
repository-root relative; run commands from the repository root.

This reference carries implementation detail, not a mandate to expand the feature.
Keep `docs/pop-outs.md` concise and user-facing; update this reference when changing
implementation, storage, invariants, platform workarounds or test coverage.

## Specification and acceptance criteria

Every capture is an immutable session note. Captures deduplicate per session/content/kind (and language for code). The note's lifetime is independent of the window. Explicit window Close clears only restore intent; only Delete note or confirmed session deletion removes the capture. Automatic visibility preserves focus; explicit opening focuses the reference.

## Product boundaries

- Session notes are capture-only: no blank notes, body editor or source-file changes.
- Snapshots belong to sessions within projects. Only the active project family's
  selected-session references are visible: the project window and its own pop-outs
  share one focus scope. Other projects retain independently selected sessions and
  running agents, but their references are hidden until that project is activated.
- Copy/Pop out are icon-only, in that left-to-right order: Pop out, Copy. Buttons
  have accessible labels/tooltips; copy success shows a checkmark for 1.2 seconds.
- Identical content of the same kind anywhere in one session shares a Pop-out, including across assistant turns. Code also matches on language.
- Switching sessions hides/shows windows. Closing the source session/project or quitting keeps saved notes and the open set. Closing a note window preserves the note and clears its open bit. Restore instantiates only notes whose open bit is set.
- Temporary/demo and pre-identity notes are runtime-only and can be closed/reopened while mounted. Provisional captures (including closed ones) promote when a saved owner is registered, even in the background.
- Confirmed session removal purges its notes. Pi purges by confirmed native file results across project scopes; namespaced Copilot and Codex successes use project-scoped cleanup keys from shared deletion reconciliation. The review reports the count in its reviewed scope; later confirmed descendants are cleaned too. Cancellation and failed/unknown results do not remove notes.
- No original message ID, block ordinal, transcript key or backlink is tracked.
  **Show in conversation is intentionally dropped, not a deferred requirement.**
- Native title bars/window controls remain. On macOS, pop-outs opt out of native
  window cycling while remaining focusable by click; ⌘W still closes the reference.
  Frameless/custom chrome was discussed and deferred; do not implement it as part
  of unrelated maintenance.
- Nimrod owns notes and window state. Harnesses own conversations. A saved note owner is exact Pi file/ID or the integration's namespaced saved identity under the registered project. The native sync payload projects a namespaced owner to `{ kind, sessionId }`; never forward the restored sidebar record with its name, recency or pin metadata. This is not evidence or a promise that the harness can restore its history.

## File map

| File | Responsibility |
| --- | --- |
| `src/pi/safe-markdown.ts` | Sanitized Markdown/highlighting; code-block actions; `renderCode` |
| `src/pi/code-actions.ts` | SVG icons and timed copy success/failure feedback |
| `src/transcript-media.ts` | Retained response action and delegated transcript Copy/Pop out clicks; source extraction |
| `src/response-markdown.ts`, `src/popout-trim.ts` | GFM block ranges, original source offsets, live trim controls and serialized commit |
| `src/main.ts`, `src/app/reference-windows.ts` | Session ownership/selection, native bridge, first-save promotion and errors |
| `src/session-popouts.ts` | Serialized/coalesced sync/open queue and stale-open guards |
| `src/command-palette.ts`, `src/session-context-menu.ts` | Session-scoped searchable browser with open/delete actions; native row-menu entry |
| `src/popout.ts` | Dedicated window boot, clipboard, links, appearance, close shortcut, teardown |
| `src/popout-presentation.ts` | Solid snapshot/preview lifetime, Markdown aliases, content-derived display titles and trim ownership |
| `src/popout.css` | Content-first layout; floating Markdown source Copy control |
| `src-tauri/src/popouts.rs` | Window-scoped registry, session verification, visibility, restore/promotion/close |
| `src-tauri/src/popout_store.rs` | Hashing, file/index schemas, bounds, atomic snapshot persistence |
| `src-tauri/src/popout_windows.rs` | Passive automatic visibility; macOS activation workaround |
| `src-tauri/src/main.rs` | Commands, window events, close-versus-quit routing and final flush |
| `src-tauri/src/preferences.rs` | Serialized app-state merging, removal and update-existing operations |
| `src-tauri/src/window_state.rs` | Geometry cache and bounded/missing-display restoration |
| `src-tauri/capabilities/popout.json` | Narrow permissions for `popout-*` windows |

## Open and render flow

1. The safe Markdown renderer decorates code blocks. Do not allow raw agent HTML
   to create buttons/native actions; action elements are constructed by DOM APIs.
2. Delegated transcript clicks use `codeBlockSource`, which reads `pre > code`
   textContent. The renderer posts `popOutCode` with `text` and `language`, not a
   transcript locator. Source bytes include whatever newlines the rendered block
   contains; do not silently trim or normalize them. The retained **Pop out response**
   button is inset in the assistant turn’s upper-right corner, out of flow and revealed on
   hover or focus (always shown on non-hover devices). It uses part of the transcript
   gutter without changing the Markdown width or overlapping nested code actions.
   It posts `popOutResponse` with the latest painted response text for its own
   assistant entry. It joins non-blank text blocks with a blank line without trimming
   individual blocks, omits thinking/tool cards, and never reads DOM text to recover
   Markdown. The shell maps this to the same native route with `response: true`
   and `language: 'markdown'`. Code blocks keep their separate action.
3. `src/main.ts` adds the mounted session ID and captured session display name,
   then queues the native open. Its guard checks that the session is still selected,
   present and not closing when the queued operation executes.
4. The native open verifies the calling project window and its registered selected
   session, hashes content, and finds an existing matching reference before creating
   a new UUID. It can recover an indexed snapshot even if an earlier native window
   creation failed. Explicit open shows, unminimizes and focuses that window.
5. Windows use `index.html?popout`, initially hidden with `focused(false)`. The
   frontend branches before mounting the project/session shell; no Pi controller,
   transport, composer or launch form is mounted in this route.
6. `code_popout_snapshot` returns data only for the calling pop-out's own native
   label. Do not add a caller-supplied path/ID that can read another window's data.

### Rendering and controls

- Markdown aliases are `markdown`, `md`, `mkdown`, `mkd`, case-insensitive after trim.
  Use the existing sanitized renderer, not an unsanitized Markdown/HTML sink.
- Other languages use `renderCode`, inserting source as text and sanitized
  highlighting. Markdown-looking code in another language remains literal code.
  Both rendering paths support explicit language labels, including Elixir aliases.
  Only transcript user text opts into conservative detection; Pop out captures the
  detected label via the existing header fallback. Snapshots never guess anew.
  Unknown/unlabeled snapshots stay plain text. See [syntax highlighting](syntax-highlighting.md).
  Existing snapshots retain their stored language; no fingerprint/storage migration.
- Remove nested Pop out actions in this window. Nested code Copy still works.
- There is no in-content session/“Read-only snapshot” header. Code keeps its
  language/Copy row; Markdown-labeled code keeps the floating upper-right Copy
  source icon and `.popout-markdown` reserves 38 CSS pixels to keep it clear of
  content. Responses have one toolbar row outside the scroll viewport for the trim
  slider and Copy source. The content gutter is 20 CSS pixels.
- Copy source returns original source for the visible range, not rendered text.
  Nested Copy returns only its own `pre > code` text. The pop-out and Nimrod's injected transcript presentation capability use native clipboard writes. Renderer fixtures/hosts without that capability retain browser clipboard plus the correlated host request/result fallback. Neither path submits prompts or needs a connected Pi child.
- Title generation reads the first non-empty heading from the sanitized Markdown
  DOM; code uses its first non-empty source line. Empty/heading-free content falls
  back to a language name. Normalize controls/whitespace and cap at 80 Unicode code
  points without splitting a surrogate pair. Set both document and native titles.
- `CodeSnapshot.title` still holds a captured session name for file compatibility;
  it is **not** the visible title and does not affect identity.
- Preferences snapshot/broadcasts apply theme and serialized native zoom updates.
  Remove event listeners on unload. Pop-out errors appear as an alert, with native
  lifecycle errors also broadcast via `nimrod-popout-error` to project windows.
- Intercept Markdown links; never navigate the app webview. `open_popout_link`
  derives cwd from the native entry and reuses `open_link_at` validation/editor or
  browser handoff. Stored cwd remains available independently of source history.
- New/restored references also install the shared [native navigation guard](transcript-interaction.md#native-link-navigation), covering context-menu URL opening and new-window requests that bypass DOM interception. Browser failures target only the originating reference's notice strip; unsupported native navigation cannot replace the snapshot.
- ⌘W / Ctrl+W calls native Close. Do not replace that with direct `destroy()`, which
  bypasses the saved window-intent update.

### Session notes browser

The bindable **Session notes…** action targets the selected session; the Session sidebar's row menu targets its own row without selecting or connecting it. The palette browser filters indexed title/snippet text, identifies existing windows, and uses its normal post-close acceptance boundary for Open note and Delete note. Opening a note for a different row selects it through normal navigation; listing itself never connects or restores a conversation. Delete uses the shared confirmation dialog and rechecks the mounted owner before dispatch. Browser listing never transports whole saved captures; legacy notes lacking summaries derive bounded metadata from their snapshots on demand. Native `list_session_notes`, `open_session_note` and `delete_session_note` scope every lookup to the calling project window and exact registered session; explicit open also requires current project/session eligibility.

### Response trim

- The trim slider is always visible next to Copy source when there is at least one mappable top-level GFM block. Each handle pairs a visual DOM thumb with a native range input for keyboard and assistive technology. The visual thumbs sit on opposite sides of their cut positions, so both remain draggable when their inner edges touch. Cut positions are half-open block boundaries and cannot cross. Equal positions preview and copy empty Markdown. Paragraphs, headings, lists, tables, quotes and code fences remain whole. Returning both handles to the ends clears the retained range. Only the focused thumb is filled; there is no outline around the whole input. Clicking the rail moves and focuses the nearer handle. Clicking or grabbing a thumb focuses its paired input without moving the cut on a click. Dragging captures the pointer and retains the resize cursor until release, cancellation or window blur. It leaves focus on that handle for arrow keys.
- Use the full capture's parsed tokens for preview (including resolved reference links), then the same sanitized renderer and code decoration as ordinary Markdown. Copy slices the exact original string, including its line endings; definitions outside the selected source aren't appended. If token boundaries cannot be mapped safely, show the full capture without Trim.
- Slider movement updates locally and coalesces preview to at most one render per frame. The moved boundary is revealed in the Pop-out’s viewport only. The title remains derived from the full response. No transcript change, new window, or native write is needed while dragging.
- Committed changes use `set_response_popout_trim` for the caller's own response window. Native operations serialize trim alongside geometry, promotion and Close. Pending commits coalesce without replacing optimistic local state. Errors use the Pop-out notice strip. Runtime-only references retain trim in the native registry; saved references use the same update-existing index path as geometry. Restore uses a saved range only if it still fits the parsed blocks.

### Card-plugin presentation capabilities

The [DOM card-plugin API](card-plugins.md#presentation-capabilities-and-interactive-proof-milestone-c) can request read-only Copy/Pop out and validated links. `main.ts` supplies selected-session/window guards; Pop out uses this same serialized session binding/open path, not plugin-supplied owner IDs. `open_card_link` derives cwd from the registered native project window rather than a child token, so historical cards do not need Pi connectivity. Hidden/modal/closing/disposed action requests are suppressed or rejected; core ownership/persistence remains unchanged.

## Identity and storage

Three identities serve different purposes:

1. **Nimrod UUID:** durable snapshot/file/window identity. Native labels are
   `popout-<uuid>` and filenames are `<uuid>.json`.
2. **Session owner:** canonical project cwd plus `PiSessionRef { path, sessionId }` or `NamedSessionRef { kind, sessionId }` for a saved session. Runtime-only entries use calling window/mounted session IDs.
3. **Content fingerprint:** a within-session matching key, not a session identity
   or source location.

The fingerprint is SHA-256 over:

```text
"nimrod.code-popout.v1\0"
+ normalized_language_byte_length as u64 big-endian
+ normalized_language UTF-8 bytes
+ exact_source UTF-8 bytes
```

Normalize language by trim/lowercase and map `md`, `mkd`, `mkdown` to `markdown`.
Response snapshots instead hash `"nimrod.response-popout.v1\\0" + exact_source UTF-8 bytes`, so identical Markdown-labeled code and responses remain distinct. Do not normalize source whitespace or include titles, window labels, runtime IDs, geometry, trim or turn position. A hash/schema change needs explicit compatibility work;
otherwise existing file validation and content matching will break.

Default storage (XDG overrides follow existing Preferences paths):

```text
~/.local/state/nimrod/state.json
  "nimrod.popout.v1:<uuid>" -> SavedPopout
~/.local/state/nimrod/popouts/<uuid>.json
  { version: 1, reference: SavedPopout, snapshot: CodeSnapshot }
```

`SavedPopout` contains `id`, `cwd`, a tagged `pi` or `named` owner, `fingerprint`, `geometry`, the `open` bit, optional bounded `details` (title, preview, created time), and optional `trim` (`start`/`end`, half-open zero-based block boundaries). Legacy inclusive `first`/`last` values decode to `start`/`end` with `end = last + 1`.
`CodeSnapshot` contains `session`, `title`, `text`, `language` and optional `response` (omitted for legacy/code captures). Its `session` is a captured mounted identity, not the durable ownership key used for restoration.
Old snapshot `key` fields are ignored on read and omitted on serialization; no
migration or user-file rewrite is required.

### Persistence invariants

- Exact source is capped at 16 MiB. Snapshot JSON files are capped at 100 MiB because
  JSON escaping can expand source up to sixfold. Global state retains its 8 MiB cap;
  never embed large snapshot content there.
- Only canonical UUID filenames are accepted. Validate absolute owner paths,
  source/schema/reference identity, fingerprint and geometry when loading.
- `save_new` writes a same-directory temporary file, syncs it, then uses
  `persist_noclobber`. Only afterward does it insert the state reference. A failed
  index write rolls back only that newly created file, never an existing snapshot.
- Files are immutable after creation. Geometry, trim and open/closed intent update only the index. File/index identity comparison ignores that presentation metadata. Legacy Pi records keep the same UUID, bytes, ownership and fingerprint; a missing open bit means open and a missing summary is loaded on demand.
- Metadata writes use `update_existing_state`, not insert/merge: a late update must not resurrect a pop-out already closed. Unchanged metadata skips persistence.
- Explicit deletion removes the state reference before unlinking the file.
  An unlink failure reports an unreferenced leftover file, rather than leaving a
  dangling note. A state-write failure retains the reference. An open-bit write failure retains the open window and reports the error.
- Missing/corrupt/mismatched snapshots are reported and kept for recovery. Do not
  silently delete their references, rewrite them, scan Pi sessions, or replay prompts.
- External state edits are not live window commands. Reconciliation happens at
  session-selection/identity boundaries; do not spawn windows from preference polling.

## Session synchronization and concurrency

`syncPopouts()` sends every mounted session's runtime ID and verified saved owner,
plus the selected session ID (or null). It runs at activation, first-save promotion,
source-session close, and project boot. Temporary/demo owners never get a saved Pi ref.

`installSessionPopouts` serializes work, coalesces queued selection updates and opens
only while the source remains selected. Disposal suppresses queued mutations and
late error messages. Do not let an open overtake native session registration.

Native `Popouts` holds a mutex-protected registry and a Tokio operations mutex.
Registry entries use `Arc<CodeSnapshot>` to avoid copying potentially large content
on each session synchronization. Each incoming sync updates the desired revision
before waiting for serialized operations; superseded work checks `current()` and
cannot take ownership of the newest selection. Project retirement invalidates late
opens/restores before child shutdown finishes.

New/changed Pi bindings use the exact file identity check; invalid Pi bindings remain runtime-only with a warning. The shell registers namespaced identities from mounted integration lifecycles; these never authorize access to native history files. Restore finds notes by project and exact saved owner, loads Nimrod's capture for open notes, and attaches it to the mounted session ID. No original transcript block is needed, and note restore itself does not connect the agent.

After promotion/geometry saving, windows with no corresponding mounted session are
released programmatically without deleting saved references. Source project Close
retires the registry owner, saves geometry and destroys its windows. Native Quit
captures geometry and flushes pop-out state before existing owned-child shutdown;
there is also an event-cached final-exit fallback. Do not route project Close/Quit
through explicit note-window Close (which clears restore intent) or Delete note.

## Project focus and visibility

`Registry.focused_window` tracks the last native Nimrod window receiving
`WindowEvent::Focused(true)`. A `popout-<uuid>` resolves to its entry's owning project;
ordinary window labels identify their own project scope. Visibility requires both
that foreground owner and the owner's selected mounted session, with no retirement.
The welcome window has no selected references, so focusing it hides project pop-outs.

- `src-tauri/src/main.rs` handles focus before the pop-out-specific early return.
  `on_focus` records the new scope synchronously; a same-owner reference focus does
  not trigger a project switch. Ignore blur events: project-to-pop-out transfer,
  native dialogs and switching to an external app must not hide the reference being
  used. A late focus event for an already removed pop-out is ignored.
- `hide_inactive` hides outgoing references immediately, without waiting behind
  the operations mutex or snapshot IO. `reconcile_visibility` then serializes the
  passive presentation of existing references. These focus paths do not read
  snapshot files, change selected sessions, write persistence or invoke Pi.
- Session synchronization also hides newly ineligible references before waiting
  for native operations. Background first-save promotion/restore can still proceed,
  but its windows stay hidden while another project owns the foreground scope.
- `show_restored` receives a latest-eligibility closure. On macOS it checks that
  closure inside the main-thread callback immediately before native presentation;
  a queued callback cannot reveal a project switched away from during restore.
  Other platforms check before their existing native show API; native acceptance
  remains platform-specific.
- Do not acquire `WorkspaceWindows.directories` in the main-thread focus callback:
  project routing holds that mutex across native window creation. Focus routing
  uses only the short-lived pop-out registry lock. Asynchronous session sync can
  seed a focused owner only when no native focus event has yet been observed.
- Explicit open must pass the same foreground-project/session eligibility checks.
  Do not allow a late queued click in a background project to activate its reference.
- This reacts to native window focus, not a hard-coded ⌘\` handler. Preserve OS
  window cycling and Linux/possible future Windows activation conventions.

## Native window cycling on macOS

Pop-outs remain ordinary focusable windows, not `NSPanel` instances. They are auxiliary
references for navigation: ⌘\` / Cycle Through Windows should skip them, including
when initiated from a focused reference. Do not replace native cycling with an app
keybinding or make references permanently non-focusable.

- `create_window` is asynchronous and awaits `popout_windows::configure_reference`
  immediately after building the hidden window, before geometry restoration/show.
  All first-open and restored-window creation paths use this helper.
- The macOS helper resolves the retained window's `NSWindow` on the main thread,
  removes `NSWindowCollectionBehavior::ParticipatesInCycle` and adds `IgnoresCycle`.
  Preserve all unrelated collection flags, including Spaces/full-screen behavior.
  Await the callback rather than racing configuration against presentation.
- Configuration failure removes the runtime entry and destroys that hidden window;
  any saved snapshot/reference remains available for a later retry.
- Project windows are not configured by this helper. Pop-out type, level, title bar,
  focusability, explicit-click focus, Close/⌘W and persistence are unchanged.
- Other platforms use a no-op configuration hook; do not claim macOS window-cycling
  behavior on Linux or a possible future Windows implementation. Native acceptance
  remains necessary, not inferred from flag-transform/source-guard unit tests.

## Native focus: keep the two paths separate

**Automatic restore/switch:** `popout_windows::show_restored`.

- Creating with `focused(false)` alone is insufficient on macOS: Tauri/Tao's
  `show()` calls AppKit `makeKeyAndOrderFront`, making the pop-out the keyboard target.
- Instead call `NSWindow.orderFront` on the main thread using Tauri's retained window
  handle. Resolve/use the pointer inside that callback; do not send raw pointers
  between threads. Await completion through the oneshot result.
- Skip already visible/minimized windows. Showing repeatedly can steal focus or
  undo minimization even when no session change occurred.
- Never repair this with a timer, a late composer `.focus()`, parent `set_focus()` or
  permanent non-focusable windows. Those approaches steal deliberate user focus,
  disrupt modal dialogs/other projects, or prevent reference-window interaction.
- The session shell's existing composer startup/selection focus and dialog modality
  stay authoritative. Windows/Linux use the existing show API plus guards; their
  native focus behavior remains unverified.

**Explicit click:** keep `show()` → `unminimize()` → `set_focus()` through `window_presentation::focus_reference`, without adding app activation. [Window presentation](window-presentation.md) owns the shared native sequence; this feature still owns reference eligibility and passive restore.

The pop-out must remain focusable/selectable when the user deliberately chooses it.
Its `popout-*` capability allows clipboard writes, native zoom, title changes and
Close; do not broaden it to project/session process controls.

## Tests and verification

Relevant tests:

- `test/native-view.test.ts`: action order/icons, exact source, locator-free duplicate payloads, response text isolation and retained action focus, clipboard fallback and feedback, safe code rendering.
- `test/response-markdown.test.ts`: GFM boundaries, exact source offsets, and reference links across trimmed edges.
- `test/session-popouts.test.ts`: coalescing, registration/open ordering, stale opens,
  background promotion, errors, disposal.
- `test/popout-presentation.test.ts`: aliases, sanitized/setext headings, fenced
  examples, language fallbacks, controls and Unicode title truncation.
- `test/shell.test.ts`: shell/native dispatch, restore ownership with regenerated
  runtime IDs, first-save promotion, selection/close, standalone route, copying,
  links/themes/titles and composer/dialog focus during delayed sync.
- `test/browser/popout.spec.ts`: real WebKit content-first layout, corner Copy
  clearance while scrolling, source copying, title dispatch, restored response trim, thumb-local focus and keyboard targeting, cursor retention when dragging touching thumbs, and transcript hover/focus without layout shift, with mocked IPC.
- Rust tests in `popout_store.rs`: disk round-trips without Pi/history, bounds,
  hashing, owner isolation, corrupt/missing files, rollback, geometry/no resurrection,
  legacy metadata compatibility and content larger than global state limits.
- Rust tests in `popouts.rs`/`popout_windows.rs`: owner/revision/retirement isolation,
  runtime-independent matching, project focus round-trips, selected-session filtering,
  same-owner pop-out focus, blur/welcome/closed-window handling, latest-scope guards
  while operations are busy, minimization guards and automatic/explicit path separation.
  Cycle tests cover flag preservation, conflicting cycle-flag removal, idempotence,
  and awaited configuration of hidden new/restored references without disabling focus.

When validation is explicitly requested, run `mise run test`. Build/package the app only on explicit user request, then publish to main's CLI-visible app location per [build workflow](build-cache.md#explicit-build-and-publication-workflow). Rendering/scrolling changes also warrant
`npm run test:browser`; these are offline fixtures, not the user's app. Never launch
or interrupt that app, run live compaction/model work, or modify user session/state
files to test persistence without explicit authorization.

Do not infer native acceptance from compiler/source-guard/jsdom/browser tests.
Ask the user to verify saved-session quit/relaunch focus, reference visibility on
session and project-window switching (including ⌘\` / ⇧⌘\` starting from both a project
and a reference), exclusion of new/restored pop-outs from native cycling, own-pop-out
click focus and ⌘W without hiding its siblings, close-versus-quit persistence, minimization, geometry
and multi-display behavior. Offline demos cannot verify restart persistence because
those sessions deliberately have runtime-only pop-outs.
