# Claude Code sessions

1. Install Claude Code and sign in using the CLI’s normal login flow. Check the account and billing method in Claude Code. Nimrod does not sign you in, select a billing account, or require an API key.
2. Install Node and the integration’s pinned TypeScript SDK in your home directory (not in the project). The CLI stays separately installed:

   ```sh
   npm install --prefix "$HOME/.local/share/nimrod/claude-sdk" --omit=optional --save-exact @anthropic-ai/claude-agent-sdk@0.3.336
   ```

3. Restart Nimrod after installing the runtimes. Choose **New session with harness… → Claude Code** or select Claude Code as your default harness. The named and temporary creation actions also support Claude Code.

## Work in a session

Send text or paste images. Claude Code owns tool execution. When the CLI requests permission, review the tool and its arguments, then **Allow once** or **Deny**. Dismissing the picker leaves the request pending. The session banner reopens it. Claude questions support a suggested or custom answer. **Stop** interrupts the current turn; it is not Close and does not clear Claude’s native queue.

With Claude Code 2.1.296 or later, **Enter** while working steers at the next available point (after current tool calls finish); **Option+Enter** (**Alt+Enter** on Linux) queues a new turn. Both accept pasted images. If the turn ends before a steering message is picked up, Claude handles it in a new turn. Older versions accept prompts only while idle.

Use **Select model…** or **Set Claude Code permission mode…** for subsequent work. The offered modes are Default, Plan and Accept edits; these affect what the CLI will ask you to approve. **MCP servers…** shows the runtime's server states and reported tools; failed servers offer Reconnect. A configured server is not necessarily connected. Manage sign-in and configuration in the CLI. The adapter enables user settings; it does not opt into repository hooks, local settings or project plugins.

Use `/context` for the SDK's context estimate and `/usage` for its session estimate and subscription type. These are not invoices. **Browse skills…** offers user-invocable custom commands when the CLI distinguishes them from built-ins. Not every terminal slash command is available. There is no separate thinking-effort picker. Sessions use the CLI’s authentication environment; an API key can change which account is billed. See [Claude Code authentication](https://code.claude.com/docs/en/authentication).

## Manage conversations

**Resume session…** lists saved conversations in this project, including eligible CLI sessions. **Reload session** stops the owned agent and reconnects to that exact saved ID without sending a prompt. **Rename session…** uses the SDK's native title. An untouched conversation may have a local draft before the CLI has saved recognizable history; Nimrod won't replace it with a new conversation if Resume fails.

**Close** keeps saved history. **Delete session…** first reviews the exact local conversation, then stops the owned agent and asks the SDK to remove its transcript and associated subagent transcripts. It does not delete cloud data, other top-level sessions or coordinate external writers. A failed operation is not replayed. Temporary sessions have no saved history or persistent draft.

Designed for macOS and Linux. Installed-runtime, packaging, subscription-backed turns and native UI acceptance are still pending.
