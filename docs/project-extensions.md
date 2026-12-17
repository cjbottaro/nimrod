# Project extensions

A project can have up to eight independently approved extensions. They can add project and session actions, grouped sidebar collections, session-row indicators and project-specific settings. For rendering transcript content use [card plugins](card-plugins.md) instead.

## Install and manage

1. Put each extension in its own folder in the **exact project directory**:
   `.nimrod/extensions/<id>/extension.json` and `.nimrod/extensions/<id>/extension.js`. The folder must match the manifest ID. Nimrod does not search parent directories.
2. Review both files. Extensions run as **trusted JavaScript in the project window**, not in a sandbox. Only these two files are fingerprinted. A configured executable runs under your account.
3. Open the project or run **Reload customizations**. In **Project settings → Extensions**, enable the extensions you want, review the confirmation and configure their fields. The palette's **Enable project extension…** and **Disable project extension** open the list when there are multiple candidates.
4. After changing either file reload again and approve the new version. An activation error is distinct from an unapproved extension. Reload after correcting the problem. Reload waits for activation but not background refreshes; see [CLI results](cli-actions.md).

Use **Edit project extension keybindings…** for active actions. Assignments are shared across projects by extension and action ID, persist while disabled, and can be reset individually. Global Settings' Reset all still clears all shortcuts. Extension actions aren't exposed by the CLI.

For an example, open [the session label project](../examples/project-extensions/session-label/.nimrod/extensions/session-label-example/extension.json) by choosing its `session-label` directory. Enable **Session label example** and use **Set session label…** in the session-row context menu. Submit an empty value to clear it.

## Sidebar collections

An enabled extension can add a view beside **All**, **Unread** and **Working**. Its count is the number of items the extension marks for attention. Browsing the view does not create sessions or switch the conversation. The **All** subtab shows every item; group subtabs filter the list without changing conversations. Scroll the subtab strip, use Left/Right, or use the dropdown to jump to a group. Counts refer to items, not sessions.

- Linked items come first, ordered by their highest-ranked session (pinned open sessions first, then most recently used). Remaining items are newest first when creation dates are supplied.
- Each linked session occupies one line under its item, with an activity indicator, name, harness and relative age. A short label may stand in for the generated name here; hover for the full title. Click the item to collapse or expand its sessions. Click a child to switch to that conversation or resume that exact saved session.
- Click an unlinked item or **+** on any item to open the Harness picker. Your default is highlighted but nothing starts until you choose. Use **+** again to create another linked session. No message is sent. Harnesses that support named creation use the extension’s suggested name; others use their normal saved-session flow.

If the extension supplies a refresh action, its button stays above the list as you scroll. It invokes the same action as the command palette or shortcut. **Refreshing…** means the action or collection load is in progress. You can retry after an error without leaving the view.

An item disappearing from the collection never closes or deletes its conversation. If a linked session cannot be reopened, Nimrod reports the problem rather than starting over. Closing a session before the harness has saved it cannot preserve the association.

## Authoring

The [public TypeScript definitions](../src/extension-api.ts) and [sample module](../examples/project-extensions/session-label/.nimrod/extensions/session-label-example/extension.js) describe the contract. Bundle TypeScript externally into one self-contained ES module. The manifest is UTF-8 JSON (8 KiB maximum); the JavaScript entry is limited to 32 KiB. Manifest IDs, action IDs, setting IDs, process names and executable names use 1–40 lowercase ASCII letters, digits or hyphens. Item IDs follow separate rules. The manifest name is limited to 100 UTF-8 bytes. Unknown top-level fields are rejected.

```json
{
  "version": 1,
  "id": "labels",
  "name": "Labels",
  "observe": "linked",
  "actions": [
    { "id": "set", "label": "Set label…", "detail": "Label this session", "rowMenu": true, "input": "Label" },
    { "id": "refresh", "label": "Refresh labels", "detail": "Refresh all labels", "scope": "project" }
  ]
}
```

```js
export function activate({ project, signal }) {
  return {
    actions: {
      set({ input }) { return { metadata: input.trim().slice(0, 200) || null }; },
      refresh() { return { refresh: true }; }
    },
    refresh(sessions) {
      return sessions.map(({ id, metadata }) => ({
        id, indicators: [{ icon: 'status', tone: 'muted', label: metadata }]
      }));
    }
  };
}
```

### Collection refresh example

To add a collection to the labels example above, include this field in the manifest:

```json
{ "sidebar": { "label": "Labels", "refreshAction": "refresh" } }
```

Add this method to the instance returned by `activate()`:

```js
list(api) {
  return ['Planning', 'Implementation'].map(id => ({
    id, title: id, detail: 'Open linked session', group: 'Labels', sessionName: id, sessionLabel: 'Notes'
  }));
}
```

`refreshAction` is optional. Use an action's **local ID**, not its display label or shortcut ID. It must be declared in the same manifest with `scope: "project"` and no `input`. Its label becomes the button text. Return `{ refresh: true }` from the action to schedule both `list(api)` and any observed session refreshes. Those calls can overlap. The UI does not call either handler directly.

### API notes

- **Activation:** return an instance or a promise of one. Use the activation signal for subscriptions and an optional synchronous `dispose()` for cleanup. The host aborts before disposal on disable, reload or window close. Async activation has a 15-second deadline; other async calls have 90 seconds. Synchronous JavaScript still runs on the UI thread. Throw to report a failure.
- **Actions:** up to eight, each with a matching `actions[id]({ session, input }, api)` function. Declare `id`, `label`, `detail` and optional `scope` (`session` by default, or `project`). Labels and dialog titles are limited to 100 UTF-8 bytes, details to 240. Project actions receive no session and cannot set metadata. Session actions can set `requiresMetadata` or `rowMenu` to true. A string `input` requests a host dialog; cancellation skips the handler. Return nothing, request refresh, or set a session's `metadata` to a string, JSON object (8,192 serialized characters maximum), or null to remove. Metadata changes trigger refresh. A session action returning `{ refresh: true }` targets that session; a project action returning it targets all observed sessions and the collection. Metadata is local to the project, extension and saved session. Temporary sessions keep it in memory only.
- **Observation:** the default is `"all"`; `"linked"` observes only sessions with this extension's metadata. Session snapshots contain an opaque runtime ID, title, harness ID and optional metadata. Do not persist runtime IDs. Refresh runs after startup restoration, activation, settings changes and on newly observed sessions. Set `refreshSeconds` (15–3600) or `refreshOnSettlement: true` for additional triggers. Batches have at most 24 sessions. Return a row for each requested ID; use an empty indicators array for no decoration or add an error to explain unavailable/stale status.
- **Sidebar collections:** declare `"sidebar": {"label":"Inbox"}` (label up to 40 UTF-8 bytes), optionally add [a refresh action](#collection-refresh-example), and implement `list(api)` returning up to 2,000 [SidebarItem](../src/extension-api.ts) entries. Supply a stable unique string `id` (up to 512 characters), `group`, `title`, `sessionName` (each nonblank, up to 256 characters), `detail` (up to 512 characters), optional `attention`, `indicators` and `createdAt` (Unix milliseconds). An optional `sessionLabel` (nonblank, up to 256 characters) replaces the visible child title only if it exactly matches `sessionName`. Custom titles, the main session list and saved history are unchanged. Groups become subtabs in first-seen order. Ties and undated items retain list order. Every new linked session uses the same item ID as this extension’s string session metadata. Return that same string from manual linking actions to reuse the association. The host never infers links by matching titles. Collection discovery runs even with no sessions, on activation, timer ticks, project-action refresh, settings changes and observed settlement when enabled. Failed refreshes retain the previous list with a diagnostic. The observation filter applies to row updates, events and settlement triggers, not the initial or scheduled project scan.
- **Indicators:** up to three per extension per row, with `icon` (`check`, `x`, `sync`, `status`), `tone` (`muted`, `green`, `red`, `purple`, `amber`) and a `label` of up to 240 characters. Optional `path` is SVG path data in a 16×16 viewBox (2,048 characters maximum), never markup. An optional absolute HTTP(S) `href` (up to 4,096 characters) opens externally without selecting the row. Built-in icons and supplied paths share a centered 16×16 coordinate system. The sidebar displays three indicators and an overflow count. Hover for labels; a pointer and tinted background distinguish clickable icons.
- **Events:** subscribe with `events: ["opened", "closed", "settled"]` or a subset and implement `onEvent(event, session, api)`. These are notifications, not commands. Opening and closing refer to sidebar membership while active, not process connectivity. Use initial refresh for existing rows. Settlement is a reported terminal turn outcome, not evidence of tool execution or success. Cancellation, disconnect, waiting for input and standalone compaction are not settlement.
- **Settings:** declare up to 12 fields with `id`, `label`, `description`, optional string `default` and optional `choices` (an array of up to 32 strings). Without choices, fields accept text. A choice default must be one of the options; omitting it selects the first. Values are local to the project and extension; they do not modify the checkout. `list(api)`, `refresh(sessions, api)`, action handlers and `onEvent(event, session, api)` receive a read-only settings snapshot, `signal` and `exec` via `api`. Changing settings invalidates earlier calls. Await `exec` inside the handler, and check `code` for nonzero exit or null.
- **Processes:** declare up to four named executables, e.g. `"processes": {"tool": {"executable": "example", "pathSetting": "tool-path"}}`. Declare the corresponding text setting. A blank path uses executable discovery; an override must be absolute. Call `await api.exec("tool", ["status"])` for `{ stdout, code }`. The host passes arguments directly in the project directory, without shell interpolation. Limits: 64 arguments, 128 KiB total argument bytes, two simultaneous processes across windows, 30 seconds including queue time, 8 MiB stdout. Stdin and stderr are not connected. Disposing stops queued and running direct children, not arbitrary descendants.
