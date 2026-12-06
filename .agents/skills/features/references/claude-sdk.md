# Claude Code via the Agent SDK

`src/claude/integration.ts` registers saved/named/temporary creation. `claude/bridge.mjs` loads the pinned SDK from the user's install prefix and runs the unmodified installed CLI. No ACP translation, token extraction, auth-variable overrides, proprietary binary distribution, fallback session or automatic prompt replay. [User guide](../../../../docs/claude-code.md) owns installation and visible scope.

## Lifecycle

A native window/generation/token owns the bridge process group. Only the open operation starts a query. Independent catalog connections list, inspect metadata and delete without creating or resuming a session. `listSessions({dir,includeWorktrees:false})` and exact metadata ID/cwd checks exclude other projects. SDK metadata undefined can mean sidechain or missing summary: retention is unknown, not proved absent. Temporary retention is absent by construction. New saved query IDs use explicit SDK sessionId, temporary queries disable persistence, and resume uses only the requested ID. Draft scope uses the tagged ID; no proof of persistence is inferred. History projects native user, image, reasoning, text and tool blocks. Renaming reads back the title. Deletion review covers the SDK-local transcript plus its subagent transcript directory; an SDK partial failure must not trigger local cleanup or another deletion attempt. Close and Reload await owned process teardown. External writers are not fenced.

## Tools and controls

The SDK's default permission mode with user settings, no project settings opt-in and a canUseTool callback leaves native policy in charge. Session-bound decision UUIDs identify one callback; allow-once returns the original input, except AskUserQuestion answers merged into that request. Native abort retires the picker. Dismissal is not a reply. Status and MCP controls use live SDK reads; MCP reports exclude connection config/credentials. Reconnect rereads status. Models come from supportedModels; permission mode changes must return the actual mode. No bypass choice. Use the same image limits as other providers. No private settings writes or fabricated effective effort level.

## Steering and follow-ups

For CLI 2.1.296 or later reported by the SDK initialization response, Enter during work sends native priority `next`, and Option/Alt+Enter sends `later`. Older or unversioned executables keep idle-only input. Ordinary image blocks use the same input stream; no local prompt queue or interrupt-and-resend. Skill commands remain exclusive. Stop calls the SDK's `interrupt()`; it does not cancel messages the SDK already queued.

The bridge gives each input a UUID and associates it with the local submission ID. Stream and result attribution use the SDK's `user_message_uuid` / `user_message_uuids`, including merged inputs and later turns. It does not equate bridge enqueue acknowledgement with model receipt. Pending previews become actual local transcript rows on exact attribution; matching captions alone do not establish Claude delivery. When the result reports no remaining native queue but fails to identify a submitted message, report uncertain delivery, not rejection. Keep a bounded recent UUID window for late attribution across the result/input race. No automatic replay. See [verification](verification.md#claude-code-sdk) for native acceptance.

## Commands

| Catalog | Dispatch | Limits |
| --- | --- | --- |
| /context | getContextUsage(summary) | Local summary, no full category token-count calls |
| /usage | SDK 0.3.336 experimental usage report | Skip behavior scan, session estimate, not billed amount |
| Advertised custom skills | Normal streaming SDK input, result-confirmed command card | Require built-in markers, filter collisions and unsafe names, recheck supportedCommands immediately before dispatch; no busy steering |
| Other built-ins | Omitted | No TUI emulation, account administration, /clear or synthetic compaction |

Code map: `src-tauri/src/claude.rs` validates native requests; `src/claude/client.ts` owns response correlation; `catalog.ts` owns project history/deletion; `session.ts` binds lifecycle and view ports; `controls.ts` and `interactions.ts` own commands, configuration, MCP and decisions. Fixtures: `test/claude-bridge.test.mjs`, `test/claude-transcript.test.ts`. [Verification](verification.md#claude-code-sdk) owns acceptance gaps.
