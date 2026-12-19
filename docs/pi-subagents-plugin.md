# Pi subagent notification cards

An optional Nimrod card plugin for the Pi extension `@tintinweb/pi-subagents`. It changes how its notifications look in the Transcript, not what Pi sends to the model or saves to the session.

## Install

1. Copy [`plugins/pi-subagents.ts`](../plugins/pi-subagents.ts) to `~/.config/nimrod/card-plugins/pi-subagents.ts` (or to the `card-plugins/` directory beside your resolved Nimrod settings). Use a Nimrod version with [custom-message plugin support](card-plugin-api.md#custom-message-cards).
2. Run **Reload customizations** from the command palette. If you already installed an older copy of the plugin, replace it with the updated file before reloading. Newly mounted cards use the renderer; to see it on cards already mounted, reload the saved session after the plugin finishes loading. See [personal plugin installation and trust](card-plugins.md#personal-typescript-plugins).

The collapsed summary row is the disclosure. It uses the same layout and status dot as a tool card, followed by a regular-weight task title and muted metadata (for example, `Trace essay recovery serialization · Subagent · 1m 45s · 73 tool uses`). Hover or use a screen reader for the outcome label. Expand it for the Markdown result preview if one was sent. **Raw message** inside the expanded card exposes the original content and details without cluttering the summary with IDs. If Pi only sent a truncated preview, the plugin does not fetch more output.

The plugin matches the structured `subagent-notification` messages emitted by `pi-subagents` (shape observed in 0.27.0), live or when opening saved Pi history. Unknown notifications keep Nimrod’s generic presentation. Tool cards such as `Agent` and `get_subagent_result` are unchanged.
