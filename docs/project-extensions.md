# Project extensions

A project can have up to eight independently approved extensions. They can add project and session actions, session-row indicators and project-specific settings. For rendering transcript content use [card plugins](card-plugins.md) instead.

## Install and manage

1. Put each extension in its own folder in the **exact project directory**:
   `.nimrod/extensions/<id>/extension.json` and `.nimrod/extensions/<id>/extension.js`. The folder must match the manifest ID. Nimrod does not search parent directories.
2. Review both files. Extensions run as **trusted JavaScript in the project window**, not in a sandbox. Only these two files are fingerprinted. A configured executable runs under your account.
3. Open the project or run **Reload customizations**. In **Project settings → Extensions**, enable the extensions you want, review the confirmation and configure their fields. The palette's **Enable project extension…** and **Disable project extension** open the list when there are multiple candidates.
4. After changing either file reload again and approve the new version. An activation error is distinct from an unapproved extension. Reload after correcting the problem. Reload waits for activation but not background refreshes; see [CLI results](cli-actions.md).

Use **Edit project extension keybindings…** for active actions. Assignments are shared across projects by extension and action ID, persist while disabled, and can be reset individually. Global Settings' Reset all still clears all shortcuts. Extension actions aren't exposed by the CLI.

For an example, open [the session label project](../examples/project-extensions/session-label/.nimrod/extensions/session-label-example/extension.json) by choosing its `session-label` directory. Enable **Session label example** and use **Set session label…** in the session-row context menu. Submit an empty value to clear it.

## Sidebar collections

An enabled extension can add a view beside **All**, **Unread** and **Working**. Its count is the number of items the extension marks for attention. Browsing the view does not create sessions or switch the conversation. Click an item to select a linked open session, resume saved history, or create and link a saved session with your default harness. No message is sent. Harnesses that support named creation use the extension’s suggested name; others use their normal saved-session flow.

An item disappearing from the collection never closes or deletes its conversation. If a linked session cannot be reopened, Nimrod reports the problem rather than starting over. Closing a session before the harness has saved it cannot preserve the association.

## Authoring

The [public TypeScript definitions](../src/extension-api.ts) and [sample module](../examples/project-extensions/session-label/.nimrod/extensions/session-label-example/extension.js) describe the contract. Bundle TypeScript externally into one self-contained ES module. The manifest is UTF-8 JSON (8 KiB maximum); the JavaScript entry is limited to 32 KiB. Identifiers use 1–40 lowercase ASCII letters, digits or hyphens.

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

- **Activation:** return an instance or a promise of one. Use the activation signal for subscriptions and an optional synchronous `dispose()` for cleanup. The host aborts before disposal on disable, reload or window close. Async activation has a 15-second deadline; other async calls have 90 seconds. Synchronous JavaScript still runs on the UI thread. Throw to report a failure.
- **Actions:** up to eight, each with a matching function in `actions`. The first argument contains the captured session (absent at project scope) and optional input. Session actions can require metadata or appear in the row menu. A string `input` requests a host dialog; cancellation skips the handler. Return nothing, request refresh, or set a session's `metadata` to a string, JSON object (8,192 serialized characters maximum), or null to remove. Metadata changes trigger refresh. A session refresh targets that session; a project refresh targets all observed sessions. Metadata is local to the project, extension and saved session. Temporary sessions keep it in memory only.
- **Observation:** the default is `"all"`; `"linked"` observes only sessions with this extension's metadata. Session snapshots contain an opaque runtime ID, title, harness ID and optional metadata. Do not persist runtime IDs. Refresh runs after startup restoration, activation, settings changes and on newly observed sessions. Set `refreshSeconds` (15–3600) or `refreshOnSettlement: true` for additional triggers. Batches have at most 24 sessions. Return a row for each requested ID; use an empty indicators array for no decoration or add an error to explain unavailable/stale status.
- **Sidebar collections:** declare `"sidebar": {"label":"Inbox"}` and implement `list(api)` returning up to 2,000 [SidebarItem](../src/extension-api.ts) entries. Supply a stable unique string `id` (up to 512 characters), `group`, `title`, `detail`, `sessionName`, optional `attention` and optional `indicators`. Groups and items keep first-seen order. A click uses the item ID as this extension’s string session metadata. Return that same string from manual linking actions to reuse the association. The host never infers links by matching titles. Collection discovery runs even with no sessions, on activation, timer ticks, project-action refresh, settings changes and observed settlement when enabled. Failed refreshes retain the previous list with a diagnostic. An extension's session observation filter applies to row updates, not project discovery.
- **Indicators:** up to three per extension per row, with icon, tone and a label of up to 240 characters. Optional `path` is SVG path data in a 16×16 viewBox (2,048 characters maximum), never markup. An optional absolute HTTP(S) `href` opens externally without selecting the row. The sidebar displays three indicators and an overflow count; hover for labels.
- **Events:** subscribe with `events: ["opened", "closed", "settled"]` or a subset and implement `onEvent(event, session, api)`. These are notifications, not commands. Opening and closing refer to sidebar membership while active, not process connectivity. Use initial refresh for existing rows. Settlement is a reported terminal turn outcome, not evidence of tool execution or success. Cancellation, disconnect, waiting for input and standalone compaction are not settlement.
- **Settings:** declare up to 12 fields with `id`, `label`, `description`, optional string `default` and optional string `choices` (up to 32). Without choices, fields accept text. Values are local to the project and extension; they do not modify the checkout. Each handler gets a second argument (third for events) with `settings`, `signal` and `exec`. Changing settings invalidates earlier calls.
- **Processes:** declare up to four named executables, e.g. `"processes": {"tool": {"executable": "example", "pathSetting": "tool-path"}}`. Declare the corresponding text setting. A blank path uses executable discovery; an override must be absolute. Call `await api.exec("tool", ["status"])` for `{ stdout, code }`. The host passes arguments directly in the project directory, without shell interpolation. Limits: 64 arguments, 128 KiB total argument bytes, two simultaneous processes across windows, 30 seconds including queue time, 8 MiB stdout. Stdin and stderr are not connected. Disposing stops queued and running direct children, not arbitrary descendants.
