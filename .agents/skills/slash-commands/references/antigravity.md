# Antigravity command compatibility

| Source | Nimrod behavior | Boundary |
| --- | --- | --- |
| ACP `available_commands_update` | Suggest the current session’s advertised names, descriptions and optional input hints. Invoke via an ACP prompt while idle. | Command card tracks the native turn, not inferred command effects. Advertisement does not prove a specific CLI command is a skill or certify its terminal UI. |
| MCP | Use **MCP servers…**. | `/mcp` is excluded from discovery/dispatch; inspection does not send a prompt. |
| TUI-only commands, including `/rename` on 1.5.23 | Unadvertised commands are not offered. | No synthetic catalog, CLI-state mutation or text fallback. |

The authenticated 1.5.23 capability probe received one catalog, including `plan`, `learn`, `boost` and `run-workflow`, without sending a command. Do not hard-code that snapshot. See the [integration reference](../../features/references/antigravity.md).
