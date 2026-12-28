# Nimrod extensions

Extensions can add project workflows, sidebar collections, Transcript cards, workspace or Project bar layout, styles and themes. Packages can be installed globally or in one project and are approved separately for each project. Start with [`nimrod extension`](cli-actions.md#read-the-extension-authoring-skill-offline) for the installed authoring skill and reference index.

## Install and manage

1. Put each package in `.nimrod/extensions/<id>/` in the **exact project directory** or `extensions/<id>/` beside global settings. The folder must match the ID in `extension.json`. Nimrod does not search parent projects. A duplicate ID in both scopes blocks both packages. Include `extension.js` for v1 or the declared entry and local source files for executable v2 packages.
2. Review the extension before enabling it. Extensions run as **trusted JavaScript**, not in a sandbox. Each open project's interface has its own document and activation, but projects in the main window share a webview. Only enable code you trust with all those projects. This also applies to previously approved installations and their future updates. A configured executable runs under your account. Nimrod does not compile or execute unapproved source during discovery.
3. When you open a project, **Review extensions** lists packages without a decision. **Approve** enables an extension and trusts future revisions; **Deny** keeps it disabled. Each choice is saved when clicked. Close the modal or press Escape to skip any remaining extensions. Only packages without a decision appear the next time you open the project.
4. Decisions are local to the project directory and installation scope and ID, including for global installations. Reverse them in **Project settings → Extensions** by enabling or disabling the extension. Old snapshot-specific approvals still apply to the originally approved snapshot. Use **Reload customizations** after editing an approved package; it does not open the startup modal. If a new extension is discovered on reload, enable it in Project settings or approve it the next time you open the project.
5. V1 fingerprints `extension.json` and `extension.js`; v2 fingerprints `extension.json` and all scripts, stylesheets and theme JSON in the [source snapshot](#version-2-source-packages). Nimrod still verifies the reviewed revision when you approve it and checks the loaded revision before launching a declared subprocess. Activation errors are separate from approval; reload after correcting the problem. Reload keeps the selected sidebar view and Transcript when its collection is still available. It waits for activation but not background refreshes; see [CLI results](cli-actions.md).

Use **Edit project extension keybindings…** for active actions. Assignments are shared across projects by extension and action ID, persist while disabled, and can be reset individually. Global Settings' Reset all still clears all shortcuts. Extension actions aren't exposed by the CLI.

- **Data-only v2:** Open the [Workspace style example](../examples/project-extensions/workspace-style/.nimrod/extensions/workspace-style/extension.json) project. Enable the package to see a stylesheet contribution without an entry or a session.
- **V1:** Open the [`session-label` example project](../examples/project-extensions/session-label/.nimrod/extensions/session-label-example/extension.json). Enable **Session label example** and use **Set session label…** in the session-row context menu. Submit an empty value to clear it.
- **V2:** Open the [`task-board` example project](../examples/project-extensions/task-board/README.md). Enable **Task Board** and select its sidebar view. Browse the board and move the focus marker without a harness connection or external service.

## Sidebar collections

An enabled extension can add a view beside **All**, **Unread** and **Working**. Its count is the number of items the extension marks for attention. Browsing the view does not create sessions or switch the conversation. The **All** subtab shows every item; group subtabs filter the list without changing conversations. Scroll the subtab strip, use Left/Right, or use the dropdown to jump to a group. Counts refer to items, not sessions.

- Linked items come first, ordered by their highest-ranked session (pinned open sessions first, then most recently used). Remaining items are newest first when creation dates are supplied.
- Each linked session occupies one line under its item, with an activity indicator, name, harness and relative age. A short label may stand in for the generated name here; hover for the full title. Click the item to collapse or expand its sessions. Click a child to switch to that conversation or resume that exact saved session.
- Click an unlinked item or **+** to open **New linked session**. The extension’s suggested name is selected for easy replacement, and your default harness is preselected. For harnesses without native naming, the name field is read-only and the session starts unnamed. Nothing starts until you select **Create**, and no message is sent. Use **+** again to create another session linked to the same item.

Extensions can opt into a search field below their group subtabs. Search filters titles and details in the current group without requesting new data, changing the counts, or offering autofill. If an item has a pencil button, save a new title to update it immediately; the extension persists it, and an error restores the previous title. Linked session views can show the model next to the harness where known.

If the extension supplies a refresh action, its button stays above the list as you scroll. It invokes the same action as the command palette or shortcut. **Refreshing…** appears during the initial load and when you request a refresh. Background updates keep the previous results and button appearance steady, even for an empty list. You can request a refresh during a background update or retry after an error without leaving the view.

An item disappearing from the collection never closes or deletes its conversation. If a linked session cannot be reopened, Nimrod reports the problem rather than starting over. Closing a session before the harness has saved it cannot preserve the association.

## Authoring

Both manifest versions use the same [activation, actions, settings, collection, and process API](#api-notes). The manifest is UTF-8 JSON (8 KiB maximum). Manifest IDs, action IDs, setting IDs, process names and executable names use 1–40 lowercase ASCII letters, digits or hyphens. Item IDs follow separate rules. The manifest name is limited to 100 UTF-8 bytes. Unknown top-level fields are rejected.

### Version 1: Single JavaScript module

Use `"version": 1` with no `entry` field and export `activate()` from `extension.js`. The file must be a self-contained UTF-8 ES module (32 KiB maximum). If authoring in TypeScript or using dependencies, bundle them outside Nimrod first. V1 has no SDK runtime imports, Solid views or host compilation. Existing v1 extensions do not need to migrate.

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

### Version 2: Source packages

Use `"version": 2` and set `entry` to the relative path of a `.js`, `.ts`, `.jsx` or `.tsx` module, for example:

```json
{
  "version": 2,
  "id": "board",
  "name": "Board",
  "entry": "extension.ts",
  "sidebar": { "label": "Board" }
}
```

Export `activate()` by name or default-export an object with `activate`, optionally passing the object to `defineExtension` for contextual typing. A v2 extension can be plain JS or TS, with no UI imports. For example, save this as `extension.ts` for the manifest above:

```ts
import { defineExtension } from '@nimrod/sdk';

export default defineExtension({
  activate() {
    return {
      list: () => [{
        id: 'plan', title: 'Plan the work', detail: 'Define the scope',
        group: 'Planning', sessionName: 'Plan the work',
      }],
    };
  },
});
```

After approval, Nimrod compiles the reachable modules offline in a web worker using its bundled compiler. Activation and rendering run in the project document, not in the worker. Compiled output can be reused for the same snapshot in that document; activation still creates a fresh instance. No extension build step, package install, or project Node process is needed at runtime. Compilation strips types; it does not type-check your code.

Reloading disposes the previous activation, but the webview may keep compiled code from older revisions until the project closes. After many edits, closing and reopening the project starts with a fresh module registry.

- Use static relative ES module imports within the package. Extensionless paths can resolve script files or directory `index` modules. Import CSS by its explicit `.css` path as a side effect (`import './board.css'`). CSS has no exported values. Absolute and URL imports, npm dependencies, CommonJS, circular imports, dynamic `import()`, `import.meta`, top-level `await` and import attributes are unsupported.
- Nimrod provides `@nimrod/sdk`, `@nimrod/ui`, `@nimrod/cards`, `@nimrod/layout`, `solid-js`, `solid-js/store` and `solid-js/web`. `@nimrod/sdk` exports `defineExtension`, `sdkVersion` and the public [capability types](../src/extension-api.ts); it has no UI runtime dependency. `@nimrod/ui` provides the [view components and prop types](../src/extension-ui-api.ts). Views use the window's existing Solid runtime. Use the SDK, not host source imports, direct IPC, or private state.
- The source snapshot contains regular UTF-8 `.js`, `.jsx`, `.ts`, `.tsx`, `.css` and `.theme.json` files; `.d.ts` files, other files such as `tsconfig.json`, and the contents of dot-directories and `node_modules` are not included. Keep package paths free of symlinks and case collisions. Use ASCII letters, digits, dots, underscores and hyphens for path components (no trailing dots). `entry` may begin with `./` but otherwise cannot contain `.` or `..` path segments. Limits are 128 source files, 256 KiB per file, 1 MiB of source total, 512 bytes per relative path, 12 directory levels and 2,048 directory entries scanned.

#### Presentation contributions

Declare `cards: true`, `layout: true` or `projectBar: true` under `contributes`, then return matching fields from `activate`. Use the public [cards](../src/extension-cards-api.ts) and [layout](../src/extension-layout-api.ts) interfaces. Declare relative files under `contributes.styles` and `contributes.themes` for workspace-scoped styles and Theme picker palettes. A package that only declares styles or themes has no entry or JS activation. Run `nimrod extension cards`, `nimrod extension layout`, `nimrod extension styling` or `nimrod extension themes` for installed authoring details.

Transcript cards can opt into [lazy bodies](card-plugin-api.md#lazy-bodies). A closed Activity group disposes its child cards independently of extension activation. Keep cleanup with the component or mounted instance that owns the work.

Project contributions take precedence over global ones; ties within a scope follow extension ID order. Existing [card plugins](card-plugins.md) and [UI templates](ui-templates.md) remain compatibility paths when no extension overrides the presentation. Installed cards do not change harness behavior; mounted cards keep their renderer until retirement, when they fall back to raw content. An image preview can display a local or inline image already reported by a supported tool, but cannot select its own path or bytes. Layout keeps the existing Composer, Transcript and Session sidebar nodes.

#### Editor and type-checking setup

Extend the SDK kit's `tsconfig.json` from a `tsconfig.json` in your extension folder. Use a path relative to that file or an absolute path. The kit resolves the SDK and Solid declarations locally, configures Solid JSX and limits the default source glob to the extending project. Use TypeScript 5.9 (matching Nimrod's tooling) or newer. For JS, add `// @ts-check` or enable `checkJs` if desired. The config is for development only; Nimrod does not read it when loading extensions.

- **Packaged app:** the kit is at `resources/customization/extension-sdk/` relative to the app's resource directory. On macOS at the default install location, use `/Applications/Nimrod.app/Contents/Resources/resources/customization/extension-sdk/tsconfig.json`.
- **Source checkout:** with Nimrod's development dependencies already installed, `npm run prepare:extension-sdk` generates the kit at `src-tauri/resources/extension-sdk/`. The [Task Board example config](../examples/project-extensions/task-board/.nimrod/extensions/task-board/tsconfig.json) extends that location. You can run your editor's TypeScript service or `tsc --project /path/to/extension/tsconfig.json` without emitting a bundle.

### Whole collection views (v2)

Return `ui.Collection` to render the entire selected collection panel. The extension owns the toolbar, search, group controls, row layout, disclosure, keyboard behavior and scroll. Nimrod owns the top-level sidebar tab, discovery, opaque item/session targeting and lifecycle. `Toolbar`, `Item`, and `Session` still work for existing packages and are used by the default panel if a custom collection cannot render.

Read `props.rows` as a keyed list of stable row handles. Each row has a live `item` and a list of live `sessions` (name, harness, model, whether it is cached, status, timestamp, open/selected state). Use the host’s order or organize them yourself. The handles don’t include saved references or native controllers. Views mount only while selected; keep anything that should survive view changes inside the extension activation, and release view resources on cleanup. `props.refreshing` distinguishes initial/manual refresh from quiet polling, `props.now` drives relative ages, and `props.reveal` identifies a newly linked session to reveal when visible.

Call `createSession(itemId)` to open the existing create-and-link flow, `openSession(itemId, sessionId)` to switch/resume the exact child, `editTitle(itemId)` for editable titles, or `openIndicator(itemId, index)` to open the current indicator’s web link. These operations only apply to the currently mounted collection; rejected operations report through the host. Call `cancelNavigation()` when local browsing should invalidate a pending open. `RefreshButton` and `ActionButton` can be placed anywhere in `Collection`; `IndicatorGlyph` provides artwork only so the extension can place, label and style the control. Use separate interactive controls, accessible labels, and normal keyboard focus for your layout.

### Collection pickers and item details (v2)

Return `ui.ItemDetails` to render an item instead of the Transcript, Status area, and Composer. Call `CollectionProps.inspectItem(id)` from an item control to open it without starting a session. `CollectionProps.inspection` identifies the detail currently displayed; `reveal: true` means it was chosen from the picker and should be revealed in the unfiltered collection. Selecting a session or leaving the collection closes the detail view. Browsing or dismissing it doesn’t stop a session or modify its draft.

Return `ui.CollectionPicker` and have an input-free project action return `{ pickCollectionItem: true }` to open an extension-rendered chooser. The host supplies the modal shell and Escape/Cancel. The view renders filter and rows from `props.items` and calls `choose(id)` to select a current item. The host selects the collection and opens its `ItemDetails`; this never creates or resumes a session.

`ItemDetailsProps.item` is available immediately. Implement `readItemDetails(item, api)` for extra data fetched only on open. Return a JSON object bounded to 65,536 serialized characters; the view reads `loading`, `data` and `error`. Stale completions cannot repaint a retired pane. Use `openIndicator(index)` for an item’s existing link or `openLink(href)` for other absolute HTTP(S) destinations. `sessions` and `openSession(sessionId)` provide the same live, opaque linked-session navigation as the collection; `now` drives relative age. `canEditTitle`, `editingTitle`, and `editTitle()` reuse the item editor and optimistic rollback. `close()` dismisses the pane. `<Markdown text={…} />` renders sanitized, themed GitHub-flavored Markdown with HTTP(S)-only host link handling; it does not load external media or open local files. `<CopyButton text={…} label="Copy branch name" />` renders an icon-only, accessible clipboard control, with feedback and no write until clicked. Details and pickers are retired with their extension activation.

### Reactive collection slots (v2)

If the manifest declares `sidebar` and the instance implements `list(api)`, the instance may also return `ui: { Toolbar, Item, Session }`. Each slot is optional; Nimrod renders the default for an omitted slot. Rendering errors caught in a custom slot are reported and the slot falls back to default content.

| Slot | Live props | Public components for the slot |
| --- | --- | --- |
| `Toolbar` | `loading`, `error`, `count`, `attention` for the entire collection | `RefreshButton` uses `sidebar.refreshAction`; `ActionButton action="local-id"` uses another declared project action. Both use the same dispatch and eligibility as the command palette. If you supply a toolbar and declare a refresh action, include `RefreshButton` to keep the refresh control. Pass `iconOnly` for a glyph with the action label as its tooltip and accessible name. |
| `Item` | `item`, active `group` (empty string for All), `expanded` (`undefined` for unlinked items) | `ItemTitle`, `ItemDetail` display the host's live item fields. |
| `Session` | Parent `item`, `open` sidebar membership and `selected` state, `model` (current or last known, when available) and `modelCached` | `SessionStatus`, `SessionName`, `SessionHarness`, `SessionAge` bind live host fields, including name and relative age changes without rerunning `list()`. Use each field at most once per row. |

Use `Row`, `Column`, `Spacer` and `Badge` to compose any of the slots. Access props reactively (`props.item.title` in JSX, rather than destructuring at mount time). Return a fresh collection snapshot from `list()` when data changes, but preserve item IDs so mounted rows retain their identity. Optional `item.data` carries a read-only JSON object for views, limited to 8,192 serialized characters per item and 1,048,576 across the collection. It is not session metadata and never forms a link. Treat these props as read-only. Nimrod may reuse an item when a refresh returns equivalent content.

`Item` and `Session` supply **presentational content inside host buttons**. Do not create nested buttons, links, inputs or focus targets, intercept row navigation, or render your own session controls there. Nimrod owns the outer controls, keyboard and focus behavior, disclosure, **+**, the Harness picker, and switching or resuming the exact linked session. Keep side effects in action handlers rather than reactive renders; release any view-local resources with Solid's `onCleanup` because a slot can unmount while its extension stays active. These slots do not customize the Project bar, native session rows, settings panels or transcript cards. The SDK does not expose raw session controllers, prompt submission, transcript access or general project storage.

Imported styles are scoped to descendants of your mounted views and removed when the extension retires. Target your own classes and inherit [theme](themes.md) colors. Use flat rules, optionally grouped by `@media` or `@supports`; nested selectors, other at-rules, CSS `@import`, URLs and resource functions are unsupported. Load multiple stylesheets through separate side-effect imports in your scripts. Scoping is for presentation, not a security boundary.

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

- **Activation:** `activate({ project, signal })` receives the canonical project directory and the activation signal. Return an instance or a promise of one. Keep mutable state in the activation; use the signal for subscriptions and an optional synchronous `dispose()` for cleanup. The host aborts before disposal on disable, reload or window close. Async activation has a 15-second deadline; other async calls have 90 seconds. The deadlines cannot preempt synchronous JavaScript on the UI thread. Throw to report a failure.
- **Actions:** up to eight, each with a matching `actions[id]({ session, input }, api)` function. Declare `id`, `label`, `detail` and optional `scope` (`session` by default, or `project`). Labels and dialog titles are limited to 100 UTF-8 bytes, details to 240. Project actions receive no session and cannot set metadata. Session actions can set `requiresMetadata` or `rowMenu` to true. A string `input` requests a host dialog; cancellation skips the handler. Return nothing, request refresh, or set a session's `metadata` to a string, JSON object (8,192 serialized characters maximum), or null to remove. Metadata changes trigger refresh. A session action returning `{ refresh: true }` targets that session; a project action returning it targets all observed sessions and the collection. Metadata is local to the project, extension and saved session. Temporary sessions keep it in memory only.
- **Observation:** the default is `"all"`; `"linked"` observes only sessions with this extension's metadata. Session snapshots contain an opaque runtime ID, title, harness ID and optional metadata. Do not persist runtime IDs. Refresh runs after startup restoration, activation, settings changes and on newly observed sessions. Set `refreshSeconds` (15–3600) or `refreshOnSettlement: true` for additional triggers. Batches have at most 24 sessions. Return a row for each requested ID; use an empty indicators array for no decoration or add an error to explain unavailable/stale status.
- **Sidebar search and title editing:** set `sidebar.search: true` for a local filter over title and detail. Set `item.titleEdit` to `{ value, prefix?, label? }` to opt an item into the pencil beside its title. `value` is the editable text (up to 256 characters); an optional non-editable `prefix` (up to 64) is prepended for the optimistic display. The optional `label` (up to 80) labels the button and dialog. Implement `editItemTitle(item, title, api)` to persist the change for `item.id`; return a canonical title if it differs, or throw to report the error and roll back. Returning does not rename any linked conversation. The host refreshes the collection on success and never retries a write. Keep the item ID stable across title changes.
- **Sidebar collections:** declare `"sidebar": {"label":"Inbox"}` (label up to 40 UTF-8 bytes), optionally add [a refresh action](#collection-refresh-example), and implement `list(api)` returning up to 2,000 [SidebarItem](../src/extension-api.ts) entries. Supply a stable unique string `id` (up to 512 characters), `group`, `title`, `sessionName` (each nonblank, up to 256 characters), `detail` (up to 512 characters), optional `attention`, `indicators` and `createdAt` (Unix milliseconds). `sessionName` prefills editable linked-session names. An optional `sessionLabel` (nonblank, up to 256 characters) replaces the visible child title only if it exactly matches `sessionName`. Custom titles, the main session list and saved history are unchanged. Groups become subtabs in first-seen order. Ties and undated items retain list order. Every new linked session uses the same item ID as this extension’s string session metadata. Return that same string from manual linking actions to reuse the association. The host never infers links by matching titles. Collection discovery runs even with no sessions, on activation, timer ticks, project-action refresh, settings changes and observed settlement when enabled. Failed refreshes retain the previous list with a diagnostic. The observation filter applies to row updates, events and settlement triggers, not the initial or scheduled project scan.
- **Indicators:** up to three per extension per row, with `icon` (`check`, `x`, `sync`, `status`), `tone` (`muted`, `green`, `red`, `purple`, `amber`) and a `label` of up to 240 characters. Optional `path` is SVG path data in a 16×16 viewBox (2,048 characters maximum), never markup. An optional absolute HTTP(S) `href` (up to 4,096 characters) opens externally without selecting the row. Built-in icons and supplied paths share a centered 16×16 coordinate system. The sidebar displays three indicators and an overflow count. Hover for labels; a pointer and tinted background distinguish clickable icons.
- **Events:** subscribe with `events: ["opened", "closed", "settled"]` or a subset and implement `onEvent(event, session, api)`. These are notifications, not commands. Opening and closing refer to sidebar membership while active, not process connectivity. Use initial refresh for existing rows. Settlement is a reported terminal turn outcome, not evidence of tool execution or success. Cancellation, disconnect, waiting for input and standalone compaction are not settlement.
- **Settings:** declare up to 12 fields with `id`, `label`, `description`, optional string `default` and optional `choices` (an array of up to 32 strings). Without choices, fields accept text. A choice default must be one of the options; omitting it selects the first. Values are local to the project and extension; they do not modify the checkout. `list(api)`, `refresh(sessions, api)`, action handlers and `onEvent(event, session, api)` receive a read-only settings snapshot, `signal` and `exec` via `api`. Changing settings invalidates earlier calls. Await `exec` inside the handler, and check `code` for nonzero exit or null.
- **Processes:** declare up to four named executables, e.g. `"processes": {"tool": {"executable": "example", "pathSetting": "tool-path"}}`. Declare the corresponding text setting. A blank path uses executable discovery; an override must be absolute. Call `await api.exec("tool", ["status"])` for `{ stdout, code }`. The host passes arguments directly in the project directory, without shell interpolation. Limits: 64 arguments, 128 KiB total argument bytes, two simultaneous processes across windows, 30 seconds including queue time, 8 MiB stdout. Stdin and stderr are not connected. Disposing stops queued and running direct children, not arbitrary descendants.
