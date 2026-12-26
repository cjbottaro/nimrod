# Command palette

**Capture performance report** saves local timing data for a slowdown, after enabling Settings → Diagnostics. It has no default shortcut; the saved path appears in Diagnostics. See [Performance reports](performance-diagnostics.md).

**Reload customizations** rereads the current window's [layout and Project bar templates](ui-templates.md) and reactivates approved [project extensions](project-extensions.md). It refreshes [card plugins](card-plugins.md#startup-reload-and-caching), using cached bundles when unchanged. It does not restart agents, reload the webview, send prompts or rebuild inspected cards. A template error keeps the current UI without skipping the card refresh; each subsystem reports its own errors. It has no default shortcut; assign one in [Keybindings](keybindings.md). The same operation is available through [CLI actions](cli-actions.md).

Open with **⌘/Ctrl+Shift+P**, type an action or description, then press Enter or click a result. Commands show a short description and their effective shortcut; unbound actions leave the shortcut space empty. Every palette command is bindable; actions such as **Select theme…**, **Select mode…** and **Select context window…** have no default shortcut.

## Linux application actions

Linux uses the command palette instead of a File/Edit/Window/Help menu bar. **Open project…**, **Quit Nimrod**, **Minimize window**, **Maximize / Restore window**, **Close window** and **About Nimrod** are available here, including from the welcome window. Ctrl+O opens a project and Ctrl+Q quits; both can be rebound or unbound in [Keybindings](keybindings.md). Quit shuts down the whole app unless invoked from a [separate project desktop app](projects.md#project-desktop-launchers-linux-wayland), where it closes only that project window. Close window always affects only that window. Native title-bar controls and session-row context menus remain. macOS keeps its normal native menu bar.

## Customizing Nimrod

**Customize Nimrod…** inserts the built-in `/nimrod-extension` skill before the active Composer draft and focuses it without sending. Press Enter to submit; a bare invocation asks the agent to clarify what to build. It has no default shortcut; see [Customize Nimrod](customize-nimrod.md).

## Harness-aware commands

**New session**, **New named session…** and **New temporary session** use your global/project default harness (initially Pi). The normal and temporary **with harness…** variants explicitly select a harness for one creation without changing that default; these two variants are bindable but initially unbound. **New named session…** always combines name and an inline harness list in one modal. Up/Down changes the harness while the name field keeps focus; typing preserves your selection. The effective default is selected when eligible, never the last-used harness. See [session creation](sessions.md#create-a-session). ACP creation/options actions are not exposed. Switch includes open sessions; Resume combines registered project history sources. Delete uses each harness’s [reviewed removal operation](sessions.md#delete-several-conversations); unsupported history is omitted. Model/thinking/mode/context-window and Pi MCP commands reflect the selected
session’s actual support. Unsupported session actions are absent. Application
and project actions remain available without a selected session, so an empty
project can still create or resume work. Commands remain Nimrod-owned, not agent
slash commands.

## Pickers and cancellation

Some commands open a picker or name field:

- [Open recent project](projects.md#open-a-recent-project) searches directories.
- [Switch/Resume session](sessions.md#switch-or-resume) searches open conversations or saved history.
- [Delete sessions](sessions.md#delete-several-conversations) supports repeated cleanup.
- [MCP servers](mcp.md) shows a server snapshot with details and supported actions for the selected server. Reopen it for a fresh snapshot.
- [Session configuration](model-thinking.md) marks the acknowledged current value with a **•**.
- [Select theme](themes.md#select-and-preview-themes) previews colors before saving.

**Escape closes the entire command interaction in one press**, including from a picker opened by a direct shortcut or Status-area button. It restores prior focus without changing your draft or stopping agents. Explicit **Back** returns to commands and retains the command query. Naming has Enter/Create and Escape, not a Back step.

You can invoke a new picker shortcut as soon as the previous one closes, without waiting for its exit animation.

Nested dialogs are different: a key recorder, Pi dialog or deletion review owns its own Escape. Deletion review leaves its picker visible underneath; Cancel returns unchanged, and Escape from the picker then closes it.

### Question pickers

[Copilot](copilot.md#answer-agent-questions) and [Codex](codex.md#structured-questions-and-experimental-protocol) share the same visual distinction: offered answers have **•** bullets, **Enter your own answer…** has a pencil icon, and supported **Ignore question** actions have a circle-slash icon. Utility actions are spaced slightly apart from the offered answers. These are visual markers, not keyboard shortcuts; filtering and arrows/Enter work as usual. Escape hides a pending question without answering it; its session banner lets you reopen it.

When entering your own answer is the only action, the first modal opens with the answer field focused. Press **Enter** or click **Submit answer**; **Shift+Enter** inserts a newline. If there are other actions, **Enter your own answer…** remains available even when no offered answers match the filter. Choosing it opens a separate input prefilled with what you typed.

Custom-answer and other text-input dialogs start at one line and grow as you type, scrolling for longer text. **Enter** submits; **Shift+Enter** inserts a newline. **Cancel** or **Escape** closes the input without submitting; a nested custom answer returns to its Question picker.

## Ordering

Commands accepted through the palette appear most recently used first next time. Unused commands follow alphabetically. Filtering retains that order, rather than ranking by match strength or frequency.

Opening a subordinate page counts immediately, even if you cancel it later. Highlighting, Escape, Back and direct shortcut/button invocation do not count. The latest 50 distinct command identities are remembered across projects and restarts. Subordinate pickers retain their own ordering.

History-save failures are reported without blocking or retrying the action.

## Confirmation dialogs

The palette, session pickers and confirmation dialogs share a denser glass panel when [translucency](translucency.md#glass-dialogs) is enabled. Opaque mode and Reduce Transparency keep solid dialogs. This changes their appearance, not keyboard behavior or focus restoration.

Ordinary dialogs and the palette use a restrained **Subtle** entrance by default. In global **Settings → Appearance → Modal animation**, choose None, Subtle, **CRT power-on**, **Hologram** or **Pixel dissolve**, then adjust the duration-based style's duration or CRT/Hologram's scan speed and preview it. Reduced motion disables animation; focus and keyboard handling stay immediate. See [Appearance](settings.md#appearance).

Confirmation buttons use plain action labels. The enabled confirmation action normally has focus. Use **Left/Up** or **Right/Down** to move between Cancel and the action button, wrapping and skipping disabled buttons. **Enter** activates the focused button; **Escape** cancels. Arrow navigation also works when a footer button has focus in input/select dialogs, keybinding dialogs and Pi editor dialogs; text fields, pickers and shortcut recording keep their normal arrow-key behavior.

Deletion loading initially focuses Cancel while Delete is disabled. If that loading dialog is already visible when the tree arrives, focus stays where you left it; use an arrow key or Tab to focus Delete, then Enter to proceed, or click Delete.

Settings is a separate full-window page; native file/directory choosers remain OS-controlled. Customize command shortcuts in [Keybindings](keybindings.md).
