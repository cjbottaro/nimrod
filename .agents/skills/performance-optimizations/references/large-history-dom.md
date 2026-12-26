# Reduce large-history rendering and DOM cost

**Status: transcript parking and turn windowing implemented; native effectiveness and interaction acceptance pending.**

## Why

Unbounded session transcripts keep historical articles, Markdown/code and tool-card DOM mounted. Large histories can grow node count, memory, style/layout and paint cost even after per-update diffing is optimized. Keeping many session views mounted can multiply retained memory.

After parking inactive transcripts, a Linux capture showed 71,581 of 73,717 attached elements in one session and native close calls of 420–428 ms. This motivated turn windowing but does not establish causation or post-change gains.

## Potential benefits

- Lower offscreen layout/paint work with supported rendering containment.
- Lower mounted-node and memory cost if selective materialization is justified.
- Faster opening and navigation through very large histories.
- Less accumulated rendering pressure in long-lived windows.

CSS containment/content visibility can retain all DOM and may not reduce memory. Virtualization can reduce mounted nodes but has substantially more behavioral cost; these are different experiments, not interchangeable fixes.

## Implementation

[Transcript interaction](../../features/references/transcript-interaction.md#transcript-windowing) owns the rendering contract. Compare the same session at limits 0, 100 and 25 using capture-time turn and element counts, mount/eviction costs and modal samples. No change to harness history loading. A single tool-heavy turn remains unbounded.

## Constraints and current contracts

Read [transcript interaction](../../features/references/transcript-interaction.md), [cards](../../features/references/transcript-cards.md), [card plugins](../../features/references/card-plugins.md), [pop-outs](../../features/references/pop-outs.md) and [syntax highlighting](../../features/references/syntax-highlighting.md).

Preserve selection/copy across turns, accessible reading order, keyboard focus/navigation, disclosure state, code actions, independent tool inspection and sticky queued turns. Determine current find behavior before choosing a strategy; if content becomes absent from DOM, do not silently break text search or invent a new find feature as an incidental optimization.

Estimated heights can cause jumps with variable Markdown, images, code, disclosures and native zoom. Existing follow/reader anchoring remains authoritative. CSS/engine support and behavior must be assessed per platform: macOS is first, Linux next, Windows only a possible future target.

Primary code anchors: `src/transcript-index.ts` (ownership) and `src/transcript-materialization.ts` (planning), `src/transcript-renderer.ts` (message registry and reconciliation), `src/transcript-media.ts` (rich output and deferred layout), `src/pi/transcript.css`, `src/pi/transcript-scroll.ts`, `src/pi/dom-card-renderer.ts` and session-view lifetime in `src/main.ts`.

## Regression risks and maintenance guardrails

- **Likely erosion:** new images, variable-height blocks, disclosures or sticky elements invalidate height/anchor assumptions. Repeated materialization can recreate cards, lose selection/focus and leak plugin resources; CSS containment can introduce platform-specific clipping or geometry behavior.
- **Reuse the boundary:** keep authoritative history separate from materialized DOM and use stable session/message/card identity plus the existing scroll owner. Define offscreen plugin/disclosure/inspection retention explicitly; do not equate DOM absence with semantic deletion.
- **Correctness traps:** preserve multi-turn selection/copy, accessible reading order, supported find behavior, code actions and keyboard focus. Invalidate height estimates on content/layout/zoom changes; keep capability fallbacks and verify actual webview behavior rather than assuming browser-engine parity.
- **Extend fixtures when changing:** block types, image loading, card lifecycle or transcript layout. Extend the long-history interactions below with representative content and repeated materialization/reset/disposal. Track mounted nodes, retained resources/memory and actual layout/paint savings; containment alone does not establish lower memory use. Native/platform acceptance remains separate.

## Validation target

Demonstrate a substantial layout/paint or memory reduction on a representative large-history fixture before accepting the added complexity. Compare equivalent visible content and interactions, not an empty transcript against a complete one.

Require long-distance scrolling, resize/zoom, images, multi-turn selection/copy, keyboard/accessibility, relevant find behavior, tool/plugin lifecycle, sticky queues, reset/removal and hidden-session reveal regressions. When authorized, run the required offline WebKit tests, then obtain packaged native scrolling/memory evidence. Do not claim Linux or Windows parity from macOS/browser fixtures.
