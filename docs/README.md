# User guides

- [Installation](installation.md) — macOS downloads, Homebrew, runtime setup and updates.
- [Changelog](../CHANGELOG.md) — notable changes; Unreleased describes development, not a published download.

## Projects and conversations

- [Projects](projects.md) — open, switch, reorder and restore projects, including terminal launches.
- [Sessions](sessions.md) — create, switch, resume, reload, close and delete conversations.
- [Codex sessions](codex.md) — installed app-server, project history, streaming, steering, approvals and current limitations.
- [Claude Code sessions](claude-code.md) — CLI setup, permissions, MCP, saved history and deletion.
- [Copilot sessions](copilot.md) — official SDK, installed CLI setup, saved history, decisions and integration limitations.
- [Session sidebar](session-sidebar.md) — All, Unread and Working views, indicators and width.
- [Drafts](drafts.md) — native storage, debounce, recovery and ignored legacy drafts.
- [Writing messages](writing-messages.md) — send, steer, queue, Stop, slash commands and recovery.
- [Reading conversations](reading-conversations.md) — cards, code actions, links and auto-follow.
- [Error messages](error-messages.md) — session-local notices, application errors and delivery uncertainty.
- [Paste images](image-paste.md) — attachments, drafts and send outcomes.
- [Model and thinking preferences](model-thinking.md) — change configuration for upcoming requests.
- [Pop-outs](pop-outs.md) — keep captured code or Markdown visible in reference windows.
- [Notifications](notifications.md) — background alerts, click navigation and troubleshooting.

## Commands and preferences

- [Command palette](command-palette.md) — search, selection, cancellation and ordering.
- [MCP inspector](mcp.md) — read-only session server status and reported diagnostics.
- [Keybindings](keybindings.md) — shortcuts, reassignment and configuration syntax.
- [Performance reports](performance-diagnostics.md) — opt-in timing diagnostics and local slowdown captures.
- [Diagnostic logs](diagnostic-logs.md) — opt-in Copilot connection, configuration and context-display metadata without conversation content.
- [Transcript debug logs](transcript-logs.md) — opt-in native conversation, history, tool and request/result traces for debugging Nimrod.
- [Settings](settings.md) — categories, conversation/code fonts and sizes, zoom, runtime paths and local files.
- [Themes](themes.md) — live previews, bundled themes and standalone imports.
- [Translucency](translucency.md) — background opacity, surface selection and platform-specific blur.
- [Syntax highlighting](syntax-highlighting.md) — fence labels and conservative user-code detection.

## Workspace customization

- [Customize Nimrod](customize-nimrod.md) — ask an existing connected agent session to customize the UI from any project, with bundled authoring guidance and an explicit normal user turn.

- [CLI actions](cli-actions.md) — reload customizations in an already-open project and receive completion/errors without opening or focusing windows.

- [UI templates](ui-templates.md) — experimental HTML/CSS layouts, Project bar bindings and named action buttons; the bundled default uses the same API.

## Card customization

- [Project extensions](project-extensions.md) — approve local extensions for project and session actions, events and sidebar indicators.
- [Card plugins](card-plugins.md) — bundled renderers, edit previews, automatic cached personal TypeScript, compiled-JS compatibility and optional declarative tool customization.
- [Built-in card cookbook](builtin-card-cookbook.md) — Pi/Copilot card catalogue, real-session prompts, prerequisites and expected appearances.
- [Pi Web Access cards](pi-web-access-plugin.md) — optional external search/fetch/source renderer with read-only controls.
- [Pi subagent notification cards](pi-subagents-plugin.md) — optional presentation for the Pi subagents extension’s notifications.
- [Authoring card plugins](card-plugin-api.md) — mounted DOM lifecycle, host capabilities and TypeScript API.

For development, see [Contributing](../CONTRIBUTING.md). Specifications and implementation details are indexed by the internal [features skill](../.agents/skills/features/SKILL.md).
