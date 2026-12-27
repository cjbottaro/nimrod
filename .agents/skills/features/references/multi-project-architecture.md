# Multi-project implementation architecture

The [product contract](multi-project.md) owns behavior. This page maps the implementation and isolation boundaries; [verification](verification.md) owns executed evidence. Paths below are relative to the repository or to `src/` and `src-tauri/src/` respectively.

## Second-pass remediation gates

The five reviews of `b3e697d9` identified lifecycle failures, not a reason to discard retained project documents. Keep the desktop and harness contracts. Require these gates before merge:

1. Native admission: retire every hydrated owner on document replacement or loss; reject late commands and activation registration, cancel pending deletion admission, drain operations, retain uncertain cwd reservations. Never present a failed retirement as usable.
2. Parent shell: keep navigation, filter retention, list anchor, close review and mount failure recovery available independently of any frame. Scope notification navigation to the exact session and preserve non-conversation focus. Avoid per-document global invalidation storms.
3. Shutdown and persistence: latch Close/Quit until acknowledged, provide native recovery, serialize review and commit. Respect per-session close policies, freeze new input, drain JS and native writes, then revalidate. Preserve standalone-suppressed bookmarks and warm state, serialize reorder and external selection, and make unavailable projects recoverable.
4. Evidence: exercise delayed and rejected operations, stale owners, restart and first-opener ordering, retained UI and mixed concurrency. Compare resource use across one and five projects. Repeat independent review; fixtures do not establish native acceptance.

## Runtime boundary

One physical main window, one webview, one shell, and a retained same-origin project document per **initialized** ordinary project. Switching changes presentation, never transport ownership. Dormant restored directories have no project document, harness registry, extension activation or history connection yet.

`main.ts` branches on `?projects` before ordinary project boot. `project-shell.ts` owns the working-set projection, physical window lifecycle, retained frame map, sidebar preferences, MRU and activity summaries. Each frame loads `index.html?project-frame` and receives its port on the frame element **before insertion**. The frame owns its own `main()` closure, `ProjectWindow` getters in `app/project-session.ts`, `SessionNavigation`, `SessionConnection`, harness registry, settings surface, extension and card catalogs, `NativeDrafts`, attachments, palette and retained workspace. `Tab.project` is the harness's project implementation, not the directory. Standalone windows continue to mount one ordinary `main()` directly; Settings and pop-outs retain their own entry paths.

Why not call `enterWorkspace(B)` a second time? It mutates `workspace`, replaces draft owners and would append B’s rows to A’s navigation. A's `sessionHost.current()` would fail while other callbacks would see B’s settings. A second registry with unmodified IPC is also unsafe: every harness has a startup cleanup path which used to operate on the whole physical window.

Why documents, not multiple native webviews or an inactive DOM fragment? Project documents preserve document IDs, composition, Solid roots, extension module state, dialogs, CSS, scroll and listener lifetimes without serializing or reconstructing UI. Switching never reparents a frame (removal destroys its document). A single native webview keeps native menu/focus and Tauri channels in one place. Tradeoffs: per-document module and DOM memory, shared UI thread and same-origin trust. This is **not** a sandbox; do not promise isolation from malicious approved code. No new public extension layout slot or harness protocol.

## Launch boundary and standalone gate

`bin/nimrod` defaults to the caller's cwd. `main.rs` handles the initial `cli::Request` before `CliRequests.ready`; `cli.rs` drains forwarded launches. Preserve [ordered forwarding](single-instance.md). The ordinary router canonicalizes and serializes directory opens. CLI launches, native Open project, `app/project-picker.ts` and Open recent ultimately use the same first-opener decision. An explicit form submission may adopt a preallocated welcome owner, preserving its generation and explicit New/Resume intent. External launches do not adopt a pending form action.

Linux Wayland `--desktop-app-id` uses a dedicated GTK toplevel and `linux_project_identity.rs`. This is desktop identity, not a separate Nimrod process. Keep standalone dispatch outside ordinary restoration; never retag the shared main window. First check registered standalone directories, then ordinary membership (including dormant rows). Explicit cross-mode requests focus the existing owner; passive restoration skips standalone-owned paths. Verify distinct Alt+Tab and dock grouping with a matching GNOME Wayland launcher; counting native windows is insufficient. Preserve [Ctrl+Q scope and X11/macOS limitations](../../../../docs/projects.md#project-desktop-launchers-linux-wayland).

## Ownership and native routing

| Identity | Purpose |
| --- | --- |
| Physical label | Tauri destination, native menus, focus, geometry, appearance, destruction. Never infer the cwd from the selected project. |
| Canonical directory | Durable identity, deduplication, exact cwd and existing data keys. Never basename or row index. |
| `project-<UUID>` | One open incarnation. Native `WorkingSet.entries` owns ordinary membership; `WorkspaceWindows.directories` maps hydrated owners and standalone labels to paths. Not persisted. Reopening allocates a different ID. |
| Session token, SDK generation, operation ID | Narrower ownership and replay guards inside the project. Keep global writer exclusions and reservation gates. |

`project-frame.ts` binds Tauri's **main-frame** callback table before project imports. Project invocations carry the bound `projectOwner` alongside command arguments. Plugin operations stay physical. `project_owner.rs::ProjectWindow` is a Tauri `CommandArg`: validate the supplied owner against the actual caller and native membership, including the distinct unbound welcome case. `owner()` selects project resources; dereferenced `window.label()` is still the real Tauri label. No owner override is needed for standalone or auxiliary windows. Never pass a logical owner directly to `get_webview_window`.

Use `physical()` and `payload()` to route targeted events to the real webview and unwrap only in the matching frame. Global broadcasts remain global. Keep ordered session `Channel` packets untouched; no asynchronous postMessage hop before synchronous snapshot application. Unregister frame callbacks and listeners on removal. Native events without a project target such as opening the recent picker are consumed only by the foreground document.

### Harness and side-channel audit

- **Pi:** `pi/integration.ts` initializes with `stop_pi` and a deletion snapshot. `main.rs` checks exact cwd; `workspaces.rs` enforces one cwd per owner, global file reservations, observed exit and freeze. `session_deletion.rs` participants, reports, cancellation and review are keyed by owner, including hidden initialized runtimes. Two projects in one window must never overwrite each other's acknowledgements. Dormant entries use closed-project persisted cleanup. Preserve fail-closed timeouts and token/file validation.
- **Antigravity:** `acp/window-owner.ts` memoizes `stop_acp` per host. Scope `acp.rs` processes, `antigravity/cli.rs` cwd and `antigravity/deletion.rs` tickets to the owner. Preserve cross-owner UUID checks.
- **Copilot and Claude Code:** `copilot/integration.ts` and `claude/integration.ts` obtain independent generations via `stop_copilot` and `stop_claude`. `copilot.rs::SdkBridgeHost` and Claude's separate instance use the owner for generation, launch, catalog, writes and stop.
- **Codex:** `codex/integration.ts` obtains a generation with `stop_codex`. `codex.rs` and `codex_deletion.rs` bind client generations, catalog and review/operation ownership. Preserve uncertain reservations. Detach owned clients only; never terminate the shared daemon.
- `workspace_windows.rs`, `main.rs`, `drafts.rs`, `project_preferences.rs`, `tool_image_preview.rs` derive or validate paths against the caller's owner. Keep existing CAS, draft revisions and saved-session checks.
- `project_extensions.rs`, `customization_authoring.rs`: owner-bound discovery, trust and execution; cancel subprocesses by owner + activation. [Global installations](unified-extensions.md) do not share mutable activation state. The Project sidebar is outside the workspace extension scope. `ui-templates.ts` keeps the four-slot validation and retained existing layout group, including right-side Session sidebar. Frame-local themes and CSS remain mounted. The bridge only publishes the foreground native appearance and reapplies it on return.
- `cli_actions.rs`: readiness, requests and completion use owner + request ID. Background reload does not select the project. No activation on behalf of a dormant target and no retry after ambiguous delivery.
- `notifications.rs` and `app/session-notifications.ts`: owner-targeted clicks still validate session ID and token before and after focus. Navigation revisions guard late focus; activate the owning project before showing its conversation. `popouts.rs` registrations and retirement use the same owner. Preserve passive reference restoration. Image drop grants belong to the owner at dispatch, not a later selection.

## Frontend switching

1. A local selection changes presentation immediately; native mutations return revisioned snapshots. Subscribe before requesting the initial snapshot so forwarded opens cannot be lost. Reject older snapshots. One pending frame per owner; show opening feedback while its document boots. Late readiness cannot select its owner.
2. Save the presented session independently of logical selection. Suspend `SessionPresenter` before hiding the outgoing frame, park the Transcript with live geometry, suspend notices and interaction presentation, and clear deferred connection requests. Do not cancel a running agent or settle pending decisions.
3. Reveal and size the incoming document before showing the parked session and restoring focus. Use `SessionPresenter.show`, **not** `activate()`: the latter requests connection. Cold `enterWorkspace` shows no conversation. Apply normal read rules only for a visible session. Leave the session filter, scroll intent and draft intact.
4. Hidden documents continue processing agent events. `updateTab` maintains working and attention counts by membership deltas. Update the visible Project sidebar on zero crossings, not every output chunk. Reuse [hidden-session painting](../../performance-optimizations/references/hidden-session-painting.md), [sidebar invalidation](../../performance-optimizations/references/change-driven-sidebar.md) and [draft hot path](../../performance-optimizations/references/composer-typing-hot-path.md). No transcript scan for project badges.

`project-sidebar.ts` uses the existing resize controller and command palette, owns stable rows and contextual actions, and shares presentation rules with `workspace.css`. The main shell owns width, collapse, filter and MRU across documents; project-local Session sidebar controls stay independent. Bulk removal and reordering use All only. Native keybinding conflicts and narrow custom layouts need platform verification.

## Working-set state and startup

| Storage | Contents |
| --- | --- |
| Global JSONC `projects.startup` | `restore` (default) or `fresh`, validated in both layers. No project override. |
| App state `nimrod.working-set.v1` | `{ directories: string[], selected: string \| null }` in manual order. No tokens, generations, activity or history. |
| App state `nimrod.project-sidebar.v1`, `window:main` | Project sidebar width/collapse/filter and ordinary geometry independent of selection. Preserve legacy welcome geometry fallback. Keep `nimrod.sidebar.width:<cwd>` and `nimrod.sidebar.view:<cwd>` project-local. |

`working_set.rs` serializes membership, selection and order and uses `Preferences::update_state` with atomic merge and unchanged suppression. UI bookkeeping uses `saveStateIfChanged`. Do not write working-set state on activity or typing. Missing key means no inferred membership. Never import recents or `nimrod.poc.launch` as open membership. Keep existing tabs, recency, drafts and overrides. Restore canonical paths once, deduplicate and prefer an explicit launch over remembered selection over the first available directory. Preserve missing directories for retry or removal. Hydrate only on first selection; discovery helpers are distinct from agent connections. No automatic resume.

## Close protocol

Native main Close and Quit enter the shell's consolidated review before child retirement. Frame-level Tauri close listeners must not destroy the shared window. Snapshot targets including filtered projects, count working sessions, recheck before proceeding, inhibit input, and drain JS draft staging and pending preferences. `Change::Close` removes an owner after successful teardown and selects the next surviving neighbor, then previous. `Finish` preserves membership across native destruction or app shutdown. Explicit last-project close instead persists an empty list. Reject duplicate drains and stale incarnations. Release only owner-scoped processes, pop-outs, drop grants, CLI readiness and activations; preserve saved history. Standalone and auxiliary cleanup remain separate.

## Regression gates

Use `working_set.rs` tests, per-host ownership/deletion fixtures and `test/browser/multi-project.spec.ts`. Exercise cold/forwarded launch ordering, first-opener collisions, stale IPC, concurrent streams, retained composition, paired activity badges, different extension layouts, preference isolation, notifications, cancellation and close/reopen. Check slow/missing mounts, renderer loss and partial teardown on native platforms. Hidden documents still cost heap and share the UI thread. Compare one vs five live projects and dormant projects before introducing eviction; never suspend live sessions to save memory. Keep native acceptance distinct from WebKit and mock transport results.
