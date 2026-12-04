# Claude Code sessions

1. Install Claude Code and sign in using the CLI’s normal login flow. Check the account and billing method in Claude Code. Nimrod does not sign you in, select a billing account, or require an API key.
2. Install Node and the integration’s pinned TypeScript SDK in your home directory (not in the project). The CLI stays separately installed:

   ```sh
   npm install --prefix "$HOME/.local/share/nimrod/claude-sdk" --omit=optional --save-exact @anthropic-ai/claude-agent-sdk@0.3.336
   ```

3. Open Nimrod after installing the runtimes. Choose **New temporary session with harness… → Claude Code**. Send a text prompt. **Stop** interrupts the turn; closing the session discards its conversation and draft.

This first integration exposes Read, Glob and Grep. Tools requiring an interactive grant are denied; shell commands, edits, project plugins, images, model selection, named sessions and Resume are not exposed. Sessions use the local CLI’s authentication environment: for example, an existing API key can change which account is billed. See [Claude Code authentication](https://code.claude.com/docs/en/authentication).

Designed for macOS and Linux. Packaged startup, subscription-backed turns and native Stop have not been verified.
