# Claude Code via the Agent SDK

`src/claude/integration.ts` registers saved/named/temporary creation. `claude/bridge.mjs` loads the pinned SDK staged beside it by the build and runs the unmodified installed CLI. No ACP translation, token extraction, auth-variable overrides, proprietary binary distribution, fallback session or automatic prompt replay. [User guide](../../../../docs/claude-code.md) owns installation and visible scope.

The [SDK packaging policy](build-cache.md#harness-sdk-packaging) applies. The pinned
[upstream README](https://unpkg.com/@anthropic-ai/claude-agent-sdk@0.3.336/README.md)
documents bundling and notes that the root entry inlines its peers.
`scripts/prepare-claude.mjs` stages the package's JS and metadata, not its optional
native runtime packages. The bridge and native discovery use the same
resource-relative package in development and packaged apps.

**Public redistribution blocker:** the [pinned license notice](https://unpkg.com/@anthropic-ai/claude-agent-sdk@0.3.336/LICENSE.md)
is all-rights-reserved and points to Anthropic's legal agreements. The bundling
example is technical guidance, not an express redistribution grant. Confirm
permission covering this artifact before any public release containing the SDK.

## Capability matrix

Evidence: [pinned SDK 0.3.336 declarations](https://unpkg.com/@anthropic-ai/claude-agent-sdk@0.3.336/sdk.d.ts), [tool outputs](https://unpkg.com/@anthropic-ai/claude-agent-sdk@0.3.336/sdk-tools.d.ts) and [release notes](https://github.com/anthropics/claude-agent-sdk-typescript/blob/main/CHANGELOG.md). Implemented means connected in source, not native acceptance. See [verification](verification.md#claude-code-sdk) for fixture and platform evidence.

| Visible behavior / port | Native path | Disposition / limit | Consumer / fixture |
| --- | --- | --- | --- |
| Registration / packaging / keys | Bundled bridge and JS SDK + installed CLI, shared action IDs | Implemented on Unix; Windows unsupported | Creation/default picker, Status area, palette |
| Product name / auth | CLI owns auth; [SDK distribution guidance](https://code.claude.com/docs/en/agent-sdk/overview) | Distributed setup documents API billing, no subscription entitlement. Product label change deferred. | Installation guide / registration |
| Discovery / settings | SDK package pin at discovery and launch; CLI and Node overrides | Implemented; Node ≥18.14 checked in bridge (not executed during discovery) | Runtime settings → native launch |
| Project init / disposal | Window generation, canonical cwd and process group | Implemented; no external-writer fence | Connection coordinator / Close / shutdown |
| New / temporary | sessionId, persistSession:false | Implemented; no durability inference | Creation picker / native disposable-session acceptance pending |
| Named creation / rename | Options.title, renameSession and readback | Implemented; same 512-byte UTF-8 validation before launch or rename | Name dialog / row menu |
| Discovery / Resume / restart | Independent listSessions/getSessionInfo + getSessionMessages and exact resume | Implemented, no replacement or replay | Resume picker and selected restored row; bridge fixture |
| Retention / Close / drafts | Saved or unknown from metadata, temporary absent | Unknown preserves drafts; explicit local-entry removal can clear only membership and links | Shared Close cleanup and draft owner; native restart pending |
| References | Tagged ID → named note owner (not Pi file) | Implemented | syncPopouts / native NamedSessionRef |
| Reload | Positive saved evidence; revalidate before stop/reconnect | Implemented; runtime ID alone does not enable | Project bar / palette |
| Reviewed Delete | Scoped catalog deleteSession after participant stop | Implemented; partial failure not retried, no cleanup on uncertain result | Mounted Delete / history picker; bridge scope fixture |
| Idle Send | UUID/echo/turn attribution, conservative unknown on older CLI | Implemented; local acceptance never promotes the preview | Mounted composer; registered shell fixture |
| Steer / follow-up | SDK next/later priorities on initialized CLI ≥2.1.296 | Implemented separately; no local replay | Keyboard, pending cards; same-caption merged results bridge fixture |
| Image-only / captioned | Base64 SDK blocks on each supported delivery mode | Implemented; older CLI idle-only, local paste independent | Composer/draft store; bridge fixtures for image-only/captioned in all three modes; native input pending |
| Stop and receipts | interrupt and optional still_queued UUIDs | Implemented; Stop withdraws local waiting commands, not surviving native backlog | Composer Stop; bridge and registered shell fixtures |
| Session events / diagnostics | Per-session pump independent of pending UUIDs; startup reason, write loss, warnings | Implemented; early output after history baseline | Transcript log, notices and attention; registered shell fixture |
| Ordered text/reasoning/tools | Deltas and canonical envelopes keyed by message/block, results by tool use ID | Implemented; unknown tool termination never displays success | Transcript ordering and disconnect fixture |
| Patches / subagents | Structured Edit/Write results, forwardSubagentText, listSubagents/getSubagentMessages | Implemented; child replay grouped by reported parent, not invented cross-agent time | Collapsed subagent Tool cards and task activity; native replay pending |
| Status / usage | system/status, task lifecycle, result USD, `getContextUsage({ detail: 'summary' })` (`totalTokens`, `rawMaxTokens`, `isAutoCompactEnabled`) | Refresh optional context metadata on connect, idle result and configuration settlement; single-flight automatic reads, activity fences stale results, model changes and compaction clear old context. USD from the latest usable result, not summed. | Status area / `test/claude-publication.test.ts` / Working view / reports |
| Model / permissions | supportedModels, setModel + observed summary model; setPermissionMode actual mode (CLI ≥2.1.332) | Implemented; uncertain result not reported as success | Shared controls, configuration cards, palette and keybindings |
| Effort / context window | supportedEffortLevels, session-only applyFlagSettings; get_settings.applied, optional init.effort | Implemented model-dependent effort with `get_settings.applied` readback; older CLIs may not confirm the effective level. No independent context-window setter established. | Thinking picker / unknown operation outcome |
| Model-facing guidance | Preset systemPrompt.append | Implemented for new sessions; never a synthetic user turn | Registry → open → SDK |
| Permission requests | canUseTool, full eligible session-only rule suggestions, abort | Implemented; no persistent settings writes | Permission picker/banner; bridge scoped response fixture |
| Questions / other decisions | AskUserQuestion and onElicitation (form/URL) | Suggested/custom/multiple answers; explicit form/URL decisions. Opaque onUserDialog kind-specific results are not specified by the pinned types: do not negotiate guessed dialogs. | Retained question/form pickers, nested custom answer, session banner |
| MCP inspection / control | mcpServerStatus + exact failed-state recheck before reconnectMcpServer | Implemented; no auth or config administration | Shared inspector, count, palette/shortcut; sanitized bridge fixture |
| Commands / skills | SDK reports, supportedCommands and commands_changed; argument hints and safe aliases | Implemented; definitive pre-enqueue rejection fails only the skill card, pending commands withdrawn before Stop | Slash suggestions, Browse skills, Command cards; shell fixture |
| TUI administration / project-only actions | No terminal replication or account administration | Not applicable by [product scope](harness-presentation.md#gui-first-harness-scope) | CLI outside workspace |

## Lifecycle

A native window/generation/token owns the bridge process group. Only the open operation starts a query. Independent catalog connections list, inspect metadata and delete without creating or resuming a session. `listSessions({dir,includeWorktrees:false})` and exact metadata ID/cwd checks exclude other projects. SDK metadata undefined can mean sidechain or missing summary: retention is unknown, not proved absent. The bridge distinguishes that exact outcome from lookup/identity errors on Resume. The mounted adapter reports no saved conversation and stops reconnect attempts for that entry; the retained runtime ID is a local layout/draft key, never proof of saved history. On Delete, a successful exact lookup with no metadata can offer reviewed local-entry removal for a mounted session. Recheck after owned shutdown, never call native delete for this recovery, and preserve drafts, notes and history. Temporary retention is absent by construction. New saved query IDs use explicit SDK sessionId, temporary queries disable persistence, and resume uses only the requested ID. Draft scope uses the tagged ID; no proof of persistence is inferred. History projects native user, image, reasoning, text and tool blocks. Renaming reads back the title. Deletion review covers the SDK-local transcript plus its subagent transcript directory; an SDK partial failure must not trigger local cleanup or another deletion attempt. Close and Reload await owned process teardown. External writers are not fenced.

## Incremental Transcript publication

`src/claude/transcript.ts` tracks dense row positions and unsettled keys. A snapshot captures the immutable root of `ClaudeRows` (`src/claude/rows.ts`); each write copies one path of 32-way pages. Read `lastKey` for command anchors. Only an authoritative history read flattens that snapshot. Don't mutate previously published rows or introduce a chain of snapshots.

`src/claude/session.ts` consumes the dirty set once per ordered publication, before delivery. Arbitrary reads do not consume it. Publish the base/revision and the latest value of each changed key, including an empty list for metadata-only updates. Insertions, user/skill attribution, changed placement/grouping, disconnect, changed busy-input policy and failed delivery force a full projection. Preserve the shared revision-gap fallback. Reuse controls, quota and operation arrays until their inputs change. A result settles only relevant outstanding keys; disconnected sessions also retire child work. See `test/claude-publication.test.ts` and [measurement protocol](../../performance-optimizations/references/phase5.md).

## Background tasks and follow-ups

A result completes a conversational turn, not all background work. The bridge projects the native `background_tasks_changed` snapshot (excluding ambient tasks) independently of the current turn. The SDK’s task start/end events are a fallback until the first snapshot. Background activity supplies the Status area count and sidebar working state, but does not gate Send or expose a task-cancellation control. A visible `task_notification` updates the originating invocation by `tool_use_id`, or gets a standalone disclosure if the SDK cannot link it. It does not itself start a turn. Agent/Task invocations show the reported description and status in a collapsed, retained Tool card. Completed, failed, and stopped states use the shared tool dots without visible status labels. The accessible summary retains the status, and any failure detail stays visible. Mount child response rows before activity inside that card using explicit parent tool IDs; preserve manual disclosure state and leave top-level turns and permission interactions alone. Collapse only the redundant summary, comparing trimmed exact text against finalized assistant blocks for that call. Distinct or sole summaries remain readable. Saved SDK task-origin user inputs are notification envelopes, not genuine user turns; replay projects their reported status and result into the same grouping, decoding envelope escaping before comparison. Without a recognized envelope or status, preserve the unclassified report in a disclosure without claiming completion. Missing replay parent IDs fall back to a per-subagent disclosure. Raw SDK/transcript data stays unchanged.

Top-level task-origin input, unsolicited assistant output or an idle top-level permission callback can start a Claude-initiated follow-up. It gets its own bridge ID, a non-user Transcript marker and normal text/tool streaming, permission handling, active-turn status and Stop. Replay acknowledgements, pings and sidechain output do not start a follow-up. Startup packets are applied after saved history. Keep pending user/skill submissions separate: an overlapping task turn's result settles one only when the SDK identifies its input UUID. If the bridge already knows a follow-up is running, a racing idle Send or skill is rejected before dispatch, with no replay or disconnect. Supported native steer and queue delivery still work. Stop targets the current SDK turn, not a detached background task.

## Tools and controls

Both `query()` and the startup `resolveSettings()` preflight omit `settingSources`, using the CLI defaults (user, project and local, plus native managed policy). Nimrod adds no folder-trust prompt. Startup omits `permissionMode` when effective settings resolve a `permissions.defaultMode`, so the CLI applies it and its own policy; otherwise (including unreadable settings) it passes `default`, because omission alone can select auto mode. The `canUseTool` callback handles permission requests Claude Code delegates to Nimrod. The open response seeds the Status area from initialization `current_permission_mode` and `get_settings.applied` model/effort, since system/init arrives only with the first turn. `getSettings()` is undeclared in the pinned types: recheck it on SDK upgrades, forward only applied values, and tolerate absence. Session-bound decision UUIDs identify one callback; allow-once returns the original input, except AskUserQuestion answers merged into that request. Native abort retires the picker. Dismissal is not a reply. Status and MCP controls use live SDK reads; MCP reports exclude connection config/credentials. Reconnect rereads status. Models come from supportedModels; permission mode changes must return the actual mode. Offer a bypass choice only when the session started in that mode. Use the same image limits as other providers. No private settings writes or fabricated effective effort level.

## Steering and follow-ups

For CLI 2.1.296 or later reported by the SDK initialization response, Enter during work sends native priority `next`, and Option/Alt+Enter sends `later`. Older or unversioned executables keep idle-only input. Ordinary image blocks use the same input stream; no local prompt queue or interrupt-and-resend. Skill commands remain exclusive. Stop calls the SDK's `interrupt()`; it does not cancel messages the SDK already queued.

The bridge gives each input a UUID and associates it with the local submission ID. Stream and result attribution use the SDK's `user_message_uuid` / `user_message_uuids`, including merged inputs and later turns. It does not equate bridge enqueue acknowledgement with model receipt. Pending previews become actual local transcript rows on exact attribution; matching captions alone do not establish Claude delivery. When the result reports no remaining native queue but fails to identify a submitted message, report uncertain delivery, not rejection. Keep a bounded recent UUID window for late attribution across the result/input race. No automatic replay. See [verification](verification.md#claude-code-sdk) for native acceptance.

## Commands

| Catalog | Dispatch | Limits |
| --- | --- | --- |
| /context | getContextUsage(summary) | Local summary, no full category token-count calls |
| /usage | SDK 0.3.336 experimental usage report | Skip behavior scan, session estimate, not billed amount |
| Advertised custom skills | Normal streaming SDK input; correlated non-replay event hands off to an inline user turn | Require built-in markers, filter collisions and unsafe names, recheck supportedCommands immediately before dispatch; no busy steering |
| Other built-ins | Omitted | No TUI emulation, account administration, /clear or synthetic compaction |

Claude shares the [skill disclosure](transcript-cards.md#skill-disclosures). The
SDK's `getSessionMessages()` can expose the command header but omits the native
meta user row holding its expanded body. The bridge observes the
[SessionStart hook](https://code.claude.com/docs/en/hooks#sessionstart) to obtain the
runtime's exact transcript path. It reads at most the last 4 MiB, read-only,
from that regular session file. A body must be a top-level skill expansion
whose parent is the exact dispatched input UUID or a command-header UUID from
SDK history. Model-invoked Skill tool bodies are excluded. Capture and late
attachment are presentation-only and never gate streaming or rewrite native
history. A live invocation can fall back to **Skill source (unexpanded)**: the
[UserPromptExpansion hook](https://code.claude.com/docs/en/hooks#userpromptexpansion)
identifies the canonical command, arguments and project/user scope. The bridge
only reads that in-scope, bounded `SKILL.md`, never scans for alternative
skills or executes/substitutes its content. A native expansion supersedes the
fallback if it becomes available. Unreported provenance, unsupported sources,
and saved turns without a correlated body display the unavailable state. The
live bridge settles instruction lookup separately from turn handoff and signals
when its final lookup has no body.

Code map: `src-tauri/src/claude.rs` validates native requests; `src/claude/client.ts` owns response correlation; `catalog.ts` owns project history/deletion; `session.ts` binds lifecycle and view ports; `controls.ts` and `interactions.ts` own commands, configuration, MCP and decisions. Fixtures: `test/claude-bridge.test.mjs`, `test/claude-transcript.test.ts`. [Verification](verification.md#claude-code-sdk) owns acceptance gaps.
