# Multi-project main window

[Product boundary](architecture.md#product-boundary) for ordinary Nimrod launches. The motivating workflow is four or five projects **all running agents concurrently**, opened primarily from terminals. Make it easy to see which projects need a response without losing the simple one-project experience.

**Standalone mode is excluded.** A Linux Wayland [desktop launcher](../../../../docs/projects.md#project-desktop-launchers-linux-wayland) using `nimrod --desktop-app-id ID DIRECTORY` gives one project a dedicated native window **and its own application identity in the desktop switcher (Alt+Tab) and dock**. A second window grouped under ordinary Nimrod is not equivalent. Preserve its launch, ownership, UI, persistence and shutdown behavior. Standalone launches neither join nor modify the main window's working set. Never add another directory to a standalone window or include standalone agents in main-window counts or stop operations.

**First opener wins across modes.** For an already-open canonical directory, `nimrod .` focuses its standalone app if that owns it. Conversely, `--desktop-app-id` selects the project and focuses the main window if it owns it, without changing its desktop identity. Neither path duplicates the project or transfers agents. To change modes, explicitly close the project and reopen it in the desired mode.

## One window, one ordered working set

One main window presents one selected project at a time. A project is still a canonical directory, not necessarily a repository. Nested directories and worktrees remain distinct projects with their own exact cwd. Opening the same canonical path again selects its existing entry, without moving it or creating another runtime.

- One open project: keep today's single-project UI, with no Project sidebar or reserved gutter.
- Opening a second project reveals the Project sidebar. Returning to one removes it. This is a consequence of membership, not a selectable mode. Users can collapse the sidebar without closing projects.
- No default-window selection, new/reuse-window preference, project tabs, detachment, merging or transfer of live agents between windows. Auxiliary windows such as Global Settings and pop-outs are not project containers.

### Launch and restoration

Keep the existing directory CLI syntax and [launch forwarding](single-instance.md). No new placement flags. Open project and Open recent project use the same add-or-select behavior as a directory launch. Recent projects are history, not the working set.

| Event | Result |
| --- | --- |
| Cold start, **Restore open projects** (Global Settings → On startup, default) | Restore membership, manual order and previous selection. An explicit launch directory wins selection; append it if missing. |
| Cold start, **Start fresh** | Skip working-set restoration. Open only the requested directory when supplied. Do not erase project-local state. |
| Running, `nimrod .` or `nimrod /path/to/project` | Resolve the caller's directory, append if absent, select and bring the main window forward. Never reapply startup policy. |
| Quit or close the main window | Preserve the working set and selection for restoration. Ending the running processes is not an explicit removal of each project. |
| Close project | Remove that project from the working set. Closing the last project closes the main window with an empty working set. |

Persist canonical identities, order and selection separately from recent-directory history. Restore each project's remembered open-session layout under the [session durability policy](session-durability.md). **Restoring or switching projects never starts or resumes an agent.** Restored saved sessions stay disconnected until explicit session activation. Do not rebuild live badges from saved history. Preserve the separate targeted [CLI actions](cli-actions.md) channel and its no-focus semantics.

## Project sidebar

```text
Project bar — selected project, full window width
──────────────────┬──────────────────┬────────────────────────
+ Open project    │ + New session    │ Transcript
All Unread Working│ All Unread Working│
──────────────────┤──────────────────┤
◌  nimrod         │ Notifications    │
   ~/dev/nimrod   │                  │
◉  my-api         │ Extension API    │
   ~/dev/my-api   │                  ├────────────────────────
●  website        │                  │ Status area / Composer
   ~/dev/website  │                  │
```

Mirror the [Session sidebar](../../../../docs/session-sidebar.md) controls, selection, hover, row density, fixed header and scrolling list. Reuse presentation where practical. **+ Open project** invokes the directory chooser. Both sidebars resize and collapse independently. Remember each user-chosen width across launches, including when the Project sidebar disappears; the exact initial width is not a product constraint.

- Use the shared two-line sidebar row: directory basename above the muted full directory path (including the basename). Abbreviate the canonical home directory as `~` for display only. Truncate long paths from the start; the tooltip retains the full absolute path. Identical basenames use the path line for disambiguation.
- Drag to reorder and persist the resulting manual order. Append new projects. Selecting, working, receiving attention or filtering never reorders projects. Filtered views preserve relative order.
- Project row context menu: Open project…, Project settings…, Close project, Close other projects, Close projects below. Target the clicked row, not an unrelated selection. Project settings and Project bar actions must have an unambiguous project target.

### Activity and filters

Derive two independent booleans from **all** open sessions in each project using the existing [sidebar attention rules](sidebar-attention.md), regardless of either sidebar's selected view or visibility.

| Badge | Predicate | Project view |
| --- | --- | --- |
| Animated working spinner | At least one session is working | Working |
| Solid attention dot | At least one session is Unread: unread response, pending input/permission/review or failure per session rules | Unread |

Use existing session colors and motion. Reserve one leading indicator slot, vertically centered on the name and path together. When both apply, the spinner circles a smaller stationary attention dot in the same slot. Use the same combined icon in Switch project. No numeric row badges. Neither predicate means no badge. All includes every open project. Tab counts count **projects**, not sessions. A project may count in both filtered views.

Keep a selected row visible when its last matching session settles until selection changes, excluding it from the count. Activity must not steal selection or scroll position. Selecting a project does not mark its sessions read en masse, answer pending requests or clear failures.

The Project sidebar filter is independent of each project's remembered Session sidebar view. Selecting an Unread project does not force its sessions to Unread. Extension collections remain project-local. Defer synchronized filtering and a combined cross-project session/activity list.

## Navigation

Switch immediately to the project's retained selected session, sidebar view and scroll position, transcript position and auto-follow, disclosures, Composer draft and focus context. Background work continues uninterrupted. No replay, reconnect, synthetic selection of a disconnected session or focus theft from background requests. A notification activation must reveal the correct project **and** session.

Register new actions through the [keybinding registry and command palette](keybindings.md). Default shortcuts below still need native conflict review; preserve existing session shortcuts, including Cmd/Ctrl+Shift+[ and ] and Cmd/Ctrl+T.

| Action | macOS | Linux |
| --- | --- | --- |
| Previous / next project | Cmd+Option+[ / ] | Ctrl+Alt+[ / ] |
| Switch project… | Cmd+Shift+T | Ctrl+Shift+T |
| Toggle Project sidebar | Cmd+Shift+B | Ctrl+Shift+B |
| Close project | Cmd+Shift+W | Ctrl+Shift+W |

Cycle through **all** open projects in manual order, wrapping regardless of filter. Switch project… mirrors the Switch session picker: search open projects by name or path, show name, full path and badges, sort by most recent use and initially highlight the previous project when available. Enter selects, Escape cancels. Browsing does not activate projects. Picker recency never mutates sidebar order. Switch session and Resume session stay scoped to the selected project.

## Close and ownership boundaries

Close session remains session-local. Close project stops only its owned agents and removes the project without deleting saved history or drafts. Bulk close and window close must account for work in hidden projects. Use one window-owned confirmation for affected sessions, including pending permissions, queued work and integration-specific close policies. The Working indicator is not a shutdown predicate. Failed close leaves a recoverable reservation, not an active project. Cancel leaves work and membership intact. Quit preserves the working set and existing quit safeguards.

Project identity must survive selection changes across native ownership, async completions, drafts, settings, themes, extensions and event routing. Window identity alone no longer identifies a project. Preserve token-scoped ownership, project-specific harness semantics and [optimistic interaction](architecture.md#optimistic-interaction-policy). Audit Pi, Copilot, Antigravity, Claude Code and Codex; do not invent a common harness protocol.

## Implementation references

See the [implementation architecture](multi-project-architecture.md) for native ownership, document lifetimes, launch and close routing, storage keys and regression gates. [Verification](verification.md) owns automated and native evidence.
