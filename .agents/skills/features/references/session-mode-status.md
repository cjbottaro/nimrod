# Session mode in the Status area

Render **model · effort · execution mode · permission mode** in that order, with only supported, reported mode values and no empty slots or visible `Mode:` / `Permissions:` prefixes. Use native captions; identify each value in its tooltip and accessible name. A combined native setting appears once, under permission mode. Readable but non-editable state has no action. Never infer permissions from execution mode, local settings, missing approvals, or the mere existence of a tool-approval handler.

Seed values from authoritative connection state and reconcile native events for the exact session, including while working or in the background. Keep retained control identity, focus, and scroll. Changing a value uses the existing configuration operation or native command path: acknowledge intent immediately there, but show only the confirmed value in the Status area. Reconnect reseeds; unknown values are omitted. See [Status-area interface](harness-presentation.md#status-area-interface) and [live permission commands](live-permissions.md).

## Capability evidence

| Harness | Supported surface and limits |
| --- | --- |
| Antigravity | [`agy acp` 1.6.4](https://antigravity.google/docs/ide/extensions/acp/#models-thinking-level-and-modes) advertises `mode`, `thought_level`, `model`; ACP sends configuration or legacy mode updates. The CLI `toolPermission` presets and launch-only approval override aren't advertised as session options. |
| Copilot | Pinned SDK 2.0.0 exposes execution `mode.get/set` and root `session.mode_changed`; `permissions.getMode` and root `session.permissions_changed` independently report manual, assisted, or allow-all. Offer changes through the existing advertised permission command flow. |
| Claude Code | [Agent SDK](https://code.claude.com/docs/en/agent-sdk/permissions) 0.3.336 / CLI 2.1.352 exposes one combined `PermissionMode` (`default`, `acceptEdits`, `plan`, `dontAsk`, `auto`, `bypassPermissions`). Seed from initialization and reconcile SDK init/status events. Auto is conditional; type membership is not availability. Preserve the existing configured-startup-only bypass policy. |
| Codex | [App-server](https://developers.openai.com/codex/app-server/) schema generated from CLI 0.180.0: `collaborationMode/list` (`default`, `plan`), `permissionProfile/list`, `thread/settings/update`, `thread/settings/updated`. [Permission profiles](https://developers.openai.com/codex/permissions) are distinct from approval policy and reviewer; use the active profile, not a synthesized combination. Schema availability does not prove notification delivery across attached clients. |
| Pi | Pi 1.11.0 built-in RPC `get_state` and command inventory have no equivalent execution or approval mode state. Extensions can supply their own tools, commands and UI; do not interpret their labels as core session state. |
