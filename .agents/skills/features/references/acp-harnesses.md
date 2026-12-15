# ACP infrastructure

ACP is a reusable wire transport and conversation adapter for curated harnesses. [Antigravity](antigravity.md) is the first product integration using it. ACP is neither a user-configurable executable profile nor a universal Nimrod backend protocol. Pi, Copilot and Codex retain their own transports and lifecycle semantics.

## Boundaries and code map

- `src/acp/connection.ts` wraps ordered bidirectional JSON-RPC. Handlers begin in wire order while waiting/replying is async. Duplicate IDs or malformed records fail closed. Explicit rejection differs from uncertain delivery; nothing is retried automatically.
- `src/acp/client.ts` implements the ACP v1 subset used by the app: initialization, one new or loaded conversation per connection, list on an unattached connection, text and negotiated image prompts, cancellation, permission replies and advertised configuration. Pre-new buffering is limited to 128 updates or 16 MiB. Known-identity replay reduces directly. Startup/configuration operations have deadlines; prompts finish at turn completion with no acceptance deadline.
- `src/acp/session.ts`, `tool-state.ts`, and `card-plugins.ts` project ACP messages, tools and configuration into the shared conversation view. They preserve literal native details and apply tool patches in arrival order. Permissions offer the agent's exact choices and never default to approval. Stop and disconnect abort pending decisions; background requests do not steal focus or navigate. Filesystem, terminal, authentication and URL elicitation services are not advertised. Concrete adapters can opt into form questions and concurrent-prompt steering. Other ACP adapters remain idle-only. No synthetic queues.
- `src/acp/integration.ts` owns the common session adapter and implements Nimrod's lifecycle, conversation and presentation ports. A concrete harness supplies its transport, readiness, identity namespace, close/naming/deletion policies and optional saved-session contract (exact-load validation and independent retention). Without that contract drafts and session identity are runtime-only. `catalog.ts` owns the independent listing connection, not interpretation of its entries. `window-owner.ts` shares a single startup cleanup barrier per registry host. `permissions.ts` maps offered decisions to the shared retained Permission picker. Retention and discoverability are evidence from the harness, not inferred from receiving a runtime ID.
- `src-tauri/src/acp.rs` owns stdio framing, the named-operation allowlist, canonical cwd validation, and window/token-scoped cleanup. `src-tauri/src/antigravity.rs` constructs the fixed `agy acp` command; the former arbitrary executable/args/env command and ACP deletion operation are removed. Stdin is bounded by a 5s write deadline; stdout/stderr drain independently. Teardown closes stdin, gives the owned process a brief exit grace period, then signals only the owned child if needed. No OS-wide process scans.

Generic ACP profile factories, creation/options actions and legacy saved identities are not registered. Old layout records are ignored; old draft files and agent-owned history are neither migrated nor deleted. The only ACP-backed product session actions come from a registered harness. Add another concrete adapter only when its lifecycle and project/history semantics are known; don't reintroduce a catch-all profile or speculate about common history behavior.

## Reasoning stream boundaries

Only the current live ACP thought group is streaming. A new transcript row (including a newly seen tool), prompt completion, or disconnect settles it in the same snapshot. A patch to an existing tool row does not split a thought or restart its indicator. History replay and idle chunks are not presented as live. `test/acp-session.test.ts` covers tool and prose boundaries, interleaved tool patches, and turn settlement.

## Regression coverage

Protocol, conversation, permission and native ownership fixtures remain. Antigravity-specific acceptance and fixtures are tracked in the [Antigravity reference](antigravity.md). Retain the shared [optimistic interaction policy](architecture.md#optimistic-interaction-policy) and [presentation regression guardrails](harness-presentation.md#regression-guardrails-and-evidence); never forge Pi events.

## Historical checkpoint

The retired ACP prototype used `feature/acp-foundation` in `.worktrees/acp-foundation/`. Its checkpoint `checkpoint/pre-acp-poc` points to `784e80f`; `a3e1919` is the merged isolated foundation. These are historical references, not instructions to reset, discard, or clean up worktrees.
