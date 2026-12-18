---
name: project-extensions
description: Author, expand, debug or review Nimrod extensions and the host API, including the unified extension direction and migration from card plugins and UI templates. Covers v1 JavaScript and v2 Solid SDK packages, manifests, activation, project and session actions, sidebar collections, indicators, linked sessions, settings, events and subprocesses.
---

# Nimrod extensions

Read the [unified extension direction](../features/references/unified-extensions.md) for scope, bundled/default parity and compatibility policy. Nimrod uses **one extension with multiple kinds of contribution**.

For version-matched authoring, read the [portable skill](authoring/SKILL.md) (`nimrod extension` when installed). This file owns repository implementation and review guidance. Use the portable references for v2 cards, layout, styling and themes. The older card-plugin and UI-template paths are compatibility readers, not the default for new packages. A harness-native extension or slash command is not a Nimrod extension.

## Read before working

1. Read the [public types](../../../src/extension-api.ts) and [author guide](../../../docs/project-extensions.md) for the API, limits and examples. Use the current checkout, not an older extension as the specification.
2. For host changes read the [features skill](../features/SKILL.md) and [architecture and lifecycle reference](../features/references/project-extensions.md). The reference owns the source map and invariants. For UI also load [UI vocabulary](../nimrod-ui-vocabulary/SKILL.md).
3. For a consumer, inspect its actual project root and existing manifest/module. Keep project-specific queries, classification, deduplication, destinations, artwork and policy there. Do not add service-specific fields, actions or preference exceptions to Nimrod.

For custom views, read the [UI declarations](../../../src/extension-ui-api.ts), [SDK entry](../../../src/extension-sdk.ts) and [Task Board](../../../examples/project-extensions/task-board/README.md). Version 2 uses the host's [Solid runtime](../features/references/solid-frontend.md); no project package manager, bundler, JSX transform or framework copy. Extend the distributed SDK tsconfig for editor support if desired. Version 1 remains a simple self-contained JS module.

## Choose the smallest contribution

| Need | Public surface and constraints |
| --- | --- |
| Installation | One folder per ID under `.nimrod/extensions/<id>/` or global `extensions/<id>/` beside settings. Use a relative script entry for executable v2 packages; omit it for purely declarative styles/themes. See [manifest](authoring/references/manifest.md) for approval and precedence. |
| Lifetime | Export `activate({ project, signal })` returning an instance or promise. Keep mutable state inside that activation. Release subscriptions and timers on abort and in optional `dispose()`. Trusted webview code, not a sandbox. |
| User actions | Declare `actions` and implement matching `actions[id]({ session, input }, api)`. Default session scope; opt into `rowMenu`, `requiresMetadata`, or an `input` dialog. Project scope has no target session. Throw for errors. Never fall back to the selected session. |
| Session state | Return `{ metadata }` from a session action (string or JSON object; null clears). Values follow the saved identity, not title or runtime ID. Unsaved sessions are memory-only. Never read or mutate Nimrod's private state directly. |
| Row status | Implement `refresh(sessions, api)` → rows keyed by opaque session ID. Use `observe: "linked"` for metadata-only observation. Deduplicate resource reads and fan results back to every requested ID. Empty indicators mean no decoration; row errors retain previous status. |
| Project discovery | Declare `sidebar.label` and implement `list(api)` → grouped items, even with no sessions. Mark actionable items with `attention`. Use stable resource IDs, not display text. `group` contributes a subtab; optional `createdAt` (Unix ms) orders unlinked items newest first. Never create sessions during polling. |
| Custom sidebar composition | Return `ui` with optional Solid `Toolbar`, `Item`, `Session` components. Use reactive props (not destructured snapshots), `item.data` for bounded JSON and shared fields from `@nimrod/ui` once per field. Keep Item/Session presentational inside host buttons. Read the narrowest reactive prop needed; host status ticks do not invalidate unchanged linked item and membership props. Put project `ActionButton` and `RefreshButton` in Toolbar. No nested controls, duplicate session state or polling for name, status, harness or age. |
| Linked session trees | Manual linking must write the exact **string** item ID. Multiple sessions can share it. The host ranks linked items first using All order and displays every open or saved child. Children show status, title, harness and relative age on one line. Optional `sessionLabel` abbreviates only an exact `sessionName` match in this view, never a rename or association. Parent disclosure never implicitly chooses a session. Unlinked items and **+** open the shared named-session form with `sessionName` selected for editing and the default harness preselected. A harness without native naming can still create an unnamed linked session. |
| Collection controls | Opt into `sidebar.search` for a local title/detail filter below the group subtabs. `RefreshButton` accepts `iconOnly`. Linked `Session` views can render `props.model` when present. Add `SidebarItem.titleEdit` and implement `editItemTitle` for editable item titles; the host handles input, optimistic display and failure rollback. Keep the service mutation in the extension and bind it to the supplied item ID. |
| Refresh button | Set `sidebar.refreshAction` to the **local ID** of an input-free project action returning `{ refresh: true }`. This same action is available from the palette and shortcuts. The host button shows progress on initial load and explicit refresh, not during subsequent background polling. Do not add a second handler or call discovery directly. |
| External destinations | Return structured indicators with semantic icon, tone and accessible label; optional SVG `path` and absolute HTTP(S) `href`. Built-in and supplied paths share a 16×16 SVG viewBox; Nimrod owns optical alignment, borderless hover feedback, keyboard focus, link opening and selection. |
| Triggers | Prefer `refreshSeconds` and/or `refreshOnSettlement`. For observation only, declare `events` and implement `onEvent(event, session, api)` for opened, closed and settled. Initial inventory comes through list/refresh, not synthetic events. Settlement says nothing about particular tools or success. |
| Configuration and processes | Declare string settings, optionally with choices. Each call gets a settings snapshot, signal and `api.exec(name, args)` for named `processes` with a declared path setting. Inspect the exit code. Await work inside its handler; do not retain the call API. |

Project refresh updates the collection and observed rows; session refresh targets just that session. The host may run list and row requests concurrently. Handle empty inventories and partial failures. Do not turn a failed fetch into a successful empty list. There is no public arbitrary session controller, prompt submission, transcript access, notification API or generic project storage API.

## Package and reload

- Import only static relative sources, side-effect CSS, `@nimrod/sdk`, `@nimrod/ui`, `@nimrod/cards`, `@nimrod/layout`, `solid-js`, `solid-js/store` or `solid-js/web`. No cycles, dynamic imports, top-level await or project dependencies. Keep styles flat and target classes inside your views. See the guide for file and CSS restrictions.
- Use `defineExtension({ activate(ctx) { … } })` as the default export or export `activate` by name. Set up reactive resources synchronously during activation or component mount. Use `onCleanup` for view-local work, not as a substitute for activation cancellation. Views can disappear while the extension stays active.
- Treat item props as read-only snapshots. Identical list results can retain the same object; do not use a new object per poll as a refresh signal. Keep row effects scoped to the current item, not a captured inventory. Compare live linked fields with the mounted session row, not the last list result. The factory cache does not bound all imported code in a WebView. Keep cleanup in activation and view owners, and see the [reload probe](../performance-optimizations/references/phase5.md) when investigating retention.
- Review the complete v2 snapshot, including scripts, styles and themes outside the reachable import graph. **Reload customizations** after edits. Explicit approval persists for that project and installation. Do not copy built output or edit the user's running installation unless requested.

## Change and review checklist

- The window integration lives in `src/app/extension-host.ts`; the SDK remains the consumer boundary. `src/settings-list.tsx` keys fields by the owning package fingerprint. Use the [host code map](../features/references/project-extensions.md) when tracing activation, settings or linked navigation.
- Trace a new host capability through TypeScript types, Rust manifest deserialization/validation, activation and disposal, owning UI/state consumers and fixtures. Reuse the action registry, host dialogs, notices and harness-owned identity paths. Audit the supported harnesses without introducing harness-specific logic into the extension runtime.
- Cover no sessions, multiple extensions, disable/reload during work, stale configuration or association, error recovery, and the actual entry point being changed. Use [fixture and acceptance guidance](../features/references/verification.md#project-extension-runtime); repository validation rules apply. Do not use live services or user sessions as test fixtures.
- For bundled parity, compile actual source through the external loader with only reserved card IDs changed. Retain the narrow host boundary for observed tool images and don't give presentation arbitrary file access.
- **Before finishing any extension-system change**, reconcile this skill, the [internal reference](../features/references/project-extensions.md), public types, author guide and relevant examples against the resulting code. Update affected owners in the same change. Keep verification evidence separate from the API contract.
- Tell the user to **Reload customizations** after editing a package. Fingerprints identify source revisions; they don’t reset persistent approval. Host changes require an updated app, not just a rescan. [CLI reload](../../../docs/cli-actions.md) reports discovery/activation, not the outcome of background queries.
