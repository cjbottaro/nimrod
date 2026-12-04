# Antigravity

Nimrod uses the installed [Antigravity CLI](https://antigravity.google/docs/cli/acp/) over ACP. It does not use a separate SDK or API key. Antigravity owns sign-in, model settings and conversation history.

1. Install Antigravity CLI and confirm `agy acp --help` works.
2. Sign in with `agy` in a terminal (or use `agy acp --login`).
3. Reopen the Nimrod project window so it discovers the CLI. Use **New session with harness…** in the command palette and select **Antigravity**. Nimrod discovers `agy` on its PATH and in common install locations, including `~/.local/bin`.

Nimrod supports text turns, Stop, streamed responses and tool cards, permission requests, and the slash commands and session settings Antigravity advertises over ACP. Dismiss a Permission picker to read the transcript; **Review requests** reopens it without answering. Use **Antigravity session options…** for advertised settings beyond the inline controls.

**Resume session…** lists Antigravity's saved conversations for the exact project, including ones from the CLI. **Reload session** checks that the conversation is saved before replacing Nimrod's connection and loading its transcript. If Antigravity has not saved the conversation or can't confirm its history, no replacement conversation is created. **Close session** stops only Nimrod's process for that session; it does not delete Antigravity history. If the catalog cannot confirm history (for example, an untouched new session), use **Recover draft…** after Close. This copies the draft without sending anything; it does not recreate the old conversation.

**Delete session…** (or **Delete sessions…** for saved history) permanently removes one conversation using the installed CLI, not an ACP slash command. Nimrod checks the full conversation ID against the project and the CLI’s dry run. Cancel leaves the agent running. Confirm stops the target’s Nimrod-owned writer before deletion. Only confirmed removal clears the local draft and references. If the CLI lacks exact-ID clean support, the project cannot be verified, or the CLI result is ambiguous, Nimrod does not fall back to bulk cleanup or discard local state. External CLI writers are not coordinated.

Image input, steering an in-flight turn, structured question forms, native rename, and temporary sessions are not supported by this integration.
