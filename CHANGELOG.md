# Changelog

Notable user-visible changes to Nimrod. **Unreleased** describes development changes, not an available public release. See [Contributing](CONTRIBUTING.md#changelog-and-local-development) for the maintenance policy.

## Unreleased

- Large saved sessions show recent history first across all harnesses. Scroll toward the start to load earlier history automatically; Codex fetches older pages on demand. First render settles the scroll position before showing the Transcript, avoiding a top-to-bottom flash on cold opens.

- Switching projects keeps the Project sidebar steady and hides the incoming workspace until it’s ready. Slower switches show a centered spinner instead of flashing the welcome screen.

- Project sidebar rows now match the Session sidebar, with one activity icon beside the name and project path. When a project is working and has unread sessions, the spinner circles the unread dot.

- Reload Codex MCP configuration from the [MCP inspector](docs/mcp.md) without restarting the daemon or replacing the thread. Inspector actions and their feedback stay above the scrollable server details.

- The Project sidebar stays visible behind the command palette and other project dialogs instead of turning blank.

- Manage [multiple projects](docs/projects.md#manage-open-projects) in one window. Switch projects without interrupting agents, see which projects are working or need attention, drag to reorder, and restore open projects on startup. Closing a project or window reviews running and pending work, including requests in hidden projects. Linux Wayland desktop launchers still support standalone windows; an already-open directory stays in its original window.

- Codex keeps your draft if you send while an execution-mode or permission-profile change is pending, and no longer disconnects on unrelated settings updates during a change.

- The Status area shows execution and permission modes separately where the harness reports them, including Copilot permissions and Codex collaboration modes and permission profiles. Claude Code keeps one combined permission mode.

- Selecting Transcript text leaves the Composer focused. Copy clears the Transcript highlight and restores the draft caret. Focus also returns to the Composer after dismissing a picker, including Model and Thinking in the Status area.

- [Performance reports](docs/performance-diagnostics.md#investigating-a-slow-session-open) now separate connection and history-loading phases across all five harnesses from initial Transcript rendering and warm switches, and show when Markdown, scrolling, diagrams and image work overlap frame stalls.

- Missing UI template files no longer trigger a false load error. The Application notice strip stays in place when opening or closing a modal.

- Pi/Codemode progress uses compact checkpoints and deltas in [Transcript debug logs](docs/transcript-logs.md), reducing duplicate data during bursts without changing live tool handling. An offline reader reconstructs the native updates.

- Skill disclosures appear as soon as you send the invocation. Opening one while its instructions are loading shows a spinner without changing the disclosure or its focus when the content arrives.

- Claude Code can disclose the labeled local skill source when a live invocation has no saved expansion.

- Skill invocations appear immediately in the Transcript across Pi, Copilot, and Claude Code, then gain their disclosure when the harness supplies the body.

- Claude Code skill turns can expand to show the native skill body. Claude Code and Pi now skip the pending Command card for skill invocations, matching Copilot.

- Skill disclosures show the command and its arguments together. Copilot no longer flashes a pending Command card for skills; it shows the skill turn on success or an error on failure.

- Typing `/` in the Composer now offers only invocable skills, including local Codex skills. Harness built-ins no longer run from the Composer; unsupported input stays in the draft.

- Send images with skill invocations in Pi, Copilot, Claude Code, and Codex. Browsing and inserting a skill preserves attached images.

### Added

- Session rows and linked collection sessions show the last harness-confirmed model after the harness name, including after a restart without connecting the session.

- Extensions can render an icon-only copy button backed by Nimrod’s native clipboard.

- Extension item details can render sanitized Markdown and show live linked sessions and title-edit controls.

- V2 collection extensions can provide a searchable item picker and render item details in place of the conversation, without opening a session.

- On Linux Wayland, a project desktop launcher can use `--desktop-app-id` to give its Nimrod window a separate app-switcher entry.

- Right-click a local file link in the Transcript and choose **Open location** to reveal it in Finder or your Linux file manager.

- Drag local PNG, JPEG, WebP or GIF files anywhere in the conversation area to attach them to the current draft without sending it. Drops share the same image limits as paste.

- Hover over an image thumbnail to reveal the same **Copy** icon as in the viewer. Copy the full-resolution image without opening the viewer.

- Copilot can reopen an unanswered question directly from saved history on Resume, including questions asked before this feature. **Send reply** sends a new message without replacing your Composer draft or replaying the old prompt.

- Play or pause linked MP3 and WAV files directly in assistant replies with a compact inline media button. Nimrod loads the audio only when you click Play.

- V2 extensions can replace the whole collection panel body with a Solid view, including the toolbar, groups, rows, and linked sessions, while using Nimrod’s scoped navigation and edit actions.

- Extension collections can opt into local search and optimistic item title editing, render icon-only refresh buttons, and show known model names in linked-session views.

- Project extensions can now use TypeScript, relative imports, scoped CSS and Solid components for collection toolbars, items and linked sessions. Nimrod compiles approved source offline. Edit the extension and reload customizations without rebuilding Nimrod; changes to scripts or styles require fresh approval. Existing single-file JavaScript extensions still work.
- Independently approve up to eight JavaScript project extensions in Project settings → Extensions. Extensions can add project and session actions, shortcuts, settings and grouped Session sidebar views. These views offer group subtabs, compact one-line linked sessions with optional short labels, and a refresh button when provided. Linked items sort first; choose a harness for each new linked session. Compact indicators share the age and harness line and can link to external pages. Extensions can also observe session events and run declared executables. Reload customizations reports extension activation alongside templates and card plugins.

- Personal card plugins can render Pi custom messages in live and saved conversations. The optional [Pi subagent notification plugin](docs/pi-subagents-plugin.md) uses the tool card’s summary layout and status dot, with a regular-weight task title, a muted Subagent label and metadata separated by evenly spaced dots, and one disclosure for the inset Markdown result and raw details.

- The Status area shows remaining usage to the right of session usage for Codex, Antigravity, Claude Code, and Copilot. Antigravity refreshes after completed turns; Claude Code updates when it reports measured rate-limit usage. Hover for quota details.

- Codex web searches show the exact queries and a filterable list of result links with domains and snippets. The tool card keeps raw output available and doesn't fetch thumbnails.
- Assistant replies show clickable previews for supported project or session images across harnesses. Standalone links become larger previews; links within prose get a thumbnail beside the text. Remote image links offer a Preview button without contacting the host until clicked.
- Codex and Antigravity image-view tool cards show an uncropped local thumbnail beneath the summary row. Tool-card and Transcript previews share a snug, centered viewer capped at 80% of the window height. Hover to reveal Copy and Close icons in the upper-right.

- Assistant replies render fenced Mermaid diagrams in the transcript, with copyable source and a code-block fallback. Nimrod automatically tells the model about rendering in new Pi, Copilot, and Codex sessions and resumed Pi and Copilot sessions, without changing your messages.
- **Claude Code** bundles the official Agent SDK and uses your installed CLI; no separate SDK install is needed. The integration supports saved, named and temporary sessions, CLI history/Resume, exact-session Reload, rename and reviewed local deletion. Sessions support image input, coding tools, permission and question pickers, MCP inspection/reconnect and elicitation, model and supported effort/permission controls, subagent transcripts, edit patches, usage reports and advertised custom skills. Settings accepts a Claude CLI path override.
- **Antigravity** sessions use the installed `agy acp` CLI with shared text conversations, tool cards, permissions, advertised settings and commands, project history, exact-session Resume and Reload, and reviewed deletion of one conversation through the Antigravity CLI. Antigravity also exposes its configured MCP servers in the Status area and command palette, supports advertised image input and text steering, and presents ACP form questions for review. Permission requests and questions can be dismissed and reopened without answering. The retired generic ACP profile launcher is removed.
- **Recover draft…** copies a retained draft into a new session without sending it, including after Close when the harness cannot confirm saved history.

- The MCP inspector offers server-specific **Connect / Reconnect** in Copilot, **Reconnect** in Pi, and **Check connection** in Codex. Selecting a row does not run the action. The inspector updates from harness-reported status rather than assuming a successful request means the server is live.

- **Browse skills…** in the command palette searches invocable skills advertised by the connected Pi or Copilot session and inserts the selected invocation before the draft text without sending it.

- Pop-outs are automatically saved as **session notes** for saved Pi, Copilot, and Codex sessions. Find or delete captures in **Session notes…** from the command palette or session-row menu. Closing a note window keeps the capture and its trim; only windows left open restore automatically. Deleting a session removes its associated notes.

- **Pop out response** appears in the corner of an assistant turn on hover or keyboard focus. It opens the response text and code without reasoning or tool cards. Use the two-handle Markdown trim slider next to **Copy source** to keep and copy just the blocks you want. Click or grab a handle to select it; the filled handle is the one the arrow keys move. Bring the handles together for an empty preview. Saved Pop-outs remember the trim.
- Copilot asks whether to trust an untrusted project folder before the session becomes ready, including a restored session on project open. **Trust for this and future sessions** saves Copilot's native folder trust and reloads its configuration/plugins, including supported `.claude/settings.json` plugin defaults; **Continue without trust** leaves trust unchanged. Escape preserves the pending choice behind **Review folder trust**. Existing CLI trust is respected; no blanket tool approval is granted. Installed-runtime/native acceptance remains pending.

- **Diagnostic logs** in global Settings → Diagnostics provides an independent, opt-in metadata-only trace of Copilot startup/Resume, runtime identity, public model snapshots, context reads and Nimrod's context-window display decision. Correlated local files reuse bounded nonblocking logging and rotation without recording prompts, reasoning, tool contents or credentials, fetching extra metadata or persisting session state.

- **Customize Nimrod…** stages the built-in `/nimrod-extension` skill in the Composer, replacing the separate modal. Type it directly or find it in **Browse skills…**. Explicit Send includes version-matched extension guidance in one ordinary user turn; a bare invocation asks what to create or change. The Transcript uses the existing skill disclosure, and old customization messages remain readable.

- `nimrod --action reload-customizations [--project DIRECTORY] [--json]` reloads templates and card plugins in an already-open project window and waits for actual per-subsystem completion/errors. It never opens/focuses windows or restarts agents; missing targets fail, partial failures are explicit, and uncertain delivery never retries. Implemented for macOS/Linux; native installed-runtime acceptance remains pending.

- Experimental local HTML/CSS workspace layouts and Project bar templates, loaded from `ui/` beside global settings. Reposition the Session sidebar (including right-side resizing), bind live project/session values and arrange existing action buttons without replacing Nimrod's conversation engine. Bundled defaults use the same template API; invalid templates fall back with an application notice. **Reload customizations** in the command palette (bindable, no default shortcut) reloads both templates and card plugins for the current window without restarting agents, preserving mounted sessions, drafts, live bindings, controls and inspected cards. Invalid template reloads retain the current UI without skipping the card refresh. It replaces the separate reload actions; native acceptance remains pending.

- Linux developers can set `NIMROD_BUILD_DISTROBOX` in a gitignored `mise.local.toml` to have `mise run build` automatically use their chosen Distrobox. Builds already inside that container run directly; native Linux and macOS defaults are unchanged.

- **Default harness** in global and Project settings controls new sessions (initially Pi). New normal and temporary **with harness…** actions choose a harness for one session without changing the default, replacing harness-specific creation commands. **New named session…** always combines the name field and an inline harness picker in one modal, with Up/Down changing the harness without leaving the name field; its existing shortcut stays unchanged and the separate named-picker action is removed. The effective default—not the last-used harness—is preselected when eligible, and creation-picker dots move with keyboard/pointer selection rather than staying on that default; configuration dots still mark the applied value; choices reflect adapter capabilities, and unavailable or unsupported defaults ask for an explicit choice rather than silently switching. Existing shortcuts, conversations, Resume and Reload remain unchanged. Named creation now supports Pi, Copilot and Codex: Pi applies names at launch, while Copilot/Codex create then issue one native rename without blocking drafting. Adapter validation—including Copilot's 100-character limit—runs before creation. Naming failures retain the created conversation with a session notice for explicit retry; Resume/Reload/reconnect never replay the name. Native acceptance is pending.

- `mise run setup` installs the pinned toolchain, npm dependencies and the local `nimrod` terminal launcher in one command, without building or launching the app. Existing unrelated commands and shell configuration are left untouched.

- Codex slash commands include `/model`, `/rename`, native `/compact`, `/status`, `/pwd` (alias `/cwd`), `/ps`, and read-only `/skills` and `/hooks` catalogs. Model/name/compaction wait for idle; reports can run during work in accepted FIFO order. Compaction waits for its native item and terminal turn, not an empty acknowledgement. Skill invocation/toggles, hook edits and MCP login remain unsupported; native `/stop` is not aliased to Nimrod Stop. A pinned 65-command source inventory is available for broader audits. Pi, Copilot and Codex now share a required command integration interface and retained Command cards: accepted commands preserve drafts/reader intent, output stays in the invocation card, and uncertain delivery never retries. Pi's advertised extension/template/skill commands retain native execution; unsupported commands keep the draft. New fixtures are authored but unrun; installed-runtime/native acceptance remains pending.

- **Rename session…** in the command palette and native session-row menu changes connected Pi, Copilot and Codex conversations through their native naming APIs. Its default shortcut is **⌘/Ctrl+Shift+R**, while **⌘/Ctrl+R** remains Reload session; both are configurable in Keybindings. The current name is selected on open so typing replaces it immediately. Background renames preserve selection, recency and drafts; disconnected sessions require Resume, and unsupported runtimes or failures show session-owned errors without prompt fallback. Installed-runtime and native acceptance remain pending.

- Codex sessions through the installed CLI's native app-server, with explicit create/Resume, project-local history and drafts, streamed conversation/tool/reasoning cards, text steering and Stop, model-advertised image input, retained command/file approval and structured-question pickers, result-confirmed model/effort controls and reviewed spawned-thread tree deletion. Deletion includes archived/non-interactive descendants, protects affected owned writers and reconciles only confirmed removals; cross-project or ambiguous-fork scope is refused. Codex inherits its own authentication and policies; the experimental protocol surface is enabled without changing runtime feature flags or selecting Plan mode, and unsupported interactions show diagnostics with opt-in raw capture. Default-mode async questions also use the retained picker: answer while Codex works or after it finishes, dismiss/reopen with Escape, explicitly Ignore, or continue with another message. Native Plan controls and the complete CLI slash-command catalog are not exposed; bounded native-backed commands are available. Installed-runtime and native macOS/Linux acceptance remain pending.

- Copilot `/config` now provides inline leaf-key and typed-value completion for Copilot defaults, with typed pickers for model, effort, mode, context tier, Auto tier and default permission mode, and free-form values elsewhere. Container names such as `permissions` are no longer offered as editable keys. Settings use the public SDK write API with rejection handling and saved-value confirmation; new sessions honor the saved permission mode instead of always starting in Manual Approval, while current and resumed sessions remain unchanged. Nested keys use a pinned path-only compatibility catalog, and secure proxy passwords remain delegated to Copilot's native UI. Native acceptance is pending.

- Pi codemode activity now appears in one grouped tool card, with independently expandable child calls, a live completed/discovered call count and subtle progress bar, failure totals, and **Script** / **Output** disclosures. Saved children reuse the normal tool cards and personal overrides, with themed status dots and any retained input previews or errors; missing data adds no placeholder prose. Incomplete saved records remain marked in the group count.

- Copilot **Applying patch** calls now use a dedicated **Apply patch** presentation with a single-file path or concise multi-file count, green/red added/removed-line totals, colored requested patches and successful native Git diffs. Original inputs/results remain in raw disclosures; failed or interrupted calls never present the requested patch as applied.

- Copilot `/skills info` now completes the CLI's omitted skill-name interaction with a searchable harness-owned skill picker sourced from Copilot's public session catalog, then invokes the original slash command. `/skills list` and other read-only report commands continue through generic command output. Native acceptance is pending.
- Copilot `/session rename` now completes the CLI's omitted free-form name interaction with a Copilot-labelled input modal, then invokes the original slash command and relies on Copilot's authoritative title event. It does not dispatch a Nimrod rename action. Native acceptance is pending.

- Copilot SQL cards show the agent's description, lightweight results with compact write reports, optional reported statement/row counts and a syntax-highlighted query with Copy/Pop out controls, with original SQL and metadata retained in raw disclosures. They do not parse SQL into a task checklist. A [built-in card cookbook](docs/builtin-card-cookbook.md) documents Pi/Copilot presentations with real-session prompts, prerequisites and expected outcomes. New capture-backed fixtures are authored but unrun; native visual acceptance remains pending.

- Ordinary modals now apply in-app depth blur to the Nimrod content beneath them, including the first modal over the conversation and nested modals over lower dialogs, on supported translucent macOS windows. The CSS renderer follows the same effective 0–40 strength, live preview, Off/opaque and Reduce Transparency behavior as native background blur through one explicit mapping; AppKit and CSS remain perceptually calibrated rather than pixel-identical. Linux compositor blur cannot expose a portable strength to the webview, so modal depth blur remains off there pending an explicit app-owned contract and WebKitGTK verification.

- Global Appearance typography controls provide separate conversation/composer and code/tool-output fonts and sizes, searchable installed-font pickers with family samples and monospace-first ordering, a live preview and reset to system defaults. Choices synchronize across projects and pop-outs without changing interface typography or zoom; missing fonts keep their saved choice and use portable system fallbacks. Native macOS/Linux acceptance remains pending.

- Completed Copilot questions show a compact question/answer transcript card: a speech-bubble icon beside the question and an inset reply with a theme-accent line using the app's compact nested-quote spacing. Offered options appear as a numbered list in conversation typography, with exact raw inputs/output behind the disclosure; the separate Question picker is unchanged. Native visual acceptance remains pending.

- Composer keyboard hints brighten while their exact modifier keys are held in the focused prompt field, with no animation or layout shift. Shared hint metadata supports all integrations without inventing unsupported shortcuts; focus loss, session switching and input locks clear the emphasis.

- Copilot image paste, including image-only messages, shared thumbnails/drafts/auto-follow, in-place user-echo adoption and restored inline images. Model-advertised image support and limits are respected; busy sends keep the draft without inventing steering or queueing. Unavailable saved image bytes remain explicit. New offline fixtures are authored but unrun; installed-CLI and native macOS/Linux acceptance remain pending.

- Session pinning keeps chosen sidebar rows above unpinned sessions, with saved open-session pins remembered per project. Pin/Close controls reveal on hover or keyboard focus; pinned rows keep their pin visible. Native right-click menus offer Pin/Unpin, Close and capability-aware Delete for the clicked session without selecting it; Delete moves out of the inline row controls. Pin/Unpin is also a bindable command-palette action. Pinning and startup restoration prefer the top of the sidebar, scrolling only enough from the top to fully reveal a deeper target; unpinning preserves normal reading-position anchoring, and hidden/filtered targets do not scroll. Native macOS/Linux acceptance is pending.

- Copilot **Set permissions…** is a shortcut into the advertised `/permissions` command and choice picker. The action and composer slash commands use ordinary Command cards plus the generic queue's advertised live-use metadata; permission changes do not stop/resend work or answer older approvals. Future harnesses can contribute the same action with their own permission command. Native acceptance is pending.
- Configurable modal motion in global Appearance: **Subtle** fade/lift/scale and **Pixel dissolve** shuffled tile assembly with configurable pixel size, per-tile content blur and fading use a duration slider (default 500 ms); **CRT power-on** center-out scan (default 500 px/s) and **Hologram** top-down accent scan/trail (default 1000 px/s) use scan speed. Scan speed is independent of modal size and filtering retargets pixel edges without changing velocity. Pixel dissolve reverses on close, handles partial reveals without flashing the full panel, and completes immediately if filtering changes its opening layout. Duration/speed are remembered separately. Preview supports Close/Escape, reduced motion disables effects, and input/focus/settlement stay immediate. Inert exit copies animate after real closure and are cleared by new dialogs.

- Copilot plan review uses a retained action picker with a rendered Markdown preview, a marked harness recommendation and nested revision/optional approval feedback. Escape dismisses without answering; a **Review plan** banner reopens the request. Completed exit-plan calls show a compact read-only decision card with a disclosed plan summary and exact raw recovery. No extra prompt or composer replacement is involved. Native acceptance of the new review UI remains pending.

- Copilot SDK cards for GitHub MCP code-search results and repository contents, skill-name previews, and compact command/file/URL/MCP permission details with raw recovery.
- Choose model/thinking settings while connected even when the harness must wait to apply them. Deferred changes use one Queued/Steering-style shimmering transcript entry that updates in place when you choose again; the Status area shows only confirmed values, with no pending badge. Pi retains changes during work/compaction; Copilot applies at idle. Model/effort dependencies are revalidated and pending intent is cancelled on disconnect rather than replayed.
- Copilot session configuration now includes **Interactive**, **Plan** and **Autopilot** modes plus default/long context-window tiers. The Status area extends `model · effort` with mode, and the reported context limit opens **Select context window…** when that session supports changing it. Plan completion choices stay in the owning conversation.
- Copilot web-search cards with formatted answers, numbered citations and source titles/domains; fetch cards with compact linked page URLs, readable page/raw-source content, visible redirects/truncation/errors, and literal SDK permission requests. Web sections use compact headings and wrapping text/links. Web links open through Nimrod’s existing handler; original output remains available in Raw output.
- Compact Copilot cards for file reads, text searches and filename-pattern searches, with project-relative paths inside the project (absolute paths outside), path-then-line-range read summaries, query-first search summaries and cleaner plain-content results backed by exact raw-output recovery. Shared read/search presentation helpers are also available to external card plugins.
- Opt-in **[Transcript debug logs](docs/transcript-logs.md)** in global Diagnostics replace tool-only capture with full native conversation, history and request traces. Logs stay local with automatic rotation/retention; existing opt-ins are preserved and explicit setting changes migrate to the transcript-logging preference. Best-effort logging uses bounded frontend batches and one native MPSC writer without delaying session traffic or outgoing requests. Full buffers drop whole diagnostic records and report capture loss instead of blocking the app; fitting events remain whole. Native write failures are reported asynchronously and affect logging only.
- Built-in **New Copilot session** uses the bundled official Microsoft SDK 2.0.0 with your installed/authenticated CLI (declared compatibility: 1.0.113) and supported Node. SDK sessions reuse the shared transcript, drafts, permissions/questions, tools, notifications and model/thinking controls, with exact-ID Resume and confirmed-only permanent SDK deletion. Close preserves history/drafts; failed or uncertain sends/deletes never replay. The previous Copilot integration is removed; its old stored drafts/history are not deleted or migrated. Harness labels are simply **Copilot**, and the new-session hint is concise. Pi stays the default for New; generic ACP infrastructure remains internal, with no palette creation/options actions, keybinding entries or restored ACP sidebar sessions. SDK fixtures, packaging and native macOS/Linux acceptance are pending; Windows SDK launch, SDK/ACP Restart and ACP images remain unavailable. Copilot slash commands are discovered/invoked through the SDK, with aliases, advertised argument hints/choices, harness-requested modal selections and labelled transcript output; new commands using supported result/effect kinds need no command-specific handler. Because CLI 1.0.98's bare `/model` and `/models` SDK invocations omit the terminal picker and exact catalog input completes without switching the live session, Nimrod supplies Copilot's enabled-model catalog before invoking the original command, then completes an exact catalog selection through Copilot's SDK and authoritative reconciliation; this remains independent from Nimrod's model action. Model and Plan-model effects complete through the harness transaction, including live model/effort application, authoritative reconciliation and SDK persistence finalization. Unknown/unsupported operations never fall back to chat; model-enabling and unknown dialog/effect kinds fail explicitly. Command fixtures are authored but unrun; native acceptance remains pending.
- Public card-plugin presentation/shell-output helpers, explicit harness/agent targeting and mount-time applicability, preserving legacy plugins as Pi-only by default.

### Changed

- The Status area shows Pi subagents and Claude Code background tasks beside the main agent’s activity, with a separate spinner so you can tell when the main agent is ready for a message.

- Align session usage metrics across harnesses: show context as a percentage of the reported window, refresh Claude Code context automatically, and omit unreported cost and auto-compaction state.

- Opening a project restores session rows, pins and drafts without selecting or connecting a conversation. Sidebar collections hide unrelated conversations, and Reload customizations keeps the selected collection when it remains available.

- The Project bar places the settings gear after the project path, centers the session title, and groups the harness indicator with Reload and Delete on the right.

- **Review extensions** asks about undecided extensions when opening a project. Approve or deny each package once for that project; decisions persist across edits, and dismissed entries return on the next project open.

- Background refreshes for extension collections keep the last results and refresh button steady. Initial loads and manual refreshes still show progress.

- Creating a session from an extension collection now opens the named-session form with the suggested name selected for editing before you create and link it.

- Claude Code now updates changed Transcript rows while streaming instead of revisiting the full history on every paint. The Composer reuses unchanged slash suggestions, and Session sidebar collections skip layout when refreshed items and links are unchanged.

- Opening **Select theme** or importing a theme no longer parses the complete bundled catalog. Preview remains immediate.

- Keep keyboard focus on an MCP action while its status updates, returning to the filter if the action disappears. Pending decision buttons become available again after a blocking dialog closes.

- Group consecutive reasoning and/or tool cards into an Activity card, leaving progress updates and responses visible. Expanding it reveals cards in their original order. Summaries always start with **Activity**, keep failed or stopped calls visible, and list distinct tool names for tool-only groups.

- Claude Code groups subagent output and background-task outcomes in collapsed Tool cards, showing identical reports only once inside the card and leaving the main assistant’s answer visible.
- Claude Code supports native steering and queued follow-ups, including image attachments, on compatible CLI versions. Idle sends retain their delivery preview until confirmed; Stop withdraws waiting skill commands without clearing Claude’s native queue. Session diagnostics and background results remain visible after a turn ends.

- The Session sidebar and session pickers show compact relative times such as `26m`, `3h`, and `60d`, while keeping **Just now** for the first minute.

- Open the read-only **MCP servers…** inspector for Pi, Codex and Copilot from the command palette, a configurable shortcut or the inline Status area count. The count is hidden when zero or unknown. Reopen the inspector for a fresh snapshot; there is no Refresh button or help footer on populated results. `/mcp` is no longer a Nimrod composer command; other slash commands and completion stay available.

- Copilot's context usage line can show a provisional catalog window (for example `0% / ~128k`) before session metadata is initialized. It uses the selected model's advertised budget for the reported tier, or previews the standard-tier budget when the session tier is still unknown. Hover identifies both the catalog source and any tier uncertainty; the actual session limit replaces it immediately. Unknown utilization remains unknown; configuration changes cannot reuse stale capacity. Copilot's `contextTier` default in `~/.copilot/settings.json` is documented for future sessions.

- Codex connects to the CLI's managed local daemon instead of launching competing app-server writers, allowing Resume of threads already owned by that daemon. Close, window close and quit detach only Nimrod's clients; Reload reconnects the same thread without restarting shared work. Stop remains an explicit thread interrupt. Replayed approvals wait for validated identity and retire when another client answers; uncertain deletion outcomes retain their safety fence. Shared interface signatures and Pi/Copilot lifecycle behavior are unchanged. Installed-runtime and native macOS/Linux acceptance remain pending.

- Settings extends value-plus-Change… pickers to autocomplete acceptance, zoom, modal animation, auto-follow and font controls; current values no longer look like dropdowns. Notification/logging/performance booleans use direct Enabled checkboxes. Shared outlined utility buttons make Settings, Keybindings, actionable notices, edit-preview Copy/Wrap, operation Cancel visibly clickable. All Status-area buttons use a borderless ghost style with hover and keyboard-focus feedback; navigation, disclosures, primary actions and informational metrics retain their roles.

- Runtime defaults stay as PATH-resolved command names (`pi`, `node`, `copilot`, `codex`) instead of installation-specific Pi/Node paths or mise-selected versions. Saved global/project overrides are preserved.

- Project settings makes its scope and global inheritance explicit. Runtime uses blank fields with inherited-path placeholders; clearing a field on blur or Enter removes its project override. Theme/autocomplete retain **Inherited** / **Project override** labels and **Remove override** controls. Settings files use compact, copyable project/global paths; app-managed state and card-plugin counts no longer clutter Project settings.

- Settings replaces the color-theme dropdown with **Change theme…**, opening the existing searchable **Select theme…** action with live previews. The saved theme sits beside the button; project theme/autocomplete rows use a separate provenance column, collapsing below values in narrow panes. Settings utility buttons—including Global Settings, Change theme, Remove override and Copy path—have visible outlines before hover, while Back stays a text navigation control. Import and removal stay in Global Settings.

- Subtle modal opening keeps background blur steady while fading the dimming and panel, improving Linux entrance smoothness with translucency. Closing retains its blur fade; the attempted steady-blur exit was reverted after a reported regression.

- Close and Delete now discard the local entry and draft/attachments when a harness confirms there is no saved history, including empty Copilot sessions that cannot be restored after restart. Saved or uncertain history still preserves drafts on Close. All harness integrations supply the same required recoverability interface; shutdown is rechecked in case it saves history. Native acceptance remains pending.

- Shell cards across Pi, Copilot and Codex use one unlabeled, soft-wrapping output viewport with closed Raw inputs/Raw output disclosures underneath. Matching final output preserves live ANSI colors without duplication; replacement output remains authoritative and supplied nonzero exit diagnostics stay visible. Copilot’s final preview/metadata stays in Raw output rather than a second result block. The shared component also covers retained ACP execute cards and plugins that use it. Native visual acceptance is pending.

- Runtime executable paths now save individually when you leave an edited field or press Enter, without a Save button. Typing does not save every keystroke; invalid fields do not block other paths, pending writes preserve newer edits, and changes apply only to new sessions.

- Settings has a quieter, more compact layout: restrained category navigation, grouped preference rows, shorter sliders, and paired font/size controls with an integrated live specimen. Detailed appearance help and configuration-file paths use expandable disclosures. Global Settings defines defaults without an open-project override inventory; inspect and reset overrides in Project settings. Override semantics and immediate preference behavior are unchanged.

- **Reload session** replaces **Restart session** and now supports Pi, Copilot and Codex through a required integration interface. The Project bar, palette and ⌘/Ctrl+R reopen the same saved conversation, retaining drafts without replaying work or affecting other sessions. Pi/Copilot replace the owned agent process; Codex reconnects its client to the shared daemon. Existing custom shortcuts remain effective. Copilot/Codex installed-runtime and native acceptance remain pending.

- New persistent Pi sessions show **Pi** immediately instead of **Pi · awaiting first save**. Reload still waits for verified saved history, with the reason in its tooltip; temporary sessions remain explicitly labelled.

- Resume and Delete sessions now discover project history from every supported available harness, including sessions created outside Nimrod without prior project association. Sources load independently; unavailable harnesses do not block other results. Discovery continues during deletion review, buffering new results until return while preserving keyed rows, highlighted identity and reading position. Deleting the highlighted row selects an existing neighbor rather than a newly arrived session.

- Modal action footers no longer have a separator line. Custom-answer and other host text-input dialogs now start at one line, grow with their content, and use Enter to submit / Shift+Enter for a newline, like the composer.

- Codex async-question answers now use the same speech-bubble question and inset, accent-lined reply as Copilot question/answer cards, with the exact original message behind a disclosure. Native user-message identity and delivery behavior are unchanged across live answers and saved history.

- Codex and Copilot Question pickers distinguish offered answers with bullets, custom answers with a pencil, and supported Ignore actions with a circle-slash, with a small gap before utility actions. Labels, filtering, keyboard controls and dismiss-and-resume behavior are unchanged.

- Card-plugin targets accept explicit integration identifiers. Unrecognized tool sources keep generic/raw rendering instead of inheriting Pi-specific cards; existing bundled presentations remain available through integration registration. Owning sources persist through retained/hidden tool updates, preserving rich renderers instead of incorrectly latching to raw fallback.
- Harness-contributed project commands use project-bound handlers through the command palette and shortcuts without requiring an open session; metadata without an available handler remains unavailable.

- Linux no longer shows a File/Edit/Window/Help menu bar. Open project, Quit, window actions and About are available in the command palette; Ctrl+O and Ctrl+Q are configurable, including in Settings and pop-outs. Quit uses the existing whole-app shutdown path. Native title-bar controls, context menus and macOS menus are unchanged.

- Copilot skill invocations now use the same collapsed skill disclosure as Pi, with instructions and injected context inside and arguments visible below. Successful recognized invocations no longer leave a redundant command card; both integrations share lazy rendering and retained disclosure behavior.

- Slash-command argument guidance now appears inline: muted placeholders stay out of the draft, and advertised choices support ghost-text prefix completion with Tab and Up/Down cycling. **Settings → Interaction → Accept autocomplete with** defaults to **Tab only**, so suggestions never hijack Enter; **Tab or Enter** also accepts partial/selected completions while exact matches submit directly. Global defaults and project overrides apply live to command names and arguments. Optional skills can be invoked bare; palette/modal selection and composer submission/newline bindings are unchanged. Native appearance verification is pending.

- Failed Copilot slash-command cards now show only the concise harness error inline with wrapping text, removing redundant Failed/disclosure UI and transport/retry boilerplate. Unknown outcomes retain their explicit status and diagnostic details.
- Completed Copilot slash-command cards now remain immediately before the output they produced instead of settling below that result. Pending placement, reader position, focus and command execution are unchanged.

- Nimrod is now licensed under GNU AGPLv3 only instead of MIT. Third-party licenses and previously granted MIT permissions are unchanged; see [License](README.md#license).

- Copilot questions now use a sequential Question picker instead of an inline form above the composer. **Enter your own answer…** opens a nested input modal, like permission denial feedback. Escape dismisses without answering; a session-local **Answer question** banner reopens pending questions. Drafts stay untouched, and background questions never replace another dialog. Native acceptance remains pending.

- Translucency always applies to the whole window: translucency controls now consist of background opacity and blur, with no area selector. Legacy sidebar-only settings are ignored without rewriting the settings file; 100% opacity and Reduce Transparency keep windows opaque.
- Configuration changes and Pi steering/queued messages share Operation cards: stable uppercase titles, a shimmering bottom-pinned stack while pending, and normal transcript flow on completion. Steering now pins too; delivered steering/queued turns retain their runtime titles. Failures use red accents and error disclosures; unknown/not-applied outcomes use grey accents and optional details without duplicate banners. Safely withdrawable configuration changes offer Cancel in the card and command palette; Pi messages do not imply unsupported individual queue cancellation.
- Copilot permissions use a sequential command-palette-style picker with a remaining count and no close/reopen between decisions. Escape dismisses without answering; a persistent session-local **Review requests** banner reopens the queue. Denial feedback uses a nested input modal without resizing the picker. Scope-labelled choices can remember file access, reported command identifiers, exact MCP tools or URL domains for the session; URL-domain approvals can explicitly persist across sessions. Search requests use accurate titles, and the ambiguous permission Cancel request button is removed. Managed/sandbox-escalation requests remain one-time only; directory-only/saved-project grants and native acceptance remain pending.
- Independent errors/warnings now appear as separate, deduplicated banners with their own actions and dismiss controls, rather than collapsing behind a count/disclosure. The pending-permission banner stays first above the independently scrolling session error list; session/application ownership and per-banner Details remain unchanged.
- Palette and shortcut availability now distinguish application, project and selected-session actions. Project actions such as New remain available with no selected session; harness-specific actions appear only when the selected session contributes them.
- Model and thinking-level actions now use consistent descriptions across Pi and Copilot. Model pickers remove numbered prefixes and use stable model identities: Copilot shows friendly names with model IDs as detail, while Pi shows reported names with providers as detail.
- Copilot's Status area shows estimated USD equivalent of reported session AI credits and compact context utilization (`25.5% / 125k`), with AIC totals, coverage and full context counters in the tooltip. Fresh sessions keep provisional zero cost/utilization across empty startup reads until the first valid Send or live agent activity; reported values and actual errors replace the corresponding seed. Resumed sessions start unknown and share the same metadata update path. Missing fields use `—`, partial totals stay qualified, and optional usage reads never block chat.
- ACP command permissions use a compact **Run command · description** summary, exact command previews without duplicate metadata, and collapsed raw details below the existing permission buttons. Long descriptions wrap without truncation; unsupported operations retain the literal fallback.
- Experimental ACP plugins distinguish tool names (`tools`) from protocol categories (`kinds`); early POC category-based plugins must move their matching to `kinds`. Agent-specific matches take precedence over generic ACP matches.

- macOS release downloads and Homebrew installation target Apple Silicon only; Intel downloads are not provided.
- GitHub release notes use reviewed changelog entries, with Unreleased snapshots for prereleases.

### Fixed

- Copy web and file destinations from the Transcript’s right-click menu, including from local image thumbnails. Local links and Markdown image embeds preview supported images inline regardless of filename or directory. When an image is both embedded and linked in the same Markdown block, the separate link stays clickable without repeating the preview. Remote previews still require a click.

- Codex Thinking level accepts `persistent` and other effort levels advertised by the active model.

- Drag the image viewer by its title bar; it opens centered each time. Viewer controls hide over the backdrop, and the thumbnail’s Copy icon is smaller.

- Adjacent Transcript image previews no longer touch, and closing the viewer no longer leaves a focus border around the preview.

- The answer field in agent question modals shows a complete focus border, including when reopening an unanswered question.

- Transcript image links preview correctly when the project path uses an equivalent directory alias, such as `/home` versus `/var/home`. The shared image viewer fits the whole image above its controls and can copy the full-resolution image to the clipboard.

- Free-text-only agent questions open directly with a focused answer field and **Submit answer**, skipping the one-option picker.

- Claude Code sessions with no resumable history now explain that state without offering futile retries. Delete can remove the local sidebar entry and extension links without touching drafts, notes, or Claude history.

- Extension collection search no longer requests text suggestions, and the compact edit icon sits beside the title in standard collection rows.

- Fixed activity spinners freezing during two-finger scrolling on macOS, even when the pointer was over the Project bar.

- With **Tab or Enter** autocomplete, Enter no longer accepts a replacement argument just because you selected an earlier choice before a catalog refresh or reconnect.

- Closing a temporary session releases its unsent image storage, including when an image is still being prepared. Status area controls, usage actions and queue Restore buttons now respond when mounted into another document.

- Preserve the Session sidebar’s reading position and focus when updates arrive together. The command palette now scrolls to the selected result after the new rows appear, including when a pending decision opens.

- A picker shortcut immediately after closing the command palette no longer gets lost. **Set permissions…** opens the advertised permission choices, and canceling queued configuration returns focus to the prompt.
- Keep the reading position if you scroll a tool’s output before its first automatic scroll finishes. Align theme descriptions with their titles during live preview.

- Antigravity questions and Claude Code multi-select and MCP form questions now show choices directly, with dedicated answer fields and footer actions instead of a command filter. Escape preserves edits for **Answer question**. Claude Code mixed single- and multi-select batches advance without racing dialog close.

- Antigravity reasoning cards stop spinning when the agent moves on to a tool or response, rather than waiting for the whole turn to end.

- Restored Copilot sessions use their saved name instead of falling back to the first message when the rename event isn't in the transcript.

- Show Claude Code skill invocations inline once their turn starts, instead of pinning the command through the entire run. Claude Bash cards use the shared shell layout, and multiline commands show a one-line preview with full inputs preserved in the disclosure.

- Claude Code sessions load project and local configuration, restoring project instructions, skills and MCP discovery without a separate Nimrod trust prompt.

- Copilot configuration changes still queued when the session disconnects are marked **Not applied**, not **Failed**. They are never replayed on reconnect.
- Claude Code shows background-task outcomes and automatic follow-ups in the Transcript instead of asking for permissions while apparently idle. The Status area shows reported background work, and Stop works during follow-up turns.

- Claude Code sessions honor the default permission mode in your Claude Code settings, including `bypassPermissions`, instead of always starting in Default. The status area shows the active model name, thinking level and permission mode before the first message.

- Codex resumes large transcripts in smaller pages and accepts larger individual daemon messages. Messages still above the receive limit get a specific error without discarding the draft or replaying input.

- Keep the Transcript pane from scrolling sideways. Long text and links wrap, while wide code blocks, tables and tool output can still scroll independently.

- Automatically resize oversized pasted still images to fit the session’s attachment limits. Paste failures are shown only in the originating session.

- Paste and preview images in a working Antigravity session. Antigravity and Codex keep image drafts intact until you explicitly send them when idle or remove the attachments to steer with text.

- Restoring saved sessions no longer triggers repeated **Reference windows** errors from sidebar metadata being sent with the session identity.
- Codex sessions can reconnect when the daemon still reports an error from a previous turn. Reconnect opens the original thread without replaying the failed prompt.
- The Codex MCP inspector uses the same status report as the TUI’s `/mcp` when the detailed inventory omits a server’s runtime state, while keeping tools and resources visible.
- Copilot sessions no longer disconnect on open because the MCP count request includes the standard diagnostics flag. The inspector shows **Unknown** instead of labeling enabled servers `not_configured` when the snapshot does not establish their connection state.

- Agent Question pickers no longer hide **Enter your own answer…** when typing text that matches no offered choices. Free-form answers remain reachable even for questions without choices, and text typed in the picker carries into the custom-answer modal for submission. Harness restrictions on custom answers remain respected.

- Copilot's context-window picker no longer marks Default context as selected when the tier is unknown. Both tier details use prompt budgets consistent with the Status area, rather than a combined maximum context size. Reported limits override only the model/tier they belong to; unknown-tier measurements cannot be cached as Default context.

- Copilot now bundles Microsoft Copilot SDK 2.0.0 with protocol-4 support (declared CLI compatibility: 1.0.113), resolving the earlier SDK protocol mismatch with protocol-4 CLIs. Nimrod preserves explicit spawned-CLI ownership, streaming, approvals and exact-ID Resume through the SDK's new configuration API. Protocol-3 CLIs, including 1.0.112 pinned for the earlier workaround, must be updated or replaced in Runtime settings. Installed-CLI/native acceptance remains pending.

- Restore macOS builds after a shared-pointer import used by single-instance startup was removed; the import remains macOS-only to avoid unused-import warnings on Linux.

- Text selection uses a shared contrast policy across all themes, including imports: subdued highlights are strengthened and unreadable text colors repaired against content, input, code and widget backings. A WebKit-safe, near-opaque highlight prevents colors disappearing against dark Linux surfaces, including Sweet Dracula. General text-selection colors take precedence over editor-specific colors; missing colors use a subdued accent rather than a full-strength focus fill. Window translucency does not fade highlights; source palettes and selected-row colors are unchanged.

- Reopening a project now reconnects its selected Codex session automatically, like Pi and Copilot, without an extra sidebar click or sending a prompt. Background restored sessions stay disconnected. Startup selection policy is application-owned rather than adapter-configurable, so future harness integrations inherit the same behavior.

- Codex history keeps host/Distrobox project paths separate without trusting the daemon's alias-normalizing cwd filter, preventing sessions from appearing in a project that cannot resume or delete them. Resume validates exact saved-project membership before attaching and accepts only native-verified equivalent runtime paths; deletion remains exact-project scoped. Path errors now include expected/reported directories. Existing drafts/layouts are not migrated or purged; native acceptance is pending.

- Empty composer prompt fields no longer expose a horizontal scrollbar on Linux; wrapped text and vertical scrolling remain unchanged.

- Codex model and thinking-level changes now update the live thread instead of trying to resume saved history, avoiding “no rollout found” in new sessions before the first message. Changes require native settings confirmation; no prompt, replacement session or reconnect is used. Installed-runtime acceptance remains pending.

- Empty projects no longer show the obsolete “PoC” placeholder in the Project bar. The harness label appears only when a session is displayed.

- Deleting the last open session clears its name and tooltip from the Project bar, including repeated deletion through **⌘/Ctrl+Shift+Backspace**.

- Selecting a session with a pending question or permission request now restores conversation focus before opening its picker, avoiding a stranded sidebar focus outline after answering or dismissing it. Keyboard-focus indicators remain available.

- Settings dropdown fields use the app's theme colors instead of Linux's native grey select surface, with a matching arrow and preserved native keyboard controls.

- Copilot Close/Delete recoverability checks now pass the native IPC validator instead of failing with “Unsupported Copilot SDK bridge operation.”

- Missing harness executables no longer produce unrelated Resume/Delete history errors. Startup discovery hides unavailable harness actions while preserving existing session rows and drafts; installation changes require restarting Nimrod.

- Copilot `/config model` and other settings no longer fail with `settings.validate is not a function`. They use the SDK's public settings write API and retain saved-value confirmation; failed or uncertain writes are not retried.

- Delete session loading and deletion progress now use the same compact, accent-colored spinner as the Status area.

- **Delete session…** smooths over Codex's non-persisted-session case: after confirmation it stops the owned runtime and removes the local row and draft, without sending a prompt, requiring Resume or directing users to a different Close action. Exact native lookup protects saved empty threads hidden by Codex's history list; history saved during shutdown follows native deletion. Failed/ambiguous lookups, failed stops and uncertain native deletion still retain local state.

- Copilot command cards preserve ANSI colors (including green Elixir test dots) by preferring live shell chunks over overlapping colorless progress snapshots, without duplicating output. **Raw output** no longer repeatedly appears/disappears: once needed, its disclosure stays available through completion with its current exact output and expansion state preserved.

- Codex Close handles an already-exited owned process whose zombie-only macOS group rejects SIGTERM: it reaps the observed child and confirms group disappearance without re-signaling a recycled group ID. Genuine live-process/permission failures still retain ownership. Native post-fix acceptance remains pending.

- Codex reconnect preserves the exact native thread ID and local draft instead of silently replacing untouched threads. Retired private continuity markers no longer authorize replacement; Reload waits for native confirmation, not a returned runtime ID; deletion validates its target independently through the native catalog. Missing-rollout errors explain the native limitation without falsely claiming history is saved, and retain full cleanup diagnostics in Details. Codex's zero-message persistence/discovery limitations also affect its native CLI; Nimrod does not force a save or fabricate native history.
- A single expanded session notice keeps its complete outline and rounded corners while long diagnostics scroll, rather than clipping the banner's lower border. Multiple independent notices retain their separate borders.

- Reload session clears its old-runtime notices when the replacement starts, preventing recurring errors from accumulating duplicate banners. Cancellation and failed shutdown retain existing errors; other sessions and application notices are untouched.

- **Delete session…** now works for brand-new unsaved Pi sessions and temporary sessions by closing them normally. The action uses the same label across Pi, Copilot and Codex; sessions already saved at creation still use their harness's reviewed deletion operation, even before the first message.

- The Delete sessions picker now sorts saved sessions newest first, matching Resume session across harnesses instead of retaining source discovery order.

- Session deletion now defaults to Delete after a slower preview becomes ready, just as fast previews do, instead of leaving automatic focus on Cancel and making Enter silently cancel. Keyboard/pointer interaction during loading still preserves the chosen focus.

- Explicit Resume validates and recovers the selected identity before reusing an open row, including quarantined Pi sessions. Restoring deliberately disconnected sessions no longer creates a false connection-error notice from the view's local mount handshake.

- Retired Pi startup attempts are rejected before identity binding, buffered packet replay or initialization, with cleanup scoped to the original child. Native acceptance remains pending.

- Codex startup/Resume now binds saved drafts through shared storage without harness-specific namespace allowlists, and confirmed deletion clears only its target scope without touching Pi/Copilot drafts. Late startup cleanup stays bound to the original process rather than a replacement connection. Startup errors remain visible when owned-process cleanup also fails; cleanup Details and opt-in logs include the original cause and native signal/exit phase instead of replacing it with a bare permission error. Post-fix native acceptance remains pending.

- Removed the dark strip beneath the last queued message or other bottom-pinned operation card, preserving spacing between cards.

- Linux's GTK title bar joins the app content without the desktop theme's bottom border; native window controls, the outer frame and the themed Project-bar separator are unchanged.

- Session-switch and Project settings shortcuts recognize shifted brace/comma key events when the webview omits physical key codes; recording uses the same normalization, without changing typing, AltGr or saved bindings.

- Transcript disclosure arrows now use SVG triangles instead of clipped squares to avoid transient vertical-edge artifacts reported on Linux. Native visual confirmation remains pending.

- Linux GTK title-bar buttons now receive clicks instead of having them intercepted by the title-bar wrapper, restoring native Close, Minimize and Maximize actions, including in Settings.

- Linux's GTK-drawn native title bar now follows each window's Nimrod theme and background opacity, including live previews, instead of staying desktop grey. Native window controls are retained; window-manager-drawn title bars remain desktop-controlled.

- Local Linux builds now select an executable build instead of macOS app packaging and stage the compiler helper and runtime resources alongside it.

- Copilot Autopilot now clears Working after accepted task completion followed by idle, even when the selected mode stays Autopilot. Idle-only commands and queued configuration resume, completion is reported once, and the accepted task summary supplies notification text when no final assistant response follows. Intermediate pauses, rejected completion, Stop and errors retain their separate semantics.

- Copilot sessions now explicitly enable the harness's native configuration discovery on creation and Resume, addressing project skills missing from the session catalog without adding Nimrod-owned skill scanning or search paths. Installed-CLI verification is pending.

- Advertised Copilot slash commands queue while the agent is working instead of rejecting the submitted draft. The FIFO head executes during work when fresh metadata advertises `allowDuringAgentExecution`; otherwise it waits for terminal idle. Switching sessions, Stop or disconnect withdraws undispatched commands without replay. New offline fixtures are authored but unrun; native acceptance remains pending.

- Keep Pixel dissolve's fade mask aligned with the full modal at different zoom levels, avoiding an undersized reveal that pops to the final size when the effect ends. Decorative animation layers fill their viewport without oversizing it.

- Image messages retain transcript auto-follow when decoding expands the turn after sending, including delayed old-bottom scroll events arriving after Send's follow frames, without overriding later upward scrolling. Pi's image coordinate-scaling notes are hidden in user turns; prompts and saved history are unchanged.

- Session deletion confirmation immediately disables both actions and replaces the tree body with a spinner and stopping/deleting status, without waiting for a native/harness response. The review no longer shrinks or recenters during progress; the disabled Delete label and review's layout footprint stay stable until the shared animated close.

- Appearance sliders show their theme-accent filled track immediately on opening Settings and after external value/theme changes, rather than waiting for the first adjustment. Duration, background opacity and background blur share the same track presentation; keyboard and save/preview behavior are unchanged.

- macOS background opacity and blur are independent: a 0–40 blur slider replaces the tinted frosted-material toggle, preserving sharp transparency at zero blur. Both sliders preview across windows; older frosting settings remain compatible. Blur-only changes no longer reapply the native theme/title tint, and a practically transparent backing keeps the normal macOS shadow path instead of the fully clear backing implicated in square-backdrop artifacts. Replaced the native radius setter that flashed grey when enabling blur with a tint-free material-backed effect covering content and the native title bar. Zero removes the effect completely; native layer-rebuild failures fall back to plain transparency with a window-scoped notice. Linux blur remains compositor-controlled.

- Copilot `/permissions allow-all` uses the generic live-capable command path instead of reporting that Copilot must be idle. Command recognition, native admission and fixtures use the runtime's advertised `allow-all` spelling, correcting the earlier `allow-any` mismatch.
- Accepted configuration cards stay in normal transcript flow instead of following new output at the bottom. Changes confirmed before the first message remain at the start; coalesced updates and background sessions preserve the confirmation-time position.
- Copilot no longer offers or accepts session-wide shell/file-write approval when the runtime disallows it or omits its capability flag. Shell session choices use a concise label with parsed command context and exact approval scope in searchable secondary details, without implying arbitrary-argument access or broadening the returned identifiers.
- Copilot context-window changes refresh usage after configuration settles rather than caching an intermediate budget under the new tier. Long context keeps the model’s advertised maximum in the picker, and pending-model details no longer reuse another model’s limits.
- Copilot Autopilot keeps Working state, pending questions, tool cards and queued configuration across intermediate idle events instead of prematurely announcing completion. Explicit aborts finish as Stopped, repeated terminal events do not repeat completion, and plan approvals are validated against the owning request's offered actions.

- Copilot model, thinking-level, mode and context-window changes no longer fail with “Unsupported Copilot SDK bridge operation” and disconnect the session before reaching Copilot.

- Copilot's built-in GitHub MCP web searches now reach the rich answer/citation cards instead of the generic MCP fallback; unrelated MCP query tools retain their own presentation.
- Reopening a project now reconnects its last selected Copilot session through the shared selected-session lifecycle, without sending a prompt or connecting other restored Copilot rows.
- Model-picker names and secondary details stay aligned when the current-value marker is present.
- Empty assistant text/reasoning entries no longer leave orphaned accent lines and gaps between cards, including Copilot tool-only messages. Streaming text reveals the same retained entry without rebuilding tool cards.

- Copilot model/thinking changes no longer lose an idle/readiness transition while another configuration update is settling, preventing a queued transcript card from remaining pinned indefinitely. Configuration titles use the same Queued/Steering shimmer treatment, and truly unavailable selections report through the session notice banner instead of creating pending progress.
- Copilot reconnects fetch context usage independently of restored credit totals, without sending another message. Unavailable cold-session context remains visible as `— / —` beside cost, and late snapshots cannot overwrite newer live context or model changes.
- Copilot permission choices use the CLI’s decision variants (`approve-once`, `reject`, `user-not-available`) rather than legacy outcome values that caused real tool failures. Only explicit approval choices authorize requests; remembered grants use labelled, request-validated scopes and are never inferred.
- Copilot tool errors show their native message instead of JSON, streamed inputs update the eventual execution card, and late metadata no longer restarts or degrades completed cards.
- Bare Copilot slash commands with advertised argument choices open a searchable picker before execution, rather than relying on the SDK's default command result to request one. Explicit arguments still run directly; Escape invokes nothing. This covers `/permissions` without hardcoding a permissions menu.
- New Copilot sessions honor Copilot’s SDK-reported model/effort preferences independently at creation, omitting unset values rather than guessing defaults. Unknown values show lowercase `default model` / `default effort` before the first message; actual session values supersede creation inputs. Resume preserves saved configuration without applying current new-session defaults.
- Copilot transcript debug logs include streamed tool inputs and native permission request/completion events, correlate nested permission tool IDs, retain the reported runtime version, and safely record callbacks received before session identity is known. SDK logs remain partitioned separately from Pi and dormant ACP logs.
- Copilot SDK session snapshots, web citation offsets and the shell's self-referential command-choice initializer retain explicit types, fixing TypeScript compilation after the SDK migration and slash-command integration. The configuration snapshot reader has a distinct name from the session's public configuration interface, fixing the subsequent duplicate-member compilation failure.
- Bundled Copilot card adapters recognize the CLI’s reported `Copilot` agent identity, including the existing command-output adapter.
- Resume session sorts Pi and Copilot history together by displayed recency rather than grouping by source/catalog order. Shared session rows show the harness immediately after the date, below the title.
- ACP retains nullable tool patches and consecutive rich-content blocks, applies permission patches in wire order without overwriting newer tool updates, restores configuration controls after working turns, and drains agent output while writing large requests or stopping.
- Disabled or revoked card plugins cannot run applicability callbacks through old catalog entries while a reload is pending.
