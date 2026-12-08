# Claude Code sessions

1. Install the Claude Code CLI. For the distributed SDK integration, configure API billing as described in the [Agent SDK quickstart](https://code.claude.com/docs/en/agent-sdk/quickstart), for example by setting `ANTHROPIC_API_KEY` in the environment used to launch Nimrod. Nimrod has no login flow, supplies no subscription entitlement, and does not store credentials.
2. Install Node 18.14 or newer. Nimrod bundles the pinned Claude Agent SDK; no separate SDK install is needed.

3. If the executables are outside your desktop app’s PATH, set their locations in **Settings → Runtime**. Restart Nimrod after installing or correcting a previously unavailable runtime. Choose **New session with harness… → Claude Code** or select Claude Code as your default harness. The named and temporary creation actions also support Claude Code.

## Work in a session

Send text or paste images. Claude Code owns tool execution. When the CLI requests permission, review the tool and its arguments, then **Allow once** or **Deny**. A session-rule choice is offered only when Claude supplies a complete eligible session-only grant; review the displayed rules first. Dismissing the picker leaves the request pending. The session banner reopens it. Questions support suggested, custom, and multiple answers. MCP form questions retain their inputs until submitted, declined, or retired. For a URL request, inspect the address and complete it outside Nimrod before confirming. **Stop** interrupts the current turn; it is not Close and does not clear Claude’s native queue or cancel individual background tasks.

When the installed CLI reports background work, the **Status area** shows the running task count. In the **Transcript**, subagent Tool cards start collapsed. A solid dot indicates completion, failure, or interruption, without a separate status label. Any reported failure detail remains visible. Expand a card to read its report and tool activity. A completion summary that matches the subagent’s report is shown only once; the main assistant’s answer stays visible. Background outcomes without a known invocation have their own disclosure. A turn Claude starts on its own is labeled **Claude Code follow-up**. You can use **Stop** during that turn.

With Claude Code 2.1.296 or later, **Enter** while working steers at the next available point (after current tool calls finish); **Option+Enter** (**Alt+Enter** on Linux) queues a new turn. Both accept pasted images. If the turn ends before a steering message is picked up, Claude handles it in a new turn. Older versions accept prompts only while idle.

Use **Select model…** or **Set Claude Code permission mode…** for subsequent work. A model with advertised effort choices also offers **Select thinking level…**. If Claude accepts a change but does not report its effective level, the operation says so. The status area shows the model, thinking level and permission mode the CLI reports, including before the first message on compatible versions. Sessions start in the `permissions.defaultMode` from your effective Claude Code settings, or Default if none is set. **If that mode is `bypassPermissions`, Claude Code runs tools in Nimrod without asking.** On compatible CLIs the offered permission modes are Default, Plan and Accept edits, plus the mode the session started in. **MCP servers…** shows the runtime's server states and reported tools; failed servers offer Reconnect. A configured server is not necessarily connected. Manage sign-in and configuration in the CLI. Sessions use Claude Code’s normal user, project and local configuration, including project instructions, skills, hooks and MCP discovery. Nimrod does not add a folder-trust prompt.

Use `/context` for the SDK's context estimate and `/usage` for its session estimate and subscription type. These are not invoices. **Browse skills…** offers user-invocable custom commands when the CLI distinguishes them from built-ins. Not every terminal slash command is available. The transcript includes reported subagent content, tool results and edit patches; an interrupted tool without a reported result is not marked successful.

## Manage conversations

**Resume session…** lists saved conversations in this project, including eligible CLI sessions. **Reload session** stops the owned agent and reconnects to that exact saved ID without sending a prompt. **Rename session…** uses the SDK's native title. An untouched conversation may have a local draft before the CLI has saved recognizable history; Nimrod won't replace it with a new conversation if Resume fails.

**Close** keeps saved history. **Delete session…** first reviews the exact local conversation, then stops the owned agent and asks the SDK to remove its transcript and associated subagent transcripts. It does not delete cloud data, other top-level sessions or coordinate external writers. A failed operation is not replayed. Temporary sessions have no saved history or persistent draft.

Designed for macOS and Linux. Installed-runtime, packaging, provider-backed turns and native UI acceptance are still pending.
