# ACP infrastructure

[Antigravity](antigravity.md) is a built-in harness that uses ACP. Choose Antigravity, not a generic ACP profile, when creating a session. Antigravity owns sign-in, configuration and saved history.

Nimrod does not launch arbitrary ACP commands or restore old generic ACP or Copilot ACP entries. Old draft files and agent-owned history are not deleted or migrated. Tool plugins can target [the concrete harness or the ACP family](card-plugin-api.md).
