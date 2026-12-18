# Solid frontend

Nimrod uses one Solid client runtime for host presentation. Native services, session lifecycle, harness protocol/reducers, drafts, and public plugin contracts are not framework stores. [Architecture](architecture.md) owns those boundaries.

## Authoring and ownership

- Mount new app-owned surfaces as Solid components. Use TSX in browser composition code and Solid's TypeScript primitives for bindings to existing HTML, host-selected documents, and retained/native nodes. Prefer small scalar signals/memos and `createRenderEffect` for synchronous UI projection. Do not proxy harness snapshots, retain live controllers in stores, or make presentation the source of authoritative conversation state.
- Use one explicit owner per independently retired surface. A nested `createRoot` needs a disposer; register it with its owner or the surface disposal port. Capture owners synchronously. Async continuations, timers and native promises do not implicitly inherit them; fence writes by the existing window/session/page generation and dispose late subscriptions. Use the target document's realm for DOM and abort primitives.
- Keep effects pure with respect to harnesses. Explicit user actions, not reactive reads, own dispatch. Publish immediate pending UI without replay. Avoid tracking incidental callbacks (use `on` or `untrack`). Batch related signal writes; do not assume queued DOM effects have flushed inside an outer batch. For list geometry, publish the layout intent with the rows and consume it in a post-render `createEffect` tied to their commit (see [sidebar](sidebar-attention.md) and [palette](command-interactions.md)). This is not a frame delay. Synchronous mounted card APIs must commit their slots before returning.
- Preserve object identity intentionally. `For` and `mapArray` track by identity. Project fresh snapshots to stable IDs with per-ID data signals, not one new keyed object per publication. Distinguish transient runtime IDs, saved references and item/action IDs. On real removal release the row's handlers and nested resources. Preserve focused nodes and scroll anchors; never use DOM position as an action target.
- Keep native focus/selection, textarea IME, pointer capture, scroll geometry, disclosure inspection, incremental text writes, rich Markdown and external mounted renderers as explicit DOM boundaries. Do not replace a conversation, dialog or list subtree to update a field.

## Composition map

| Owner | Scope |
| --- | --- |
| `src/main.ts`, `src/workspace-shell.tsx`, `src/open-session.tsx` | Project window composition, welcome/empty states, recents, built-in sidebar views and stable open row owners. Session navigation and presentation policy remain outside JSX. A transition publishes rows before reconciling the list; row-only changes need not re-sort it. |
| `src/ui-templates.ts` | [Public templates](ui-templates.md) are still declarative local data. Each Project bar binding observes its own store key. Reload replaces binding effects after validation; owned roots and action nodes survive layout changes. |
| `src/conversation-view.ts`, `src/conversation-status.ts`, `src/status-area.ts` | One root per mounted conversation. Mutable inbound snapshots are explicitly published; drafts, image preparation, interaction policy and control availability have separate invalidations. Frame coalescing and incremental row patches preserve the [transcript contract](transcript-interaction.md). Hidden views accumulate work without painting; activation catches up before normal focus. |
| `src/pi/card-presentation-view.ts`, `src/pi/dom-card-renderer.ts`, `src/transcript-activity.ts`, `src/operation-card.ts` | Host-side card chrome, grouped activity and retained output. Preserve synchronous [card plugin](card-plugins.md) lifecycle, raw recovery, exact output and output inspection. Mixed DOM plugins can edit helper output; do not append to a transformed baseline. |
| `src/command-palette.ts`, `src/solid-palette-row.ts`, `src/retained-decision.ts`, `src/application-notices.ts` | Page-scoped keyed choices, retained decision state, session-local notice actions and window-level strip. Re-evaluate modal barriers without changing ownership, settling a request, stealing focus or re-announcing unchanged notices. |
| `src/settings-surface.ts`, `src/global-settings.ts`, `src/popout-presentation.ts` | Shared Settings projections and project-local dirty buffers; dedicated auxiliary windows own their native lifetimes. Global Settings never mounts the project application. Pop-out source and trim state do not depend on a live session. |
| `src/extension-sidebar.ts`, `src/extension-rows.ts`, `src/extension-settings.ts` | [Project extensions](project-extensions.md) supply data and callbacks; v2 may also supply Solid content through `src/extension-ui.ts` using the same runtime. Activation-local keys and captured session identities must survive refresh. |

## Validation

See [contributor tooling](../../../../CONTRIBUTING.md#solid-frontend) and [verification](verification.md#solid-frontend). Exercise no-op snapshots and reordering with a focused child, disposal during pending work, keyboard and modal transitions, user scroll/selection, hidden-session catch-up, streaming and keyed disclosure behavior. Test both successful writes and cancellation/late failure. Browser fixtures are not native acceptance.
