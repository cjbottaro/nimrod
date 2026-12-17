---
name: project-extensions
description: Author, expand, debug or review Nimrod project extensions (workspace plugins) and the host API. Covers manifests, activation, project and session actions, sidebar collections, indicators, linked sessions, settings, events and subprocesses.
---

# Nimrod project extensions

Use this skill for **workspace behavior**. For a transcript renderer use the [card plugin contract](../features/references/card-plugins.md) and [card author guide](../../../docs/card-plugin-api.md); for layout or Project bar templates use [UI customization](../ui-customization/SKILL.md). A harness-native extension or slash command is not a Nimrod project extension.

## Read before working

1. Read the [public types](../../../src/extension-api.ts) and [author guide](../../../docs/project-extensions.md) for the API, limits and examples. Use the current checkout, not an older extension as the specification.
2. For host changes read the [features skill](../features/SKILL.md) and [architecture and lifecycle reference](../features/references/project-extensions.md). The reference owns the source map and invariants. For UI also load [UI vocabulary](../nimrod-ui-vocabulary/SKILL.md).
3. For a consumer, inspect its actual project root and existing manifest/module. Keep project-specific queries, classification, deduplication, destinations, artwork and policy there. Do not add service-specific fields, actions or preference exceptions to Nimrod.

The host uses [Solid internally](../features/references/solid-frontend.md). This does **not** make Solid, TSX compilation or framework imports part of the current project extension API. Author against the documented entry files, not host renderer internals.

## Choose the smallest contribution

| Need | Public surface and constraints |
| --- | --- |
| Project installation | One folder per ID under `.nimrod/extensions/<id>/`, with `extension.json` and self-contained `extension.js`. Use manifest `version: 1`; folder and manifest IDs match. No root-level file pair, Python entry or generic `handle(request)` dispatcher. |
| Lifetime | Export `activate({ project, signal })` returning an instance or promise. Keep mutable state inside that activation. Release subscriptions and timers on abort and in optional `dispose()`. Trusted webview code, not a sandbox. |
| User actions | Declare `actions` and implement matching `actions[id]({ session, input }, api)`. Default session scope; opt into `rowMenu`, `requiresMetadata`, or an `input` dialog. Project scope has no target session. Throw for errors. Never fall back to the selected session. |
| Session state | Return `{ metadata }` from a session action (string or JSON object; null clears). Values follow the saved identity, not title or runtime ID. Unsaved sessions are memory-only. Never read or mutate Nimrod's private state directly. |
| Row status | Implement `refresh(sessions, api)` → rows keyed by opaque session ID. Use `observe: "linked"` for metadata-only observation. Deduplicate resource reads and fan results back to every requested ID. Empty indicators mean no decoration; row errors retain previous status. |
| Project discovery | Declare `sidebar.label` and implement `list(api)` → grouped items, even with no sessions. Mark actionable items with `attention`. Use stable resource IDs, not display text. `group` contributes a subtab; optional `createdAt` (Unix ms) orders unlinked items newest first. Never create sessions during polling. |
| Linked session trees | Manual linking must write the exact **string** item ID. Multiple sessions can share it. The host ranks linked items first using All order and displays every open or saved child. Children show status, title, harness and relative age on one line. Optional `sessionLabel` abbreviates only an exact `sessionName` match in this view, never a rename or association. Parent disclosure never implicitly chooses a session. Unlinked items and **+** use an explicit Harness picker; the default is only a preselection. |
| Refresh button | Set `sidebar.refreshAction` to the **local ID** of an input-free project action returning `{ refresh: true }`. This same action is available from the palette and shortcuts. Do not add a second handler or call discovery directly. |
| External destinations | Return structured indicators with semantic icon, tone and accessible label; optional SVG `path` and absolute HTTP(S) `href`. Built-in and supplied paths share a 16×16 SVG viewBox; Nimrod owns optical alignment, borderless hover feedback, keyboard focus, link opening and selection. |
| Triggers | Prefer `refreshSeconds` and/or `refreshOnSettlement`. For observation only, declare `events` and implement `onEvent(event, session, api)` for opened, closed and settled. Initial inventory comes through list/refresh, not synthetic events. Settlement says nothing about particular tools or success. |
| Configuration and processes | Declare string settings, optionally with choices. Each call gets a settings snapshot, signal and `api.exec(name, args)` for named `processes` with a declared path setting. Inspect the exit code. Await work inside its handler; do not retain the call API. |

Project refresh updates the collection and observed rows; session refresh targets just that session. The host may run list and row requests concurrently. Handle empty inventories and partial failures. Do not turn a failed fetch into a successful empty list. There is no public arbitrary session controller, prompt submission, transcript access, notification API or generic project storage API.

## Change and review checklist

- Trace a new host capability through TypeScript types, Rust manifest deserialization/validation, activation and disposal, owning UI/state consumers and fixtures. Reuse the action registry, host dialogs, notices and harness-owned identity paths. Audit the supported harnesses without introducing harness-specific logic into the extension runtime.
- Cover no sessions, multiple extensions, disable/reload during work, stale configuration or association, error recovery, and the actual entry point being changed. Use [fixture and acceptance guidance](../features/references/verification.md#project-extension-runtime); repository validation rules apply. Do not use live services or user sessions as test fixtures.
- **Before finishing any extension-system change**, reconcile this skill, the [internal reference](../features/references/project-extensions.md), public types, author guide and relevant examples against the resulting code. Update affected owners in the same change. Keep verification evidence separate from the API contract.
- Tell the user when **Reload customizations** and reapproval are needed. Editing either entry file changes its fingerprint. Host changes require an updated app, not just a rescan. [CLI reload](../../../docs/cli-actions.md) reports discovery/activation, not the outcome of background queries.
