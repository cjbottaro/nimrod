# Antigravity command compatibility

| Source | Nimrod behavior | Boundary |
| --- | --- | --- |
| ACP `available_commands_update` | The shared ACP adapter intersects advertisement with a concrete name allowlist. Antigravity opts in to exact, argument-free `/usage` when advertised. | ACP advertisement does not identify invocable skills or certify terminal behavior. |
| MCP | Use **MCP servers…**. | `/mcp` is excluded from discovery/dispatch; inspection does not send a prompt. |
| TUI-only commands, including `/rename` on 1.5.23 | Unadvertised commands are not offered. | No synthetic catalog, CLI-state mutation or text fallback. |

The authenticated 1.5.23 capability probe received one catalog, including `plan`, `learn`, `boost` and `run-workflow`, without sending a command. Do not hard-code that snapshot. See the [integration reference](../../features/references/antigravity.md).
