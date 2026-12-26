# Antigravity

Nimrod uses the installed [Antigravity CLI](https://antigravity.google/docs/cli/acp/) over ACP. It does not use a separate SDK or API key. Antigravity owns sign-in, model settings and conversation history.

1. Install Antigravity CLI and confirm `agy acp --help` works.
2. Sign in with `agy` in a terminal (or use `agy acp --login`).
3. Reopen the Nimrod project window so it discovers the CLI. Use **New session with harness…** in the command palette and select **Antigravity**. Nimrod discovers `agy` on its PATH and in common install locations, including `~/.local/bin`.

Nimrod supports text and advertised image input, Stop, streamed responses and tool cards, permission requests, and the session settings Antigravity advertises over ACP. Nimrod does not offer native Antigravity skills in the Composer because Antigravity’s ACP command discovery does not distinguish invocable skills. Dismiss a Permission picker to read the transcript; **Review requests** reopens it without answering. Use **Antigravity session options…** for advertised settings beyond the inline controls.

- [Image link previews](reading-conversations.md#image-links) also support files in the current Antigravity session’s artifact directory.
- The Status area shows the lowest reported remaining percentage per window across Antigravity model groups. Hover for the per-group breakdown and reset times. Nimrod reads this separately from ACP on connect and after completed model turns, at most once per minute per project window with one final refresh if turns finish during that minute. A successful `/usage` bypasses that delay. If the CLI can't report limits, no new reading is shown.
- The Status area shows session context utilization and optional cost when the installed CLI sends an ACP usage update. Some versions don't send it; Nimrod doesn't derive context or cost from account quota or per-turn token counts.
- **MCP servers…** opens the [MCP inspector](mcp.md), even with no configured servers. A nonzero count in the Status area opens the same inspector. It shows the CLI's configuration, not inferred live connections.
- [**Paste images**](image-paste.md) when the agent advertises image prompts, even while it’s working. While a turn is running, Enter can **steer** it with a text-only draft. This is not a follow-up queue. Resolve pending decisions first; Stop cancels the active turn.
- **Questions:** Choose from the visible answers or fill in the fields, then use the footer to choose **Submit answers**, **Decline question**, or **Cancel question**. Escape leaves the request pending. Use **Answer question** in its session to return to it. URL-based sign-in is not a question form.

**Resume session…** lists Antigravity's saved conversations for the exact project, including ones from the CLI. **Reload session** checks that the conversation is saved before replacing Nimrod's connection and loading its transcript. If Antigravity has not saved the conversation or can't confirm its history, no replacement conversation is created. **Close session** stops only Nimrod's process for that session; it does not delete Antigravity history. If the catalog cannot confirm history (for example, an untouched new session), use **Recover draft…** after Close. This copies the draft without sending anything; it does not recreate the old conversation.

**Delete session…** (or **Delete sessions…** for saved history) permanently removes one conversation using the installed CLI, not an ACP slash command. Nimrod checks the full conversation ID against the project and the CLI’s dry run. Cancel leaves the agent running. Confirm stops the target’s Nimrod-owned writer before deletion. Only confirmed removal clears the local draft and references. If the CLI lacks exact-ID clean support, the project cannot be verified, or the CLI result is ambiguous, Nimrod does not fall back to bulk cleanup or discard local state. External CLI writers are not coordinated.

The installed 1.5.23 ACP server did not advertise a rename operation or a disposable session mode. Nimrod does not offer Rename, named creation or temporary Antigravity sessions. Sign-in, server configuration and other CLI administration stay in the CLI.
