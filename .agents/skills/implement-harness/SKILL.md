---
name: implement-harness
description: Implement a new Nimrod harness end to end, or close parity gaps in an existing harness. Audit every registration, project, session and user-facing feature against the selected runtime; implement every supported path, document evidence-backed upstream limits, and do not stop at a working chat loop.
---

# Implement a Nimrod harness

Start from the harness named by the user. Invoke the Pi project skill with `/skill:implement-harness <harness>`, or request the work in plain language. Treat the request as one continuous task, not a series of proposals or MVP milestones.

## Establish the contract and evidence

1. Follow [AGENTS.md](../../../AGENTS.md): worktree, local-only scope, validation and merge rules. Read [README](../../../README.md), [architecture](../features/references/architecture.md), the [features index](../features/SKILL.md), and [consumer interfaces](../features/references/consumer-interfaces.md#integration-completion-bar). Load the relevant feature references and [UI vocabulary](../nimrod-ui-vocabulary/SKILL.md).
2. Inventory every slot of [`HarnessRegistration`, `HarnessProject`, and `HarnessSession`](../../../src/harness-contract.ts), including nested ports. These are the required application contracts, not a shared wire protocol. Filling typed slots is necessary, not sufficient: audit each behavior under the port and the actual mounted consumer it reaches.
3. Identify supported releases, installation/authentication, and candidate public interfaces (ACP, SDK, app-server, CLI, etc.). Compare them against the inventory before choosing. Prefer the route with the best supported coverage and clean ownership; combine narrow, officially supported surfaces when justified (for example, a dedicated CLI catalog or exact-ID cleaner). Do not infer an SDK limitation from an ACP omission, a sample, a different integration, or an older version. Do not use private storage scraping, undocumented wire calls, or UI automation to manufacture parity.
4. Inspect exact-version schemas, methods, events and docs; compare local implementation or installed runtime metadata when available. Record version gates, negotiation, delivery semantics and missing or ambiguous evidence. Runtime absence or lack of permission to do a live check is a **verification gap**, not proof of upstream absence.

5. Establish the [SDK packaging contract](../features/references/build-cache.md#harness-sdk-packaging) before implementing: separate user-installed executables/auth from SDK dependencies, pin and stage the SDK through normal setup/build, inspect exact-version redistribution terms, and document any proposed exception up front. Use Copilot as the baseline for SDK-based harnesses, not as precedent to ship a vendor CLI.

## Build the parity inventory

Use the current source and feature index as the source of truth; the following are prompts, not a fixed ceiling. Split each group into independently verifiable rows. Compare with the strongest established Nimrod integration **for that behavior**, not just the one that uses the same transport.

- **Registration and availability:** executable/runtime discovery, settings and overrides, registration/actions/keybindings, native resource packaging, startup and error guidance, platform scope.
- **Identity and lifecycle:** new/named/temporary modes, unsaved versus saved history, project discovery without opening a conversation, explicit Resume, restart/Reload, rename, Close, safe reviewed Delete, exact targeting, connection ownership and teardown, draft isolation and recovery.
- **Input and delivery:** idle Send, busy **steer and queue separately**, image-only and captioned input for every supported delivery mode, local paste/preview independent of steering, keyboard hints, Stop, pending receipts and authoritative reconciliation. Examine priority/next-message APIs, not just the default prompt method. E.g. Claude Code's Agent SDK accepted `next` and `later` on its existing input stream; an adapter's one-active-request assumption was not a native limit.
- **Transcript and Status area:** ordered text/reasoning/tools/patches/subagents as available, native card mapping, image and history replay, pending/terminal/failed states, activity/attention, usage/context, reference features, diagnostics. Verify [shared tool-card presentation](../features/references/transcript-cards.md#console-style-command-output) in the actual renderer (including multiline shell input, raw recovery and live-to-final identity), and [skill turn placement](../features/references/transcript-cards.md#skill-disclosures) before a prompted turn finishes. Neither transport choice nor native event shape justifies a bespoke transcript layout.
- **Controls and decisions:** model/thinking/mode/permission/context controls, approvals/questions/other blocking decisions and dismissal/reopen lifecycle, MCP inventory/control, native commands/skills, input and result semantics, command palette/keyboard routes and guidance hooks.

Persist the checklist as a **capability matrix** in the harness's canonical internal reference. Use an existing owner when present (for example [Claude SDK](../features/references/claude-sdk.md) or [Codex integration](../codex-integration/SKILL.md)); otherwise create a harness-specific feature reference and link it in the features index. Do not create a parallel global register. For each row record:

| Port / visible behavior | Native path, evidence and version | Disposition | Consumer / regression fixture |
| --- | --- | --- | --- |
| Specific operation, including meaningful variants | Method, events, capability or upstream constraint, with link or probe | Implemented, upstream-limited, not applicable, or blocked | Actual entry point and fixture, or exact blocker |

An honest absent/unsupported value is valid only for a contract that permits it and a documented limitation. Required behavior is not satisfied by a no-op or “unsupported” shim. If the upstream cannot meet a mandatory contract, preserve the contract and report the conflict; do not register a fake implementation. Lack of implementation time, a generic default, or an untested hypothesis is not an upstream limitation.

## Shared presentation and performance

Follow the [unified extension direction](../features/references/unified-extensions.md#dogfooding-is-a-release-criterion) for bundled card content. Map native payloads in the adapter; do not add a private presentation API or a harness-specific extension loader. Until migration, use the [current card contract](../features/references/card-plugins.md).

Read [Solid ownership](../features/references/solid-frontend.md) and the [project coordinator map](../features/references/projects-and-sessions.md#code-map). Wire the registration through the existing consumers, including `src/app/`. Keep transport, reducers, persistence and native lifetimes independent of Solid. Bind presentation to the mounted owner, use stable keys and retire listeners, timers and late continuations with their surface.

Include these checks in the capability matrix and completion review:

- **Transcript:** preserve ordered semantic events and point-in-time history. Publish base/revision and exact changed rows for continuous updates; `[]` is metadata only. Fall back to full reconciliation on insertions, changed grouping/identity, gaps or uncertainty. Demonstrate [no unrelated history work](../performance-optimizations/references/incremental-transcript.md) with a long-history fixture, and compare with forced-full output.
- **Visibility:** keep reducing events while hidden without painting. Assert [synchronous catch-up](../performance-optimizations/references/hidden-session-painting.md) before focus restoration, preserving disclosures, draft, selection and independent scroll intent.
- **Status and sidebar:** retain unchanged [control, metric, queue and operation projections](../features/references/harness-presentation.md#status-area-interface). Supply narrow live connection/activity facts for [row updates](../performance-optimizations/references/change-driven-sidebar.md); verify unchanged deltas avoid list geometry while membership, notices and action eligibility still react.
- **Commands:** follow the [catalog contract](../features/references/session-commands.md#contract). Keep metadata stable per revision, fence replacement owners and revalidate invocation live. Exercise hidden refreshes, changed choices and reconnects without stale acceptance.

Use deterministic work and behavior assertions, not timing alone. Authoring fixtures does not authorize running extra gates or establish native acceptance.

## Implement and verify end to end

- Work through the matrix in the same task. Implement every supported path through the registered adapter, native boundary, ownership/identity layer, shared consumer and relevant UI. Preserve concrete native semantics; reuse the existing shared mechanisms without backend branches in shared consumers. Do not fake success, fabricate native history or queue semantics, or emulate steering with Stop-then-Send. Validate any supported native alternative before declaring a gap.
- Reuse optimistic Send, stable transcript identities, focus/scroll, draft durability and error ownership. Cover lifecycle races, streamed results, availability and version changes, failure/uncertainty without replay, teardown, and native event correlation. Add fixtures for both allowed and unavailable paths, including same-caption/overlapping delivery when applicable. Exercise the actual shared consumers, not just detached adapter methods or schema conformance.
- Reaudit every matrix row against the final diff, including the native/resource and live UI routes. Search the new integration for stubs, unconditional empty results, temporary defaults and loading/readiness gates. Account for each occurrence in the matrix or fix it. Run requested offline validation and the mandatory post-merge `mise run check`. The explicit project skill invocation requests offline `mise run test` and prescribed scrolling validation; other entry points follow normal authorization. Do not use paid/model requests, mutate user sessions, build/package, launch the app, or push without separate authorization.
- Write user-facing behavior and material limits in the harness's guide; update discovery links and changelog as needed. Store executed results and pending native/platform acceptance in [verification](../features/references/verification.md), not as claims in the feature matrix.

## Completion gate

Review the [presentation and performance matrix](#shared-presentation-and-performance) against the actual mounted consumers, including hidden delivery and reconnect. Report missing evidence explicitly.

For an SDK-backed harness, account for clean checkout setup, packaged resource resolution independent of user-installed SDKs, covered platform paths, and artifact checks for required files and excluded vendor CLIs. Record missing build/native evidence without performing unauthorized builds, and surface unresolved redistribution rights as release blockers.

Do not send a “done” handoff while a supported row is missing, a required consumer is unconnected, a placeholder remains, or requested verification has fixable failures. Keep implementing and resolving gaps in the same run. Ask only when a real external blocker needs a decision, access or authorization; continue all independent work first.

Report completed supported scope, the remaining evidence-backed upstream limits, any blocked implementation separately, and exactly what was verified versus what still needs live/native acceptance. Do not call blocked or unverified work “100% complete.” One-shot means no avoidable gaps or rounds of rediscovery, not claiming upstream functionality or native acceptance that does not exist.
