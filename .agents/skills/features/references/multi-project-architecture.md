# Multi-project implementation architecture

The [product contract](multi-project.md) owns behavior and terminology. This is the proposed implementation sequence against `aadcb82a`; names for new types and keys below are proposals. Existing [architecture](architecture.md) and individual feature references describe the running application. Do not enable a second ordinary project until the isolation gates below hold.

## Recommendation

Use **one native main window, one webview, one window shell, and a retained runtime per initialized directory**. Keep just one project's workspace attached to the document. A switch changes presentation, not ownership. An inactive project is neither disconnected nor a snapshot. A restored project that has never been selected needs only a directory entry, not a runtime.

The dangerous shortcut is calling `enterWorkspace(B)` again. In `src/main.ts` it changes `workspace`, replaces draft owners and appends restored rows to the same navigation. `sessionHost.current()` then fails for A; other callbacks consult mutable settings and paths. Creating another registry in the same window isn't safe either: **every shipped harness has a window-wide startup cleanup path**. B can stop A before B opens a session.

Do not keep an always-changing `window → selected cwd` map for IPC. It misroutes background writes even if selection is perfectly serialized. Do not load `index.html` once per project in hidden webviews: it replicates global surfaces and listeners, needs new composition/focus/platform work and makes activity a cross-webview protocol. A shared document does require deliberate extension and DOM isolation; prove that with two real retained surfaces before building the sidebar.

## Launch boundary and standalone gate

`bin/nimrod` defaults to the caller's cwd. `src-tauri/src/main.rs` handles the initial `cli::Request` before `CliRequests.ready`; `cli.rs` later drains forwarded launches. `workspace_windows.rs` currently creates welcome `main` or `workspace-N`, adopts a welcome window for some UI opens, and focuses an existing canonical directory. Keep [instance election and ordered forwarding](single-instance.md); change the ordinary destination, not the launcher handshake. Unify cold setup, forwarded directory requests, native menu, `src/app/project-picker.ts` and Open recent behind one add/select operation. A bare app launch is not the same as `nimrod` from a terminal.

**Standalone dispatch:** classify Linux Wayland `--desktop-app-id` launches before ordinary add/select and restoration. Preserve the dedicated GTK toplevel and `linux_project_identity.rs` installation on that window. This is desktop identity, not a separate Nimrod process. Preserve standalone Ctrl+Q scope and existing X11/macOS limitations ([launcher semantics](../../../../docs/projects.md#project-desktop-launchers-linux-wayland)). Verify distinct Alt+Tab and dock grouping with a matching GNOME Wayland launcher; counting native windows is insufficient. Never set a project's desktop ID on the shared window. Keep standalone dispatch outside the ordinary reducer, including when the first launch is standalone; ordinary startup happens on the first ordinary window. Preserve auxiliary window roles and keep ordinary close separate from app exit.

Enforce [first opener wins](multi-project.md) with one atomic lookup/reservation by canonical directory across both modes, before window creation or desktop-ID installation. Concurrent opens join the pending reservation; release it on failed creation. Explicit cross-mode requests focus the existing owner and select the target if shared. Passive restoration skips standalone-owned paths without stealing focus. Restored ordinary entries own their paths even before runtime hydration. Cover both launch orders, path aliases, restoration collisions, explicit close/reopen in the other mode and the last-window/Settings-still-open case.

## Ownership and native routing

Use distinct identities rather than overloading a path or label:

| Identity | Purpose |
| --- | --- |
| Physical window label + native shell lifetime | Tauri event destination, native focus, geometry, menus, appearance, destruction. A reused `main` label is not a lifetime. |
| Canonical directory | Durable project identity, deduplication, exact cwd, project settings and existing data keys. Never basename or row index. |
| `ProjectOwner` | Native-issued opaque ID for one open incarnation, bound to shell lifetime, caller label and canonical directory. Never persisted. Reopening the same path allocates a new ID. |
| Session token / SDK generation / operation ID | Existing narrower ownership and replay guards inside that owner; do not replace them with project IDs. |

Evolve `WorkspaceWindows.directories` into a native directory registry with a reverse canonical-path index, owner records and an ordered ordinary working set. Keep an explicit single-project binding for standalone callers. Resolve `(actual invoking window, ownerId)` to a checked handle; derive paths natively and validate any supplied cwd as today. Only opening a directory establishes membership. Reject missing, stale, foreign, closing or auxiliary callers, except narrow draining/cleanup operations. Never accept a caller-provided window label as authority. Use an owner-bound invoke adapter in each project's host/transport, not a global interceptor reading selection. Route native events to the real label with the owner in the payload; keep ordered per-session channels and synchronous response/snapshot application intact.

Make lifecycle transitions serial per owner. Admit starts under the same retirement barrier used by close, including starts that await file inspection or a catalog. Recheck before publishing a handle; late resources must be stopped by their original owner. Keep locks off disk I/O, UI waits and cross-host shutdown. Retire a webview generation on reload before granting fresh handles; compensate for today's no-token cleanup rather than removing orphan cleanup. No-token UI commands must never mean “all projects in this physical window.” Reserve all-owner shutdown for explicit native shell/app teardown.

### Harness migration map

Paths below are relative to `src/` and `src-tauri/src/`. Preserve bespoke adapters and [consumer ports](consumer-interfaces.md). Move ownership checks and cleanup predicates, **not** shared writer reservations, into project scope.

| Integration | Current coupling and required change |
| --- | --- |
| Pi | `pi/integration.ts` initializes with `stop_pi` and a deletion snapshot. `main.rs` checks `directories[label]`; `workspaces.rs` explicitly rejects different cwds for one window. Key that invariant, token access and stop by owner; preserve global file exclusion, quarantine and freeze. |
| Antigravity | `acp/window-owner.ts` memoizes `stop_acp` per host. Bind that barrier, `acp.rs` processes, `antigravity/cli.rs` cwd and `antigravity/deletion.rs` tickets to the owner. Keep UUID/writer checks across owners. |
| Copilot | `copilot/integration.ts` calls `stop_copilot` to obtain a generation. `copilot.rs` `SdkBridgeHost` closing/generation/retired sets and token checks must distinguish owners, including history bridges. |
| Claude Code | `claude/integration.ts` calls `stop_claude`; `claude.rs` has a distinct instance of the shared bridge host. Migrate its reset, launch, catalog, writes and observed stop too. |
| Codex | `codex/integration.ts` calls `stop_codex`. Scope `codex.rs` client generations, retired tokens, catalogs and `codex_deletion.rs` review/operation ownership. Preserve cross-owner writer checks and uncertain reservations. Detach owned clients only, never stop the shared daemon. |

`session_deletion.rs` is not just another directory lookup. `affected_windows`, round participants, reports, cancellation and owner validation are keyed by label. Two projects in one window can overwrite each other's acknowledgements. Address each affected **owner** independently, including hidden runtimes; route by label, acknowledge by round + owner, retain fail-closed timeouts and native token/file validation. Dormant entries with no runtime/writer need closed-project persisted cleanup, not a wait for a nonexistent listener. Fence activation during the round and invalidate stale saved layouts before first hydration. Coordinate close with in-progress deletion rather than dropping a lock or fabricating success.

### Other consumers to migrate

| Boundary | Routing rule |
| --- | --- |
| `workspace_windows.rs`, `main.rs`, `drafts.rs`, `project_preferences.rs` | Session discovery/inspection, link resolution, drafts and overrides use the captured owner. Keep native path validation, CAS, draft revisions and per-directory file caches. |
| `project_extensions.rs`, `card_plugins.rs`, `ui_templates.rs`, `customization_authoring.rs` | Resolve package/trust/template roots from the owner. Key process cancellation by owner + activation and retire on project close, not only window destruction. |
| `cli_actions.rs` | Replace label-only readiness, pending requests and completion with owner + request ID. A background reload targets only that runtime, without selection. For dormant entries return the existing not-ready/not-dispatched result, not a false success. Preserve no retry after ambiguous delivery. |
| `notifications.rs`, `app/session-notifications.ts` | Include owner in click routing alongside runtime session ID and token. Suppress only for the actually presented session under existing focus rules. Validate before and after async focus; one window-wide navigation revision lets newer user intent win. |
| `popouts.rs`, `app/reference-windows.ts` | Key note bindings, registrations and retirement by owner. Send no visible session for an inactive project without unregistering its sessions. Preserve passive restore/no focus and project-specific preference lookup for reference windows. |
| `native_menu.rs`, `settings_window.rs`, `session_menu.rs`, `link_menu.rs`, `image_drop.rs`, `tool_image_preview.rs` | Keep physical dispatch/focus native. Capture owner, target session and operation at invocation/drop; validate before completion, never deliver to the newly selected Composer. Scope pending Settings requests and one-shot resources. |
| `window_state.rs`, `window_presentation.rs` | One main geometry record, no move/resize on selection. Keep standalone, Settings and reference geometry separate. Route title and appearance through existing prepared-window pipeline. |

## Frontend composition and switching

Extract `src/main.ts` incrementally, starting with one project. `ProjectWindow` in `src/app/project-session.ts` is already a narrow getter boundary. `Tab.project` means a **harness registration's project**, not the directory runtime; do not repurpose it.

- **Window shell:** one instance of global native listeners, navigation revision, command palette, key dispatcher, dialogs, notices, Settings surface, Project sidebar, active appearance and working-set projection. Bind commands to a captured runtime when invoked. Revalidate after awaits. Keep global subscriptions and the app-managed state writer shared.
- **Directory runtime:** immutable owner/cwd, disposal generation, scoped preference and runtime-path reads, `projectState`/`sessionBookkeeping`, `NativeDrafts`, attachments, harness registry, history/deletion, extensions and cards, `SessionNavigation`, tabs, sidebar view, `SessionConnection`, presentation and retained workspace nodes. Own a deterministic disposer instead of relying on `window.unload`.
- **Separate predicates:** alive permits background events, data writes and notices; foreground permits shell mutations; presented means foreground **and** the actual session shown after filtering. Use presented for unread suppression, dialogs, focus, scroll work and notification quieting. A background runtime must not consult the foreground project's Settings form for launch configuration.

Switch transaction:

1. Accept intent synchronously, update selection/feedback and invalidate prior navigation continuations. For a cold target show a named pending surface immediately. Share one initialization promise per owner. A late completion may populate its own runtime but never steal selection or title.
2. Save the outgoing presentation target separately from logical selection, sidebar anchor and focus. Suspend via `SessionPresenter` while geometry is live; park the transcript, suspend interactions/notices and invalidate deferred connection requests. Do not cancel a running agent or answer a pending decision. Keep existing nondismissible operation/IME guards; defer conflicting presentation instead of reparenting a composing input or retargeting a modal.
3. Detach the old retained workspace, bind the incoming surface and appearance, restore sidebar geometry, then reveal/catch up the retained view and focus if still current. Use `SessionPresenter.show` semantics, **not** `activate()`: the latter clears unread, persists selection and calls `selectedConnection.request()`. Only actual reading applies normal read rules. No connection on reveal, barrier release after leaving, or startup. `enterWorkspace` currently restores rows with `presentation.show(undefined)`; keep cold restoration distinct from warm switching.
4. Reconcile shell controls and visible pop-outs once. Keep deferred work guarded by owner lifetime and, only for presentation, navigation revision. A late Send failure still belongs in its original session. Never replay Send or apply its local effects twice.

### Layout, extensions and themes

`index.html`, `workspace-shell.tsx` and `ui-templates.ts` use document IDs and capture actual nodes. Extract a workspace template and pass root-relative handles; retain one instance per initialized project, with only the foreground instance attached. Keep window dialogs/Settings outside it. Audit document listeners, portals, `isConnected` checks and global IDs; register once or deactivate on hide. Preserve [Solid ownership](solid-frontend.md) and existing session roots, not serialized HTML. Detached does not mean disposed.

The [layout contract](ui-templates.md) requires exactly four slots and direct children inside the resize group. Do not insert a fifth required slot or let project CSS hide global navigation. Prototype a host-owned left lane alongside the existing group, below the full-width Project bar, reserving space on the group without changing its required children. Measure against custom wrappers, right-side Session sidebar, notice strip, zoom and narrow windows; if geometry cannot be preserved, resolve the layout API before rollout. Keep the Project sidebar outside project extension styling and retain the existing single-project layout when absent.

`main.ts` currently writes one document stylesheet, `themes/extension-themes.ts` has one module-level map, and `native-preferences.ts` compares revisions for one project. Keep per-owner catalogs, effective preferences and prepared CSS. Publish only the foreground layer, scoped styles and theme snapshot together; guard late reloads and native appearance commits. Never compare A's project revision with B's. Global settings invalidations fan out to initialized scopes, not a remount. Background work must not clear another project's theme, action list or approval UI.

Share only immutable compilation products (`extension-runtime.ts` factory cache), not instantiated modules, approval state, collections, polling, settings buffers or Solid owners. Keep [global installations project-local at activation](unified-extensions.md). Audit styles added outside the workspace sheet, including card/collection styles with identical IDs. Trusted JS is not sandboxed; a shared realm is not a security boundary. Test conflicting extensions and disclose the changed trust surface before shipping; if independent JS realms are required, revisit the single-webview decision before exposing concurrent extensions.

## Working-set state and startup

Give the native registry one ordered mutation stream for membership, order and selection. Subscribe before fetching a revisioned snapshot; discard older snapshots, resync on gaps, and reconcile pending optimistic UI intents by operation ID. A forwarded open before frontend readiness must be recoverable from the snapshot. Never infer membership from the selected project, recent history, or a series of lossy events.

| Proposed storage | Contents |
| --- | --- |
| Global JSONC `projects.startup` | `restore` (default) or `fresh`; validate in both layers, no project override. |
| App state `nimrod.working-set.v1` | `{ directories: string[], selected: string \| null }` in manual order, canonical absolute paths only. No tokens, generations, badges, agent state or history. |
| App state `nimrod.project-sidebar.v1`, `window:main` | Project sidebar width/collapse/view; ordinary geometry independent of selection. Keep existing `nimrod.sidebar.width:<cwd>` and `nimrod.sidebar.view:<cwd>` for sessions. |

Use one serialized native writer for the working-set record through `Preferences::update_state` (merge, malformed-file guard, unchanged suppression, atomic replace); serialize revisions so an older completion cannot overwrite a newer state. Report persistence failures visibly and retain dirty state for retry. Keep UI bookkeeping on `saveStateIfChanged` and the existing queue. Do not duplicate writers. No writes on activity, typing or hover. MRU for the switcher can be runtime-only.

- First upgrade: no working-set key means no inferred membership. Honor an explicit launch, otherwise show welcome. Never import all `nimrod.workspaces.v1` recents or `nimrod.poc.launch`. Leave `nimrod.tabs.v1:<cwd>`, recency, settings, drafts and legacy geometry intact. Seed main geometry once from the initial directory's valid geometry or welcome fallback.
- Restore: validate records off the UI thread, deduplicate canonical paths retaining first position, use explicit directory over remembered selection over first valid entry. Prefer the explicit target without waiting on slow unrelated mounts. Merge pending opens by identity before publishing final order. Do not write an intermediate empty list over a saved set. Fresh skips restoration; no directory means welcome. Do not execute project code just to populate a row.
- Proposed recovery: keep unavailable paths recoverable with Retry/Remove, no automatic cwd substitution or repeated launch loop. Skip them for initial selection; show welcome if none usable. Do not silently drop a temporarily unmounted volume. Reject malformed/unknown versions without overwriting them.
- Hydrate only on first selection: scoped settings before availability checks, drafts before saved rows, existing adapter-specific history association without conversation resume. Distinguish discovery helpers from agent connection. Dormant projects have no live activity. Keep warm runtimes until explicit close.

## Close protocol

Today `main.rs` `CloseRequested` immediately cancels owners, retires hosts and destroys the window even after logging stop errors; `request_exit` starts global teardown separately. `NativeDrafts.flush()` waits for JS staging and retries failed records; native flush alone cannot reach JS work. Introduce a coordinated preflight **before** destructive steps or setting irrevocable exit state.

1. Capture exact targets and working counts, including filtered projects. Prevent native close while reviewing. Coalesce duplicate close/quit signals. Confirm once, revalidate changed scope/work and allow cancellation without retirement. Proposed: reorder and bulk-close only in All, use manual order, select next surviving neighbor then previous. Never silently expand a filtered operation.
2. Mark approved owners draining; block starts, settle deletion fences, quiesce input and await scoped JS draft staging and pending bookkeeping. Retain existing per-session teardown semantics and live result delivery until stopped. Flush final drafts and note state, retire process activations, client generations and registrations. Coordinate a bounded native fallback for renderer loss; never claim unreceived draft edits were saved.
3. Remove membership only for successful explicit closes. Retain failed owners and reservations with visible retry; don't resurrect already stopped agents. Reject same-path reopen while draining. On window close/quit persist membership **before** releasing runtime owners, not by looping over Close project. Explicit last-project close persists empty first; avoid a second confirmation on native destruction. Keep standalone and auxiliary teardown rules separate.

## Performance and implementation gates

Extend `updateTab`'s cached membership in `main.ts`: maintain per-owner working and attention counts by deltas on add/change/remove, publish a row only on a zero crossing or actual metadata/selection change. Filters count qualifying projects, not session totals. No transcript scan or all-project reconciliation per chunk. Reuse [hidden-session painting](../../performance-optimizations/references/hidden-session-painting.md), [sidebar invalidation](../../performance-optimizations/references/change-driven-sidebar.md) and [draft hot path](../../performance-optimizations/references/composer-typing-hot-path.md). Detaching nodes reduces layout work, **not retained heap or JS contention**. Measure before considering eviction; never evict live sessions.

Each phase can land with ordinary routing unchanged until the final cutover:

1. **Owner seam:** enforce first-opener routing; add typed registry/IPC bindings behind today's single-owner windows. Migrate all five hosts, deletion and side channels. Rust fixtures: A starts, B initializes/resets/closes, A still streams and writes; reject swapped tokens, stale reopen, launch-close races, same-file conflicts and missing deletion acknowledgements.
2. **Runtime extraction:** preserve one-project behavior while splitting `main.ts`. Prove two retained runtimes in `test/shell.test.ts` fixtures, including different defaults, overlapping names, hidden requests, deferrals, late failures and no connection on switching. Extend `test/session-presenter.test.ts` and `test/session-connection.test.ts`.
3. **Presentation proof:** exercise conflicting layouts, themes, extension IDs, subprocess teardown, focus/scroll/IME, notifications, pop-outs and hidden reload. Extend extension fixtures and `test/browser/ui-templates.spec.ts`. Resolve trust and geometry issues before exposing a second project.
4. **Working set and lifecycle:** fixture cold/warm launches, revision races, corrupt/missing paths, close cancellation, draft failure, partial stop and restart with zero session launches. Cover `test/cli-launcher.test.ts`, preference and native routing fixtures. Resolve recovery/bulk-action UX and shortcut conflicts.
5. **Sidebar and cutover:** add navigation, bindable actions and drag order. Compare one project against five simultaneously streaming fixture projects and ten dormant entries. Record startup work, connected/parked DOM, long tasks, activation-to-paint, draft input, row mutations, writes and retained resources after repeated close/reopen. Require no background transcript paints or growing listeners/owners. Exercise macOS and Linux routing/close separately; offline tests are not native acceptance. Update shipped contracts, guides and changelog at cutover.

Follow repository validation authorization; these are future gates, not executed results. [Verification](verification.md) owns evidence.
