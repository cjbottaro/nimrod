# MCP inspector

Choose **MCP servers…** in the command palette of a connected Pi, Codex, Copilot, Claude Code or Antigravity session. When there are reported servers, click the inline **N MCP servers** count in the Status area to open the same inspector. No count is shown for zero or unknown. You can assign a shortcut in [Keybindings](keybindings.md); there is no default. `/mcp` is not a Nimrod composer command.

- Search the reported servers and select a row to see its details. Server actions and their feedback are above the scrollable report. Selecting a server does not run an action.
- During a server action, focus stays on the button if it remains available afterward. If the action disappears, focus returns to the filter.
- Close and reopen the inspector for a fresh snapshot. **Back** returns to commands; **Escape** closes the inspector and restores prior focus.
- Inspection preserves your draft and works while the agent is working. It does not send a model request, add a turn, change session recency, or navigate the transcript.

Pi’s built-in MCP integration reports connection state, exposure, counts, and diagnostics. It does not report individual tools, and a server’s tool count does not imply all its tools are exposed to the model. Missing counts are shown as unavailable. Replacement Pi MCP extensions are not interpreted or run by the inspector. If Pi’s status delivery becomes uncertain or unrecognized, reload the session before trying again; Nimrod does not replay the request.

Antigravity lists the servers reported by `agy mcp list` in the project directory, including disabled servers. **Enabled** describes configuration, not a live connection. The CLI does not report connection health, expose a reconnect command, or list per-server tools here. Opening the inspector rereads the configuration; it does not start a server or send a prompt.

Codex reports runtime and authentication state separately, plus tools and resources. If the detailed inventory omits a runtime state, Nimrod checks the same status report as the Codex TUI’s plain `/mcp`. The initial count and explicit inspections may contact configured servers. Copilot reports effective server configuration and any already observed connection state, without starting servers. **Unknown** means the snapshot does not establish a connection state; it does not mean the server is missing from your configuration. **Auth required** appears when the harness reports that authentication is needed. Available details depend on the harness and installed runtime.

### Reload Codex MCP configuration

Use **Reload Codex MCP configuration** at the top of the inspector after adding or changing MCP configuration. It applies to **all loaded threads on the same Codex daemon**, not just the session you’re viewing. It does not restart the daemon, detach clients, interrupt a turn, or send a prompt. As Codex applies the new configuration, subsequent actions within a running turn can see changed MCP tools or settings.

The inspector checks the current thread’s status after Codex acknowledges the reload. An acknowledgement does not establish that any particular server is **Live**. **Reload session** remains a separate action that reconnects Nimrod to the thread without reloading MCP configuration.

### Server actions

- **Copilot:** **Connect** starts an enabled server with no live state reported; **Reconnect** restarts a server reported stopped or failed.
- **Pi:** **Reconnect** is available for failed, disconnected, or closed servers in the built-in MCP integration.
- **Codex:** **Check connection** requests discovery for the selected server on the current thread. It is not a restart.

An action uses the existing server configuration and shows the status the harness reports afterward. **Live** requires a reported connection, not just a successful action request. If it isn’t confirmed yet, reopen the inspector later. Use the harness TUI for sign-in, reauthentication, or configuration changes. Native validation of the actions is pending.
