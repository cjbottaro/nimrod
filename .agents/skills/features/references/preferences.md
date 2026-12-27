# Preferences, bookkeeping and window state

[Multi-project persistence](multi-project-architecture.md#working-set-state-and-startup) owns working-set restoration, the global Interaction choice `projects.startup` and `nimrod.project-sidebar.v1`. Project preference snapshots are scoped by native project owner, not by the foreground selection.

**Status: implemented.** User guide: [Settings](../../../../docs/settings.md). Related: [Settings layout](settings-layout.md), [drafts/session storage](projects-and-sessions.md#ownership-discovery-and-persistence), [build workflow](build-cache.md).

## Specification and acceptance criteria

`runtime.copilotPath` is a global/project Runtime executable preference beside
Pi/Node; fallback is `copilot`. Native and TypeScript project-key validation,
provenance/reset, per-field commit and future-launch snapshots include it. It never
changes an active session or stores authentication. The bundled SDK is pinned
by the application, never selected by a user-installed SDK path.

Separate user-editable JSONC settings from app-managed state and session-local drafts. Preferences synchronize across windows without recreating conversations, restarting agents, settling submissions or replaying prompts. Runtime edits commit per field on native change, blur or Enter, never per keystroke, and affect future launch snapshots only.

Missing keys use defaults; malformed external files retain the last valid snapshot (defaults on fresh launch), flag the gear and expose errors. Correcting a file clears the error. UI saves preserve comments/unrelated keys and reject malformed/conflicting source, not silently retry.

## Code map

- `src/preferences.ts`: JSONC patches, validation, legacy migration, revision ordering, pending state-write comparison and native bridge. [Transcript logging](transcript-logs.md#boundary-and-settings) owns its global opt-in schema and legacy-setting migration.
- `src/settings.ts`: Runtime per-field dirty/version state, change/blur/Enter commits, page modality and focus.
- `src/settings-surface.ts`, `src/global-settings.ts`, `src-tauri/src/settings_window.rs`: shared scoped controls, isolated global Settings boot and singleton native window.
- `src/settings-navigation.ts`, `src/sidebar-resize.ts`: layout-only policies; [Settings layout](settings-layout.md) owns these contracts.
- `src/main.ts`: boot initialization, committed next-launch preferences and focus guards.
- `src-tauri/src/preferences.rs`: XDG paths, polling, serialized same-directory replacement and broadcasts.
- `src-tauri/src/window_state.rs`, `native_menu.rs`: geometry capture/restore and app-owned macOS Quit.
- `index.html`, `src/theme.css`, `src/workspace.css`: mounted page surfaces and error presentation.

## Runtime defaults

`src-tauri/src/main.rs:runtime_defaults` returns `pi` and `node` as literal command names, without searching installation directories or invoking `mise which node`. The shared preferences layer supplies `copilot` and `codex` command-name defaults. Settings values remain names; availability/launch resolve configured names through the app's PATH using their existing resolver. Explicit global/project paths are preserved; no settings migration or startup write. Finder/Dock PATH differences can require explicit paths. `find_program` remains available for other native consumers; their lookup behavior is unchanged.

Shell fixtures cover command-name Global Runtime values, inherited Project placeholders, no persistence of defaults and preserved explicit paths. Installed-runtime/platform acceptance remains pending.

## Startup harness availability

Product harnesses take one executable-availability snapshot during project-window
startup, after effective Runtime paths/defaults are initialized. Each concrete
integration supplies the required `HarnessProject.availability` port; the registry
awaits the lightweight discovery checks before exposing project actions/history,
then retains the existing separate native-owner initialization lifetimes. Discovery
resolves configured executables with launch's lookup rules; it never starts a
conversation, authenticates, sends a prompt or probes model/provider services.
Pi needs Pi plus Node (a Pi JS entry point need not be executable); Copilot needs
its CLI plus Node; Codex needs its CLI. Copilot/Codex stay unavailable on platforms
without their implemented process-tree ownership. This is installation discovery,
not CLI-version, authentication or successful-handshake acceptance.

Missing runtimes are an ordinary false result, not an application notice.
Unavailable harnesses contribute no creation, history Resume/Delete, mounted-row
delete/reload/rename or configuration actions. Restored rows, identity, pins and
drafts remain; selection never connects them. Local Close/pin remain available.
History refresh, focus, picker reopening and Runtime preference edits do not
invalidate availability. Install/uninstall or correcting an initially unavailable
runtime requires restarting Nimrod. Committed path edits still affect future
launches for harnesses already enabled by the snapshot; native launch validation
remains authoritative if an executable disappears afterward. Unexpected discovery
IPC errors remain visible, and installed-runtime history/launch failures are not
silently suppressed.

`src/harness-availability.ts` coalesces the once-only check; concrete Rust discovery
commands share executable resolution with launch. `test/harness-availability.test.ts`,
shell startup/history/restored-row fixtures and native resolver fixtures are authored;
[verification](verification.md#startup-harness-availability) records execution status.

Global-only `performance.transcriptTurns` is a non-negative safe integer (default 100; 0 disables windowing). Both preference validators enforce this. The shared session view schedules a full presentation refresh on a changed value; hidden sessions catch up on activation. See [transcript windowing](transcript-interaction.md#transcript-windowing).

## Project layering

Effective Nimrod preferences are built-in defaults → global JSONC → canonical-project JSONC; Pi configuration remains Pi-owned and unmodified. The optional project file is `<canonical cwd>/.nimrod/settings.json`, created only by an explicit override write. No ancestor discovery or automatic project-file migration. Keys applied at project scope: `appearance.theme`, `runtime.piPath`, `runtime.nodePath`, `runtime.copilotPath`, `runtime.codexPath`, `runtime.claudePath` and `interaction.autocompleteAccept`, plus `sessions.defaultHarness` ([creation contract](session-creation.md)). This allowlist is mirrored by `src/preferences.ts::PROJECT_SETTING_KEYS` and `src-tauri/src/project_preferences.rs::KEYS`; the [user-facing catalogue](../../../../docs/settings.md#project-overridable-settings) lists controls and application timing. Autocomplete acceptance is the validated `tab` (default) / `tabOrEnter` enum in `src/autocomplete-settings.ts`, mirrored natively; [composer completion](composer.md#shared-slash-completion) owns its keyboard meaning. Global/project saves use the existing queued JSONC/CAS writer, and Remove override deletes only the project key. No migration or startup write is needed. [Window translucency](translucency.md), zoom and send auto-follow are global-only: getters read the validated global layer and saves always target the global JSONC file, including zoom shortcuts invoked from project windows. Earlier project entries `appearance.zoom` and `appearance.autoFollowAfterSending` are tolerated but excluded before merged validation/provenance projection—even obsolete values cannot affect effective settings. Keep their raw source/comments for CAS and unrelated JSONC edits; do not automatically rewrite files or promote a project's former value into the global file. Other unsupported global-only keys are rejected in project files; imported palettes remain in the global library.

`src-tauri/src/project_preferences.rs` validates project files against global configuration, uses the existing bounded JSONC reader/symlink-preserving atomic writer and CAS rules, and derives every file path from native window ownership (not frontend-provided paths). Independent project revisions reject late snapshots; watcher fingerprints include project revision/membership, so external edits first observed by scoped reads cannot suppress later broadcasts; native polling invalidates all windows, each of which fetches only its owned scope through `src/native-preferences.ts`. Invalid project files retain the last valid override document and report a project-path error; UI writes do not overwrite malformed sources. Invalid effective snapshots retain the frontend's last valid effective settings. Global and project deletion reset their own layer only. Project watcher entries retire when their owning window closes. No UI file creation, harness RPC, process restarts or transcript reconstruction during preference synchronization.

`src/preferences.ts` preserves presence as provenance: equal-valued explicit overrides remain overrides. `useGlobal` deletes a JSONC key, never copies a global value. Each Runtime commit patches exactly one edited field in both scopes; untouched project fields continue inheriting, and untouched global paths are not rewritten from a stale draft snapshot. Runtime reload updates untouched fields independently while preserving dirty fields and authoritative launch defaults. Successful commits consume their authoritative effective-path result without overwriting newer edits. Fields remain enabled during persistence; local input and focus are not result-gated. Project Runtime clear-by-deletion likewise preserves newer per-field edits while its write is pending, without focus or form-disable gates. Project theme selection uses the global library without copying imports; import/remove controls are global-only. Removing an imported palette still referenced by a project can make that project's configuration invalid; Remove override removes the now-invalid theme override safely when its unchanged JSONC source still matches the expected bytes. Restore the palette or correct the project file explicitly for other invalid sources; malformed/changed disk files are never overwritten by this recovery path.

Project Runtime controls distinguish effective launch configuration from saved input presentation: inherited keys display empty values and global-layer/command-default placeholders; explicit overrides display actual text even if equal to the global value. `preferences.runtime(defaults, 'global')` reads the global layer without project overrides, using the same command-name fallbacks. `installRuntimeSettings` maintains saved UI-value baselines independently of effective `current()` paths, so snapshot/provenance/placeholder changes do not falsely mark pristine fields dirty or replace newer drafts. Reload projects equal-valued presence changes even when effective paths are unchanged. Placeholders update on global broadcasts while actual dirty text remains untouched.

Clearing a project Runtime field (empty or whitespace-only) commits through the existing `useGlobal` JSONC/CAS writer on change/blur/Enter, deleting exactly its key rather than storing an empty string or copying the global value. Pristine inherited-field blur performs no write. Nonblank edits keep existing path validation; Global Settings still rejects blanks. No native schema/validation relaxation, startup write, live process change or retry. Clear failures retain the blank draft and latest authoritative launch configuration, with field-scoped application notices. Existing per-field intent/version guards deduplicate change/blur and protect newer typing and disposal. Theme/autocomplete/default harness retain explicit source/reset controls; [Settings layout](settings-layout.md) owns presentation.

## Storage and synchronization

Defaults: `~/.config/nimrod/settings.json`, `~/.local/state/nimrod/state.json`, and saved snapshots in `~/.local/state/nimrod/popouts/`. Absolute XDG roots override on all platforms; empty/relative overrides fall back to home. Windows uses the user's home, not a registry/AppData-only layout.

The separate personal plugin bundle cache uses absolute `XDG_CACHE_HOME` or `~/.cache/nimrod/card-plugins/`; it is disposable compiled data, not settings, state, drafts or Pi history. Personal source placement grants directory trust; `cards.autoLoad` is a validated boolean escape hatch. Legacy per-manifest trust remains independent.

Modal style, duration, scan speed and Pixel appearance controls are global-only. The [modal motion contract](modal-layout.md#modal-motion) owns their JSONC keys, defaults, bounds and compatibility behavior. Their saves reuse the queued global JSONC/CAS writer and revision-ordered synchronization; project files reject these overrides.

Settings include appearance (including global-only [window translucency](translucency.md) and the [send auto-follow mode](transcript-interaction.md#auto-follow-after-sending), default `whenIdle`), notification boolean, [performance-diagnostics opt-in](performance-diagnostics.md), runtime paths, keybinding overrides and [card-plugin autoload/legacy manifests/trust/renderer overrides](card-plugins.md#current-code-and-preserved-evidence). Feature references own their schemas. State includes project/session layout, recency, last-session pointer, widths, command history, geometry, pop-out references and deletion guards. [Editable draft records](native-drafts.md) are scoped Rust-managed files with debounced asynchronous disk saves and no legacy-draft migration; image bytes are separate IndexedDB, temporary bytes memory-only. See [image paste](image-paste.md).

Global-only [typography](typography.md) adds `appearance.conversationFont`, `appearance.conversationFontSize`, `appearance.monospaceFont` and `appearance.monospaceFontSize`; getters always read the global layer and writes/reset always patch the global file. Omission uses the existing system stacks and 14 logical pixels. Native and frontend validation mirror family-name and 10–32 integer-size bounds. Reset removes these keys rather than copying defaults; project allowlisting rejects them. No migration or startup rewrite.

Each preferences/state file retains its 8 MiB cap; saved pop-out content stays in separate bounded files, never embedded in global state.

Rust polls both files every 500 ms, recognizing regular edits, atomic replacement and deletion. Revision-ordered broadcasts reject stale snapshots. Settings deletion resets defaults; state deletion clears remembered disk bookkeeping without closing live sessions. Already-mounted project layouts aren't rebuilt from state broadcasts; Settings width and applicable preferences synchronize explicitly.

Writes serialize natively, preserve dotfile symlinks, compare settings source text immediately before replacement and use same-directory temporary files. Detected CAS conflicts are visible and never retried. External editors remain unlocked; the final check/replacement race is not excluded.

### Unchanged bookkeeping writes

The shell's optimistic `save` adapter uses `saveStateIfChanged`: update local state immediately, but skip state IPC when the requested JSON equals the latest queued value for that key, or (with no pending write/error) the last received native snapshot. Routine foreground/background Pi snapshots may still call `persistTabs`, but unchanged layout does not enqueue a preferences operation, generate IPC, or rewrite state. Actual creation/identity, selection, rename, local Send recency and Close changes retain their existing save boundaries; no debounce, navigation gate, schema change or harness-event coalescing is added.

Track the latest pending value rather than comparing only against committed state: A → B → A must persist the final A even while the received snapshot still contains A. Explicit `saveState` requests share pending tracking, so they cannot be hidden by the conditional adapter. Capture JSON values before enqueueing to prevent later caller mutation from changing an in-flight request. A suppressed call returns no Promise, avoiding duplicate error handlers for the same pending request. Success/failure clears only its own matching pending entry; failures never become a durable-success cache and are not automatically replayed. A later independently triggered save can attempt the value again. Existing error routing is unchanged.

Frontend comparison follows revision-ordered snapshots, including external edits/state deletion, not the shell's optimistic `localState` map. It does not perform a fresh native read for a suppressed call; existing 500 ms polling/broadcast visibility and external-writer race boundaries still apply. Already-mounted layouts remain shell-owned rather than being rebuilt from external state.

Native `change_state` refreshes/validates files, merges the patch, and applies version normalization **before** comparing the resulting state to the refreshed snapshot. Equality returns the current snapshot without replacing the file or advancing its revision. This covers all native state mutation callers, preserving unrelated external keys and formatting on no-ops. Missing/deleted state is recreated on a real change; malformed-file and missing-entry guards remain effective even for identical patches. Native command responses/broadcast routing remain unchanged.

## Migration and lifecycle

Valid legacy theme/runtime/layout/recents/sidebar/last-session state migrates once, marked in versioned state. Existing configuration wins and sources are retained. State deletion removes the marker and may permit migration again. Migration never assigns a global draft to a resumed session or acknowledges/replays submissions.

Nonblank Runtime commits validate only the affected field as a nonempty single-line executable name/path; blank Project Runtime commits delete the override using the project-layer contract above; actual existence is checked on launch. Another partial/invalid draft must not block a valid field. Native change followed by blur is deduplicated by field edit version/value, including failure: no automatic retry. A subsequent edit can commit again. Enter commits the focused Runtime field (not during IME composition); the form has no Save button. External committed values update future launch paths while dirty fields retain their text. Failures retain the prior committed path and typed draft, reported with field-scoped application-notice causes; unrelated field success must not resolve another field's failure. Reset invalidates stale field presentation, and disposal suppresses late save feedback. `test/runtime-autosave.test.ts`, `test/runtime-inheritance.test.ts` (blank placeholders, equal-valued presence, single-key clears, dirty reload, pending/failing/disposed clears), existing Runtime/shell fixtures and offline browser Runtime/notice fixtures cover these boundaries.

Geometry is project scoped: cache normal physical placement/size/maximized state and save on orderly close/quit, not every drag. Bound restoration and missing-display fallback. Predefined AppKit Quit bypasses cancellable exit, so macOS Quit/⌘Q must stay app-owned through save and observed shutdown. Final-exit fallback flushes cached geometry synchronously without querying terminating windows. Abrupt death can lose recent geometry.

## Tests and platform pitfalls

Global-only regressions in preferences/native project fixtures, shell and `test/browser/settings-scopes.spec.ts` cover legacy ignored entries/comment preservation, global reads/writes from project contexts, hidden project controls, synchronized global controls, valid theme/runtime overrides and reader/session preservation. Added/updated without running tests/checks/builds; native acceptance remains pending.

New project-layer fixtures in `test/preferences.test.ts` and `src-tauri/src/project_preferences.rs` cover inheritance, equal-valued overrides, reset-by-deletion, global-only writes, per-project revisions, imported-library selection, malformed files/deletion and CAS refusal.

`test/preferences.test.ts`, `test/settings.test.ts`, `test/shell.test.ts` and native preferences/window-state tests cover JSONC preservation, migration, external changes, revision order, conflict/failure, dirty fields, startup focus and scoped geometry validation. No-op fixtures additionally cover queued/committed equality, A → B → A and mixed explicit/conditional requests, caller mutation, failed-write recovery, external edit/deletion invalidation, and native file-byte/revision preservation with malformed-file validation intact. A bundled shell regression feeds 200 foreground/background streaming deltas without state IPC while preserving output, draft/focus, selection persistence and rename persistence. These fixtures establish avoided work, not native responsiveness improvement under CPU contention. Subsequent user feedback and supplied packaged macOS reports show limited observed recovery under reported load; [verification](verification.md#performance-observation) owns that evidence and its attribution limits. Browser Settings sync/layout fixtures cover real HTML modality and unchanged conversation state; [Settings layout](settings-layout.md) maps them.

Multi-display/DPI placement, native macOS Quit/clipboard/file chooser behavior and Linux/possible Windows acceptance are not established by unit/jsdom tests. Run `mise run test` and relevant offline browser tests; build only on request. Historical optional Chromium checks are in [settings history](history/settings-migration.md).
