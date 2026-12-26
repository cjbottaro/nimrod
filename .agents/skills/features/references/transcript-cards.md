# Transcript cards

**Status: implemented.** This reference owns current specifications and implementation details. [Verification status](verification.md) separates fixture evidence from native acceptance; [historical records](history/feature-records.md#transcript-cards) retain prior execution records.


## Specification and acceptance criteria

One mounted card per invocation survives placement/lifecycle updates, preserving manual disclosure, output reading position and connected indicator identity. Full raw content remains accessible without summary hover tooltips.

## Code map and invariants

- `src/pi/tool-call.ts`: common partial tool-call merge and standalone-envelope conversion. Both reducer and renderer parse standalone inputs through this model, so input previews match assistant-embedded cards. Lifecycle rank is running → finished → result; stale earlier-phase events cannot rewind status/output/errors. Complete late assistant arguments remain authoritative.
- `src/pi/conversation-index.ts`, `transcript-updates.ts`: session-local tool-location indexes, content-only dirty call IDs/row revisions and weak presentation caches. Normal tool-output publication/painting does not project or serialize historical/unrelated rows. Dirty and full rows share `tool-progress.ts::projectToolRow` for result-processing/interruption phases; only full projection inserts the parallel-tools overview. Full authoritative messages are lazy; structural/progress/history/queue changes, revision gaps, local optimistic operations and recovery retain full reconciliation. See [incremental rendering](../../performance-optimizations/references/incremental-transcript.md) for remaining array-copy/cumulative-protocol costs and regression fixtures.
- `src/pi/reducer.ts`: execution/result upserts and assistant-content reconciliation by `toolCallId`. Standalone `role: "tool"` messages remain a placement envelope, not a different card model. Missing assistant content stays standalone; matching start/delta/end/history content consumes only that ID's envelope. Repeated toolcall_start retains existing execution state.
- `src/transcript-renderer.ts`: per-view tool-node registry keyed `tool:<id>`, falling back to placement-scoped keys only for missing IDs. Creating from either envelope or assistant content reuses the same details node on placement changes; manual disclosure, disclosure timers, indicator identity and per-card output inspection survive. Clear registry on explicit session reset/dispose and prune removed cards after reconciliation. Never share this registry across sessions. Capture/restore output scroll per card, not per assistant article (an article can contain multiple tools).
- `src/pi/transcript-presentation.ts`: standalone tools have an accessible article label but no redundant visible `TOOL: …` prefix.
- `src/pi/tool-card.ts`: core incremental tool-card shell, indicator/ARIA, raw inputs and keyed output rendering. Per-shell `CardRendererController` routes creation and every patch through validated presentation; unsupported/failing renderers latch to raw fallback without resetting sibling shells. View removal/reset/disposal releases instances.
- `src/pi/card-renderer.ts`, `card-plugins/`: shared mounted DOM instance contract (with a pure-presentation adapter), per-built-in tool/reasoning/parallel implementations and explicitly trusted executable/optional declarative tool catalog. The standalone `src/card-plugin-api.ts` owns supported types; plugin callbacks receive immutable data snapshots. [Card plugins](card-plugins.md) owns matching, loading and API scope. Tool selection is fixed per mounted shell; missing/incompatible/failed explicit renderers use retained raw recovery. Executable trust removal blocks managed callbacks/actions and disposes to raw recovery on the next event/update; it is not a sandbox or a global-code undo operation. `tool-presentation.ts` remains a compatibility export.
- Edit sections are input-backed line-diff previews, not applied-file diffs. Their compact toolbar shows change counts, multi-edit position when needed, Wrap and Copy; unchanged lines remain context. Raw inputs follow the preview. Routine completed output remains in a closed Raw output disclosure; running/error/stopped output remains prominent. Generic cards retain their existing raw-input position; [Copilot inspection cards](card-plugins.md#copilot-inspection-cards) deliberately place core-owned Raw inputs after the result and retain original wrapped output in Raw output when presenting extracted native text. Raw inputs/Pi output remain readable. Plugins explicitly register keyed output viewports; core retains per-viewport inspection and lifecycle caps. Custom DOM also retains independent raw recovery when it omits raw sections.
- `bindCardValue` compares values at explicit synchronous commit points (including inside outer batches). Do not allocate a reactive memo per cheap field. Memoize expensive projections such as raw argument formatting at their source. Only commit the final accessible summary after plugin presentation. Preserve forced reapplication when mixed DOM plugins own the same slots. See `test/solid-transcript-cards.test.ts`.
- `src/pi/card-shell.ts`: disclosure and existing live-output scroll helpers, re-exported by `tool-card.ts` for compatibility. `createCardSummary` mounts one decorative, non-focusable inline SVG triangle outside plugin-owned content for tool, reasoning, parallel, shared Pi/Copilot skill and raw-input/output summaries, including plugin-labelled Script/Output disclosures. `setCardSummaryLabel` updates a separate text span without replacing the arrow when those labels change. `transcript.css` retains the 7px footprint, current-color fill, open-state rotation and question/answer alignment without a filled-square `clip-path`; lifecycle patches retain the arrow node. `test/card-disclosure-arrow.test.ts` covers shell adoption, raw recovery and retained identity; visual evidence is tracked in [verification](verification.md#evidence-boundaries).
- `src/pi/tool-disclosure.ts`: qualifying-update delay, minimum open dwell and manual-choice precedence.
- `src/pi/reasoning-card.ts`, `parallel-card.ts`: core shell/indicator/disclosure rendering around bundled presentation; view removal/reset/disposal releases instances. Reasoning retains unchanged Markdown nodes but replaces them when text changes; do not claim preservation of focused inner nodes across changed Markdown.
- Card summaries, indicators and previews have no `title` attributes: hovering does not show native tooltips, including after streaming/lifecycle updates.
- Preserve summary `aria-label` status descriptions, visible previews, raw inputs and expanded reasoning. Full content remains available by expanding the disclosure rather than hovering.
- Code Copy/Pop out button tooltips and status/composer controls are unaffected.
- Reuse the [shared spinner animation](sidebar-attention.md#row-time-and-state-presentation) for live indicators. Preserve connected spinner/disclosure nodes, manual toggle precedence, automatic disclosure timing and output scrolling; see [transcript interaction](transcript-interaction.md) and the disclosure contract below.

Each Pi built-in selects its own metadata-matched mounted plugin; [card plugins](card-plugins.md#built-in-tool-dogfooding) owns the IDs, matching and implementation map. Read summaries can show requested line ranges, and write bodies show literal input-backed **Requested content** alongside Pi output, not a claim of successful execution. File/search/list output remains literal. The shared generic fallback/override remains available for unknown/custom tools.

## Assistant image references

Antigravity can deliver generated images as ordinary Markdown links. The Lightning Skill Concept Art capture recorded text-only `agent_message_chunk` fragments assembling a `file://` JPG link under `~/.gemini/antigravity-cli/brain/<session UUID>/`; the completed `invoke_subagent` update had no output identifying that image. Do not infer a generated image from the tool name or prompt.

Across harnesses, the assistant Markdown renderer recognizes genuine sanitized link tokens with supported raster filename extensions (not raw HTML or Markdown image embeds). A local link is standalone only if it is the sole non-whitespace child of a paragraph or list item; if the paragraph is inside a list item, it must also be the item's only content. Standalone links show a preview (up to 560 × 360 CSS pixels); when it decodes, the original link is hidden unless focused, and a single top-level unordered bullet loses its marker and indent. Ordered and multi-item lists retain their structure. Other local links retain the text and add an inline thumbnail (up to 128 × 80 CSS pixels). Decoded transcript link previews add 4 CSS pixels of vertical padding on each edge so adjacent images do not touch. Image opener buttons remain keyboard-focusable but never draw a focus border around the thumbnail; restoring opener focus does not reveal the Copy overlay. Neither preview upscales a small image or changes the Markdown source. The native project resolver accepts directory aliases (such as `/home` and `/var/home`) by checking the canonical parent before resolving the file. Both the parent and resolved file must stay in the canonical project, and relative traversal is rejected. A concrete harness may supply its own artifact resolver; Antigravity requires its current session's artifact directory and native home/session containment. Missing, invalid, oversized and undecodable local images leave just the original link.

Remote image links get a Preview button. Only activation opens the shared viewer and starts a native fetch, using a separate concurrency limit and deadline. Requests use HTTP(S) default ports, no credentials, cookies, referrer, proxy or redirects; public DNS answers are checked and pinned for the connection. Both local and remote reads enforce raster signatures and size limits. Network and decode failures are shown in the viewer. No image bytes are persisted to history and remote URLs are never assigned to webview images.

Live updates retain previews by link occurrence in the affected block; hidden layout changes go through the existing transcript scroll owner. Removal/reset/disposal releases previews. Resume can restore a local preview if replay includes the link and the file remains available. Both link and tool previews use the viewport-fit modal variant. The shell hugs the image plus a small frame, centered and capped at 80% of the viewport height without cropping or upscaling. Tiny images leave enough room for the actions. Drag the title bar to move the dialog within the viewport; movement is clamped and not persisted. The image is not draggable or selectable. Copy and Close are labeled icon buttons inset at the upper-right of the title bar, revealed by pointer coordinates inside the panel (not native dialog backdrop hover), keyboard navigation to an action, or a touch-only pointer. The content receives initial focus without revealing the actions; Escape still dismisses. Decoded local-link and tool thumbnails show the same Copy icon in the upper-right on hover or keyboard-visible focus of the Copy button itself (always visible on non-hover devices). Pointer focus does not keep either overlay visible after hover ends. Its separate button does not open the viewer or toggle tool disclosure. Both thumbnail and viewer copy use the same decoded-image clipboard action. It uses the displayed frame’s natural pixel dimensions (up to 32 megapixels), PNG encoding and the project window’s native clipboard. The viewer’s action status acknowledges the write immediately and reports its outcome without dismissing the image. No new native read or remote fetch is needed.

## Assistant audio links

Ordinary Markdown links to MP3 or WAV in assistant replies get a fixed-size round Play/Pause icon button alongside the original link, across all harnesses. The shared assistant renderer marks and retains controls by link occurrence, just like image links; raw HTML, prose paths and links in tool or user Markdown do not mount players. Antigravity's session-artifact exception is image-specific.

`src/transcript-audio.ts` loads on explicit activation only. It shows a cancelable loading indicator immediately, uses a bundled webview audio element with a temporary Blob URL, and offers a second Play action when the webview requires fresh user activation after loading. Pause retains position; the next clip, session switch, or removal/reset/disposal releases the source and invalidates pending publication. Playback failures use the owning session's notice channel, without altering transcript content. Player state and bytes are never persisted.

The native audio command shares the project media resolver, byte limit (32 MiB), and bounded public fetch with transcript images. It validates RIFF/WAVE or MP3 signatures independently of remote Content-Type; decoding remains webview-owned. CSP only permits Blob URLs as media sources. The original link is always available, including for files outside the eligible scope.

## Image-view tool cards

Codex classifies completed native `imageView` items; Antigravity classifies completed native `read_file` results with its `Showing binary file of type image/…` marker. The adapters use the structured path field, not a path guessed from prose or commands. Unrecognized, in-progress and failed results retain their ordinary presentation. Both observed harnesses report paths, not image bytes, including Antigravity history replay.

`src/tool-image-preview.ts` mounts one thumbnail beneath the summary row per invocation/path, visible even when raw details are collapsed. The read starts when the thumbnail enters view. The image scales proportionally within 220 × 144 CSS pixels and shrinks further in narrow panes; small images are not enlarged. Decode-driven layout changes use the existing card scroll owner. Updates for the same path retain its node and source. A failed read or decode leaves a local broken-image placeholder, not a session notice. The shared viewer fits the entire image to the available window using the same loaded bytes. Card disposal disconnects observation, invalidates pending publication, dismisses the viewer and revokes its Blob URL. Raw details and the tool disclosure remain independent.

`src-tauri/src/tool_image_preview.rs` reads absolute local regular files from a project window, including paths outside the project and symlink targets. It does not accept URLs or expose an asset protocol. It limits concurrent reads and rejects non-PNG/JPEG/GIF/WebP signatures and files over 32 MiB; the webview decodes the raster. Bytes are not persisted or added to history. A preview reflects the file at read time, not a captured tool result. Native visual acceptance remains pending.

## Codex image generation

The Dec 24 capture contains native `imageGeneration` starts (`in_progress`, empty `result`) and completed items with base64 PNG `result` and `savedPath`. The Codex adapter retains one tool invocation, projects progress/failure/interruption, and excludes the image payload from text output while retaining metadata in **Raw output** and the native event in opt-in Transcript debug logs.

Completed successful items with inline bytes use the same retained thumbnail, viewer, Copy and scroll/disposal ownership as image-view cards. Inline bytes are decoded on intersection, limited to 32 MiB and accepted only with supported raster signatures. `savedPath` supplies the display name only. Resume uses the same projection if history includes bytes; metadata-only items show **Preview unavailable**. The installed 0.180.0 schema includes `thread/images/read` by thread/turn/item/index for deferred retrieval; that RPC is not used or runtime-verified. Antigravity generation retains assistant image-link previews; no tool-linked generation result is evidenced. Pi, Copilot and Claude Code supply no matching native Codex item and their tool presentation is unchanged.

## Codex web search

The Codex registration selects a mounted renderer by native `webSearch` tool
name; start/completion use the same shell and unknown action types keep literal
output. The December 7, 2026 app-server transcript capture showed a start with
empty query and null action/results, then a completion with `action.query` or
`action.queries`, a potentially lossy top-level query, and nullable result
metadata. A batch returned an empty array; other calls returned recurring URLs,
mixed snippets/view metadata, and a URL-less error record. The final answer had
ordinary links, not native cross-reference IDs.

`src/codex/web-search-card.ts` prefers the exact query/batch, keeps first-seen
HTTP(S) URL order, and groups repeat validated URLs without dropping query
strings/fragments. It shows named link rows, hostnames and snippets as literal
text, plus a count/note for records without usable links. No source attribution
to individual batch queries, generated citation indexes, remote images or
automatic network access. Explicit empty results differ from absent results
and a filter with no matches. The inset body uses conversation typography and
a readable maximum width. The five-row preview flows with the transcript;
**Show all** enables the normal cap on the retained output viewport. Local
filtering matches all entered words across title,
hostname and snippet. Filter and expanded-list state are invocation-local;
unchanged snapshots retain controls and rendered rows. The existing shell owns
disclosure/status, raw recovery, link routing and scroll intent.

The synthetic lifecycle and mixed-result fixtures in `test/codex-web-search-card.test.ts`
are modeled on those captures; they aren't native visual acceptance.

## Codex answer messages

Codex contributes read-only async question/answer disclosures through `ConversationInteraction.userText`; they remain native user messages rather than tool calls. The shared [card presentation contract](card-plugins.md#codex-async-questionanswer-messages) owns summary reuse with Copilot, retained disclosure/raw recovery and test boundaries.

## Customization request disclosures

[Customize Nimrod](customize-nimrod.md#versioned-user-message-envelope) owns its explicit versioned user-message format. The shared user-text boundary recognizes it before harness-specific user-text hooks, using the same lazy retained disclosure mechanics as skill bodies without impersonating a harness skill. Unknown/malformed customization envelopes retain literal full-text fallback; assistant turns and ordinary examples are unchanged.

## Skill disclosures

A locally accepted skill submission immediately inserts its final, collapsed
disclosure in the Transcript, without a pinned Command card or a new Send
scroll/recency effect. Opening it while instructions are pending shows a spinner.
The same summary and disclosure nodes stay mounted through handoff and body
updates; settled absence shows “Skill instructions unavailable” instead of a
spinner. Close/open state and summary focus are preserved. Correlate by native input identity or
explicit native prompt handoff, not by command text, generic assistant output or
enqueue acknowledgement. Reuse its user-turn key for the native body when
available. Before handoff, show failures on that row; silently withdrawn intents
remove it. If the command returns a report rather than starting a turn, the
report replaces the preview. After handoff, normal turn lifecycle owns outcomes.
This is scoped to skills, not other slash commands.

`src/skill-invocation.ts` owns the shared presentation-only `SkillInvocation`
interface, `skillUserText` adapter and lazy disclosure renderer. Pi and Copilot
supply their own parsers in `src/{pi,copilot}/skill-invocation.ts` through their
existing `ConversationInteraction.userText` contributions. [Claude Code](claude-sdk.md#commands)
supplies the exact submitted command or saved command header and recovers its
correlated native expansion separately. Pi, Copilot and Claude use the shared
disclosure and no pending Command card for skills. Codex has a skill catalog
report, not invocable slash skills; Antigravity's ACP catalog does not identify
invocable skills. Do not invent disclosures for either.

The summary shows the invocation, including literal arguments on the same line
when they fit. Use the submitted spelling when the integration retains it;
otherwise reconstruct from native history (`/skill:name` for Pi, `/name` for
Copilot). The skill body starts collapsed and renders Markdown only when opened.
Copilot's injected preamble, base directory and related-file listing remain
inside the body. No empty argument section is added. Canonical expanded prompts
and harness history are unchanged; assistant/example text is not reclassified.

Pi recognizes its complete native `<skill>` block. Copilot recognizes the
anchored explicit-invocation preamble plus base-directory envelope, accepts a
matching optional `<skill-context>` wrapper, and splits the final literal
`\n\nARGUMENTS: ` suffix supplied by the runtime. Unknown
formats fall back to ordinary Markdown, not guessed skill contents or file reads.
The format is a presentation compatibility boundary, not a supported invocation
API. Keep the shared disclosure when the expansion is unavailable; show the
unavailable state instead of guessing its body. [Copilot commands](copilot-commands.md) and [Claude SDK](claude-sdk.md#commands) own their native handoff and history mappings.

Unchanged source text reuses its mounted node before parsing, and unchanged
presentation fields retain rendered Markdown. Disclosure state survives routine
full/dirty snapshots and hidden-session catch-up via the existing expanded map
and previous-node path. No new scroll/focus owner, asynchronous renderer or
history scan is introduced. Source caches are weak and cannot retain removed
turns. Skill bodies use the same safe Markdown renderer as other user content;
labels and Pi locations remain literal text.

Fixtures: `test/skill-invocation.test.ts`, `test/copilot-skill-invocation.test.ts`,
`test/conversation-view.test.ts` and `test/copilot-commands.test.ts` cover the
parsers, lazy/no-op work, string/block turns, visible/absent arguments, disclosure
identity, hidden catch-up, echo adoption, duplicate removal and unknown delivery.
Execution/native evidence is recorded in [verification](verification.md#skill-disclosures).

## Activity cards

`src/transcript-materialization.ts` retains ordered message references only for the projected window. Compute Activity groups and their summaries before constructing DOM, and pass only disclosed rows to the ordinary patch/mount/prune lifecycle. Dirty updates patch cached values and logical group status even when children are absent. A disclosure change uses the branch index to reconcile only entering, leaving and explicitly dirty rows; chronological reordering belongs to structural paints. No history read or unrelated Markdown re-render. Batch Codemode progress invalidations once per affected parent. Native toggles pass through the same guarded rendering boundary as snapshots. While parked, coalesce disclosure intent and apply it after pending state on resume, even without a snapshot. Failure or retirement releases plugin work immediately; raw fallback must not retry a failed immutable conversion. On collapse dispose children and drop nodes; retain keyed disclosure choices and lightweight output offsets, never renderer instances in inspection memory. Codemode parents continue counting deferred live/recorded children; missing parents leave children in normal flow. Repeated disclosure, dirty settlement, focus/selection, nested calls, output recovery and hidden-session catch-up need independent coverage. See [plugin lifetimes](card-plugins.md#disclosure-lifetime).

`src/transcript-activity.ts` groups adjacent top-level tool rows and non-empty single-block reasoning rows into Activity cards in the shared mounted transcript. The original order and individual disclosures remain intact. Response text (including progress updates), user turns, other chronological standalone cards and changes in origin separate runs. Empty assistant envelopes and the temporary parallel-tools overview do not split runs. Existing nested groups and bottom-sticky operations retain their own placement; Claude subagent report cards and Copilot question/plan-review cards stay outside the disclosure. A singleton keeps its existing card without a group wrapper.

A group opens for observed running calls or newly presented activity at the busy transcript tail, even if the calls finished before paint. The live transcript tail stays open across gaps while the harness is busy; when the run is no longer at the tail or the turn settles, the group collapses once no call is running. Previously rendered groups do not reopen on a busy-state change alone. Manual choices win; keyboard focus, text selection, manually expanded children and a reader's viewport can preserve an open group after settlement. Group summaries use the tool-card status indicator (spinner throughout the live run, then a failed, stopped or succeeded dot). The group summary starts directly with tool-call and reasoning-step counts as applicable; tool-only groups also list distinct tool names in first-seen order. Summaries wrap to the available width. Visible failed/stopped call counts and a text alternative convey status without relying on color or exposing raw arguments.

The view composes wrappers at structural placement, keeping registered invocation and reasoning nodes and existing transcript follow/inspection owners. Dirty paints update only affected groups, or the live tail on a busy-state transition; changed row eligibility (e.g. the first visible reasoning delta) requests structural reconciliation. Hidden views use normal catch-up, with no group timers or history changes. Mounted-view fixtures cover mixed ordering, reasoning deltas, singleton promotion, visible boundaries, manual/focused disclosure and hidden dirty catch-up. Native scroll and layout are not verified.

## Pi codemode groups

Pi's explicit `parentToolCallId` survives execution updates, standalone/assistant adoption and full/dirty projection. `CodemodeGroups` in `src/pi/codemode-groups.ts` composes child articles beneath a root Pi codemode shell without rewriting canonical history or inventing a shared harness protocol. Unavailable parents leave children in normal flow; tool IDs retain the same mounted shells, disclosure owners and output viewports. Nested execution events stay in progress/interruption tracking but are excluded from peer parallel-tools overviews and result-processing overlays.

The summary shows completed/discovered `n/m calls` plus a native progress element while the parent executes, then a settled call count. The denominator is dynamic, not a prediction; n/n does not settle the parent. Child failures remain visible even when the script succeeds. Parent processing indicators remain harness-owned, independently of the execution-only progress bar. Existing disclosure timing/manual precedence is unchanged.

Full/structural paints alone reconcile child placement, recorded-call fallback and pruning. Output-only paints update the affected child and its own parent's small metadata aggregate, not historical rows or sibling renderers/viewports. `tool-card.ts` and `card-shell.ts` scope output selection to the owning shell, never nested children. Reset/disposal clears composition maps. Hidden/coalesced/revision-gap updates use existing delivery and full-recovery paths.

Pi `nestedCalls` on saved tool results is retained immutably. It is a bounded record of names, inputs, status and optional error, **not child output**. Missing live children use the same `renderToolCard` callback, call-ID registry, renderer selection/personal overrides, themed status indicators and disclosure owner as live calls. Retained inputs and actual error text can supply previews/details; missing inputs/results stay absent with no placeholder prose or fabricated result bodies. Saved records are presentation-only and never enter canonical messages or live membership. Unchanged record identity skips renderer updates; a subsequent live row adopts the same shell before fallback bookkeeping is removed, and normal registry pruning/reset/disposal releases saved instances. Incomplete records show a lower-bound `+` count and a note. Real live children win over matching saved entries. No ID-prefix parsing or script-source inference.

The `nimrod.codemode` plugin uses shared public `inputDisclosure` and `outputDisclosure` presentation fields for **Script** / **Output**; unknown/extra input fields retain the full Raw inputs shape. External overrides retain normal raw recovery and core-owned grouping. The [plugin contract](card-plugins.md) owns component details; [verification](verification.md#pi-codemode-groups) owns evidence.

## Completed Copilot questions

[Question/answer cards](card-plugins.md#copilot-questionanswer-cards) specialize successful, recognized `ask_user` results inside the existing mounted SDK adapter. The closed summary shows an outline speech-bubble icon, question and inset literal answer with a theme-accent line; options/raw recovery stay behind the ordinary disclosure. This read-only historical card is separate from the SDK Question picker/modal. Pending/error/cancelled/interrupted/unknown results remain generic. The shared public question/reply presentation preserves mounted shell/indicator/disclosure/output identity and core scroll/focus ownership; fixture/native evidence is tracked in the linked specification.

## Empty assistant envelopes

`src/pi/transcript-presentation.ts::isEmptyAssistantMessage` identifies assistant rows containing only absent/empty/whitespace text or reasoning. The shared mounted renderer keeps their keyed articles but sets `hidden` on creation and every patch; `.message[hidden]` removes their accent line, padding and margins from layout. This handles Copilot tool-only assistant envelopes without deleting harness messages, losing final-event identity or interfering with separately keyed tool cards. Later nonempty content reveals the same article; authoritative empty content hides it again. Tool/image/raw/unknown blocks, error messages and non-assistant roles remain visible. No global spacing, tool grouping, reasoning summary formatting or SDK event semantics change.

Visibility is computed only for changed rows through the existing full/dirty render path, including hidden-session catch-up; no extra history scan, projection cache or scroll owner. `test/transcript-presentation.test.ts` and `test/conversation-view.test.ts` add classification, retained-article/tool-disclosure identity, incremental/full and hidden-catch-up fixtures. Native layout acceptance remains pending. The earlier tool-only trace omitted ordinary assistant events, so it cannot establish the cause of those exact gaps. Use [transcript debug logs](transcript-logs.md) for future diagnoses; logging cannot backfill that trace.

## SDK observed-payload follow-up

[Observed SDK cards](card-plugins.md#observed-sdk-tool-payloads) owns native error, GitHub MCP, skill and compact permission presentation. SDK input deltas now reuse the eventual execution row; the mounted adapter remains source-compatible while late name/category/MCP metadata changes its content. Authoritative execution/terminal arguments outrank generation fragments, and late starts cannot restart completed cards. Input-only generation does not qualify for auto-open and is stopped on turn finalization. Pi semantics, external renderer selection, one-shell identity and scroll/focus owners remain unchanged. Native card acceptance remains separate.

## Mermaid diagrams

Only complete `mermaid` fences in assistant response text get enhanced in the mounted transcript. The shared Markdown sanitizer identifies genuine fenced tokens; user turns, reasoning, tool output and response Pop-outs retain their normal Markdown behavior. The renderer loads Mermaid lazily, serializes render jobs, reuses unchanged fenced blocks and defers mounting in a hidden session until activation. Diagram layout goes through the existing transcript scroll owner. Keep Code Copy/Pop out and the Diagram source disclosure backed by the original text. Invalid, oversized or unsupported input stays as ordinary code. Rendering does not rely on or change harness history.

Use a strict Mermaid configuration, disable HTML labels and reject per-diagram configuration and asset declarations. Never insert generated markup into the transcript or bind Mermaid handlers: decode a sanitized SVG as an image. Do not relax Markdown sanitization or CSP to support diagrams.

Guidance is automatic and independent of rendering. `HarnessRegistry.create` consults the required `HarnessProject.displayGuidance` capability: new sessions only, new and resumed sessions, or unsupported. Pi loads its `before_agent_start` extension on new and resumed process launches; Copilot uses SDK `systemMessage` in append mode on `createSession` and `resumeSession`. Reload inherits those exact-identity connection paths. Codex appends to effective developer instructions for `thread/start` after a project-scoped `config/read`. The native daemon transport exposes only that config field; a rejected or unrecognized config read leaves existing instructions alone. Codex does not change instructions on `thread/resume`: although its schema accepts `developerInstructions`, warm Resume reuses the loaded thread’s configuration ([protocol evidence](../../codex-integration/references/protocol-evidence.md#distrobox-cwd-filter-disagreement-01690)). Never rewrite sends or synthesize a user turn. See [verification](verification.md#mermaid-diagrams) for acceptance coverage.

## Web Markdown sections

[Copilot web cards](card-plugins.md#copilot-web-cards) dogfood shared Markdown sections for search answers/sources and known fetched pages. Optional API-v2 `CardSection.webLinks`/`baseUrl` constrain links to HTTP(S) and resolve them against the page rather than project files, without changing default Pi/local Markdown. Opt-in web Markdown uses regular text typography and existing keyed viewports/caps; link policy joins text/format in update invalidation. Original flattened output remains in Raw output when transformed. Native schema/citation/redirect/partial/error parsing and compact fetch permissions are owned by the plugin reference. Native/platform acceptance remains pending.

## Console-style command output

- Map native tool semantics in the integration and reuse shared card components rather than implementing parallel disclosure, state, input or output layouts. Apply the same renderer to live and replayed calls. As argument fragments arrive, patch the invocation's existing tool ID and let authoritative inputs win; never infer arguments the runtime didn't supply.
- Public `shellPresentation` owns the shared shell layout for Claude Bash, Pi Bash aliases (including `functions.bash`), native Codex `commandExecution`, explicit ACP `execute` categories and [Copilot running-command cards](card-plugins.md#copilot-running-command-cards). The summary shows the first nonblank command line and an ellipsis when more lines follow; Raw inputs retains the full command unchanged. One keyed main output viewport soft-wraps at character boundaries with preserved whitespace/indentation and no visible section heading; the accessible label remains. Core-owned Raw inputs and exact Raw output follow it, initially closed, from the first nonempty output. Both disclosures and the viewport retain identity/focus/independent reader intent through lifecycle changes. Generic/non-shell cards and raw viewports stay literal/unwrapped.
- When both `execution` and `result` sections are supplied to this presentation component, `result` is the authoritative current snapshot; the prior execution section is kept in core Raw output, not duplicated in the primary body. Public `consoleOutputSuffix(live, final)` matches literal or SGR-only cumulative prefixes so a colorless final extension can retain live colors; unsupported cursor/progress rewrites and unrelated/replacement/truncated final snapshots do not match and remain authoritative. Matching runs only when both inputs are nonempty, never scanning growing live-only output. This is presentation composition, not a harness event protocol. Copilot still owns its native final-preview/footer/metadata/error interpretation; Pi/ACP/Codex do not inherit that parser. Codex alone supplies its confirmed nonzero integer exit code from the native command item; Pi output already contains its native diagnostic text and ACP receives no invented exit code.
- `shellPresentation` uses the public `CardSection.hideLabel`/`wrap` and `CardPresentation.rawInputsPlacement`/`rawOutputDisclosure` options. Its default format is `console`; optional `format:'text'` retains literal native error messages (used by Copilot). Other tools may explicitly request console sections without adopting shell layout. No private renderer, host harness branch, new transcript/scroll owner, timer, history walk, process capability or background parsing is introduced. Unit parity, public external-helper and offline browser fixtures are mapped in [verification](verification.md#shared-shell-card-layout).
- `src/pi/console-output.ts` interprets SGR standard/bright/256/RGB foreground/background, bold/dim/italic/underline/strike/inverse/conceal and resets; CR/CRLF, backspace, eight-column tabs, CSI erase-line (`K`), relative cursor movement (`A/B/C/D`) and absolute column (`G`/backtick). Vertical movement is constrained to existing log lines; horizontal control positioning is capped at 16,384 to bound synthetic padding, not source text.
- OSC/DCS/control strings and unsupported modes/commands are consumed without title, clipboard, link, navigation or other side effects. Incomplete escapes carry across cumulative snapshots; no source HTML is parsed. This is not a PTY/full-screen emulator: alternate screens, erase-screen, absolute row positioning, terminal resizing and precise wide/combining glyph cursor geometry are out of scope. Pi output/truncation remains authoritative.
- Cumulative append snapshots consume only the suffix, preserving parser/style state. `output-source.ts` creates source tokens at card rendering, without reducer/envelope propagation or backward snapshot links; rendering validates only coalesced endpoints and shares the prefix comparison with raw recovery. Intermediate unpainted chunks do not trigger prefix scans; untracked snapshots validate conservatively. Replacement/truncated/final snapshots that are not extensions reset the parser and rebuild content inside the same viewport. Unchanged snapshots do no console DOM work. Control-free logs append to retained text nodes and scan only new bytes for controls. ANSI line appends retain text/style runs; cursor overwrite/erase rebuilds affected line children, preserving unaffected lines. A first transition from literal logs to control interpretation replays prior source once. Format switches release cached parsers.
- Existing `DomCardController` keyed viewport and outer transcript/card scroll owners remain authoritative. No timers, asynchronous rendering, focus changes, output-cap changes or hidden-view bypass. Rendered colors use managed theme terminal variables; missing colors use renderer fallbacks, so theme switches do not require output replay.
- Pure presentation adapters and core fallback reuse registered outputs and cached source/format information, so `syncRawRecovery` does not read accumulated Bash DOM `textContent`. Arbitrary mounted DOM plugins retain compatibility inspection even when using `renderPresentation`; source metadata is not proof that later synchronous customization left literal content intact. When rendering changes the bytes (or managed nonliteral coverage is not established), the existing independent Raw output disclosure retains unmodified execution/result strings and appends literal suffixes. Raw recovery is latched per mounted invocation once needed: later literal or empty replacement snapshots never hide its disclosure, including on completion. Its keyed sections still reconcile against the latest exact output, removing stale content; literal-only calls do not add a duplicate disclosure unless the presentation explicitly requests it (the shared shell layout does). Disclosure identity/open state survives updates. Unchanged arguments/raw inputs are not reserialized or replaced. Plain managed text uses the same append helper; Markdown/diff parsing semantics remain unchanged.
- Added fixtures: `test/console-output.test.ts` covers parsing, split escapes/Unicode, replacement snapshots, safe literal markup/control strings, theme-variable styles, untouched line identity, no-op updates, format switches and live/final card identity/focus/inspection/raw recovery. `test/browser/console-output.spec.ts` covers real-layout independent inspection, final caps, styled text and exact recovery; hidden-session fixtures now include colored output. These fixtures do not establish native/platform acceptance.

## Disclosure specification and acceptance criteria

- Generation, execution output, final result and result processing are distinct states; late earlier-phase updates must not rewind completion. A tool-result content update preserves the current thinking overlay until progress ends it; late content preserves the stopped overlay after interruption. Both incremental and full rendering apply this same policy.
- Cards start closed. Only sustained nonempty execution output qualifies for auto-open after `TOOL_AUTO_DISCLOSURE_MS` (500ms); a final result alone never qualifies.
- Manual open/close choices override automatic lifecycle disclosure. Auto-open has a 500ms minimum visible dwell; preserve the scheduler rather than replacing it with result-driven opening. Hidden-session presentation pauses remaining qualifying delay and dwell without toggling stale cards. Catch-up supplies the latest lifecycle before timers resume; unseen still-running output starts its delay on reveal, while work that starts/finishes entirely hidden never opens from its final result. Existing manual disclosure/card identity survives switching.
- Live/final output viewports retain their eight-line/sixteen-line visual caps; these limit viewport height, not source content. Full raw inputs/results remain readable.
- Placement changes must reuse one call-ID-keyed mounted shell, preserving connected indicators, disclosure timers and independently inspected output offsets.
- Safe Markdown/code rendering, accessibility, Copy/Pop out and summary tooltip policy remain unchanged.

## Tests and remaining acceptance

`test/copilot-sdk-presentation.test.ts` adds an offline SDK-event → mounted-card regression for alternating ANSI/plain replacement snapshots and completion, retaining raw disclosure visibility, open state, focus, inspection offset and primary viewport/indicator identity. `test/dom-card-renderer.test.ts` also covers changing custom-plugin coverage and empty replacements without stale recovery content. Native flicker/scroll acceptance remains pending.

`test/transcript-updates.test.ts` and `test/native-view.test.ts` add full-versus-incremental lifecycle comparisons for standalone/embedded rows, coalesced/hidden/gapped delivery and retained phase indicators/output caps. `test/dom-card-renderer.test.ts` adds exact raw recovery after custom plugins overwrite helper-rendered output in the same or a later update.

`test/tool-call.test.ts`, `test/tool-input-lifecycle.test.ts`, `test/native-view.test.ts` and `test/transcript-presentation.test.ts` cover both source orders, results-first history, missing assistant content, duplicate updates, late assistant input precedence, stable DOM identity during placement changes, manual disclosure, session reset and independently preserved multi-tool output inspection. `test/tool-card.test.ts` and `test/reasoning-card.test.ts` assert absence of tooltip attributes on initial rendering and updates while retaining accessible status labels. These DOM tests do not establish native hover acceptance; validate the packaged app visually without launching or interrupting the user's window automatically.
