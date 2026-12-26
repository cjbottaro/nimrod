# Settings

**Global Settings** opens in its own reusable window through **⌘/Ctrl+,**, the native **Settings…** menu item, or the command palette. It contains Appearance, Interaction, Notifications, Performance, Diagnostics, Keybindings and Runtime. On first open, the window appears after its controls, theme, translucency and zoom are prepared, instead of showing a blank opaque page while loading. Runtime fields initialize afterward. Opening it again focuses the existing ready window; Close or Escape closes that window. No project is required.

**Project settings** opens inside the current project window through the Project bar's gear, **⌘/Ctrl+Shift+,**, or the command palette. The header names the project and makes clear that changes apply only there and override Global Settings. **Back** or **Escape** returns to its conversation; **Global Settings…** opens the separate defaults window.

Pi keeps running. Project settings preserves your draft, conversation and reading position and restores prior focus when available. Pi extension dialogs retain priority. Global Settings does not launch, resume, stop or restart agents.

## Global defaults and project overrides

Project settings shows effective values, not a second independent configuration. **Inherited** means the project follows the global value (or the built-in default when omitted globally). Choosing a theme, autocomplete or default-harness value or entering a Runtime path creates a **Project override**. For theme, autocomplete and default harness, **Remove override** removes that override and immediately follows the current global value again—it does not copy that value into the project file.

Overrides stay explicit even if they match the global value. Global edits update inheriting projects, but never replace explicit project values. Global Settings defines defaults only; inspect and reset overrides in the owning project's settings.

### Project-overridable settings

These are the complete set of six project-overridable Nimrod preferences, stored in `<project>/.nimrod/settings.json`:

| Category | Setting | JSONC key | Applies |
| --- | --- | --- | --- |
| Appearance | Color theme | `appearance.theme` | Immediately to this project window; built-in or globally imported theme |
| Interaction | Default harness | `sessions.defaultHarness` | New sessions only; initially `pi` |
| Interaction | Accept autocomplete with | `interaction.autocompleteAccept` | Immediately; `tab` or `tabOrEnter` |
| Runtime | Pi executable / CLI JavaScript file | `runtime.piPath` | On the next session launch |
| Runtime | Node executable | `runtime.nodePath` | On the next session launch |
| Runtime | Copilot CLI executable | `runtime.copilotPath` | On the next Copilot session launch |
| Runtime | Claude Code CLI executable | `runtime.claudePath` | On the next Claude session launch (restart after fixing an initially missing runtime) |
| Runtime | Codex CLI executable | `runtime.codexPath` | On the next Codex session launch |

Omitted keys inherit global settings, then built-in defaults. Runtime fields save individually when changed and left, or when you press Enter; saving never restarts an existing session. Theme, autocomplete and default harness show their source and offer **Remove override** when overridden. Project Runtime fields use empty inputs with inherited values as placeholders instead of source labels and reset buttons.

**Typography, translucency, zoom, modal animations and auto-follow after sending are global-only**, along with notifications, diagnostics, keybindings, imported-theme storage and card-plugin configuration. Project settings contains the theme picker under Appearance, default harness and autocomplete acceptance under Interaction and runtime paths under Runtime. The Extensions category manages [project extensions](project-extensions.md); their local fields are separate from project JSONC overrides. When extensions are active, Project settings also offers a filtered editor for their shared shortcuts. The project theme picker uses the shared global theme library; import and removal happen in global Settings.

This layering applies only to Nimrod preferences. Pi retains its own configuration and precedence.

## Categories and width

Category selection, unsaved Runtime fields and each category's reading position survive navigation and reopening Project settings in the same window, not app restart. In global Settings, these values and Keybindings search survive category changes while the Settings window remains open. **Edit keybindings…** in the command palette opens global Settings at Keybindings and focuses search; it has no default shortcut.

Use Up/Down in the category sidebar to cycle categories, Home/End for first/last, and Tab to enter the pane.

Drag the sidebar's right edge to resize it. Its width is saved app-wide, separately from project Session sidebar widths. With the handle focused, Left/Right adjust by 10px (Shift: 50px), Home/End choose current limits, and double-click restores the default. Narrow windows temporarily cap the width without overwriting your preference.

Escape during a drag cancels resizing; the next Escape closes Settings.

## Appearance

Zoom, modal animation and auto-follow show their current value beside **Change…**, which opens a searchable choice picker. **Enter** or clicking a choice applies it; **Escape** cancels and returns to Settings. The theme picker alone has live hover previews.

Settings utility actions use quiet outlined buttons with visible boundaries before hover, including Change…, Reset, Preview, Test/Refresh, Capture and Copy path. **Back** remains a text navigation control.

Related preferences are grouped into compact rows. **Window** contains the theme and background controls; **Typography** pairs font choices and sizes with a live specimen; **Interface** contains zoom, followed by animation and auto-follow preferences. Controls stack in narrow windows. Expand **About window appearance** or **About typography** for the detailed explanations.

Sliders show the current value with an accent-colored filled track as soon as Settings opens, without needing a first adjustment. The fill follows theme changes and settings reloaded from disk.

- **Theme:** **Change theme…** opens the same searchable, live-preview picker as the **Select theme…** action. The saved theme is the primary value beside the button. Project theme/autocomplete/default-harness rows have a separate **Inherited** / **Project override** column and action controls; provenance moves below the value in narrow panes. Global changes update inheriting windows; project changes apply only to that project. See [Themes](themes.md) for live previews, bundled themes and imports.
- **Typography (global only):** independent conversation and monospace fonts/sizes, with searchable installed-font pickers and a live preview. See [Typography](#typography).
- **Translucency (global only):** whole-window background opacity (default **100% / Opaque**) and a macOS-only **Background blur** slider (0–40, default **20**) independent of opacity. Linux blur is configured in the desktop compositor. See [Translucency](translucency.md) for preview, accessibility and platform limitations.
- **Zoom (global only):** scales every project, Settings and reference window, default **125%**, range **75–200%**. Use the picker in global Settings or **⌘/Ctrl + / −** in a project window; shortcuts change the same global value. **⌘/Ctrl+0** resets to 100%. Zoom is remembered and doesn't change drafts.
- **Modal animation (global only):** choose **Subtle** (default), **CRT power-on**, **Hologram**, **Pixel dissolve** or **None**, then use **Preview animation** to try it.
  - **Subtle:** fade, tiny lift and gentle scale. Its **Duration (milliseconds)** slider ranges from **100–1500 ms** in **10 ms steps**, default **500 ms**. Closing is 25% shorter. With window translucency, background blur stays steady during opening while the dimming and panel animate; closing fades the blurred backdrop away.
  - **Pixel dissolve:** shuffled chunky square tiles grow into the panel, then break apart in reverse on close. It uses the same **Duration (milliseconds)** setting as Subtle (default **500 ms**); closing is 20% shorter and does not fade the panel. **Pixel size** adjusts the grain (24–120 px target, default 48); large panels may coarsen it to keep the grid bounded. **Content blur** makes the text/content inside each hard-edged tile start blurred and sharpen (0–12 px, default 6). **Fade tiles in** fades each tile's actual content into view and is on by default. The reveal follows the modal's bounds at the current zoom; finishing it does not resize the panel. Closing reverses these effects. Set blur to **Off** and disable fade for the original sharp dissolve. Unsupported soft controls are disabled with an explanation. Try **500–1000 ms** in Preview for the full effect. Filtering/resizing during opening finishes the reveal immediately so results stay usable. Older renderers without path clipping fall back to a plain dialog.
  - **CRT / Hologram:** the slider becomes **Scan speed (pixels/second)**, **100–1500 px/s** in **50 px/s steps**. Defaults are **500 px/s for CRT** and **1000 px/s for Hologram**; bigger means faster. CRT's two accent lines reveal outward from the center; Hologram's glowing line reveals downward with a soft trail. Time depends on actual travel distance, not modal size percentages or a reference duration. Closing reverses the reveal at 25% higher speed (20% less time), without fading the panel.
  - Filtering a picker keeps each line's current pixel position and speed. Shrinking shortens the remaining travel or finishes if the results are already revealed; growth extends it. A tiny CRT picker that moves outside the old reveal band finishes rather than hiding its filtered results.
  - Duration and speed are remembered separately; an explicit speed is shared between CRT/Hologram. Previously saved millisecond durations remain for Subtle/Pixel and are not converted to px/s. Legacy durations clamp/round in memory, without an automatic file rewrite.
  - Sliders show a live value and save on commit/release, not every drag frame. Close/Escape in Preview use the same effect as ordinary dialogs. Input, focus and actions never wait for animation: closing animates only a non-interactive visual copy, and a new dialog clears stale motion. Reduced motion or **None** disables effects. Full-window Settings, native windows and transcript disclosures are unaffected; picker page changes stay in their mounted shell.
- **Auto-follow after sending (global only):** **When idle** (default) jumps to the bottom and follows new output for idle sends, but preserves your position for steering and queued follow-ups. **Always** does this for every message submission; **Never** preserves current scroll intent, including auto-follow if already active. Scrolling upward always pauses following. Changes synchronize across all projects. Changes affect subsequent sends without moving your current view. See [Reading conversations](reading-conversations.md#auto-follow-and-reading-older-output).
- Theme/import/zoom errors use the shared [notice strip](error-messages.md). Non-error progress and import details stay alongside the controls.

### Separate desktop app (Linux Wayland)

In **Project settings → Appearance → Separate desktop app**, enter the ID of this project’s existing desktop launcher. It must start with `nimrod-` and match the launcher’s filename without `.desktop` (for example, `nimrod-my-project`). The launcher supplies the name and icon and should run `nimrod /absolute/path/to/project`. Use a different ID for each project you want to appear separately.

Save and reopen the project window. GNOME can then show it separately in the app switcher and dock. Leave the field blank and save to return to normal grouping the next time the window opens. Nimrod doesn’t create or edit the launcher for you. This setting doesn’t change session ownership or launch a separate Nimrod instance, and doesn’t change Vicinae’s startup feedback. The control is only available on native Linux Wayland; other desktops may group windows differently.

### Typography

Use **Global Settings → Appearance → Typography** to adjust reading comfort independently of interface scaling:

| Setting | Applies to |
| --- | --- |
| **Conversation font + size** | User/assistant prose, reasoning, formatted web prose, question/answer text and composer |
| **Monospace font + size** | Code blocks, inline code, raw tool inputs, code-like previews and literal tool output |
| **Zoom** | Everything, including sidebar, controls and spacing |

Both font choices start at **System default**, with **14px** sizes. Sizes range from **10–32 logical pixels**, in one-pixel steps. Zoom still applies: at the default 125% zoom, 14px text is displayed at a larger scale. Changing a font or size never changes zoom. Navigation, Settings, labels and other interface controls keep their system UI font.

Click **Change…** beside the current font name to search installed font families. Each family name is shown in its own font; **System default** stays first, and the Monospace picker puts fixed-pitch families before other fonts. Use Up/Down or Home/End to move, then Enter or click to choose. Escape or Close cancels without changing your font and returns to Settings. **Refresh** re-reads the installed fonts if you have added one. The app does not download fonts.

The preview contains prose, code and a composer sample. Selections apply immediately to the preview; saved changes synchronize to project and pop-out windows without restarting agents or replacing conversations. Typing a valid size previews it locally; leaving the field or using its step buttons saves it. Drafts, focus, disclosure choices and follow-versus-reading intent are retained while text reflows.

**Reset typography** restores both system fonts and 14px sizes, leaving theme and zoom alone. If a saved font is missing on another machine, the system fallback is used without erasing your choice. Font-list or save failures use the [application notice strip](error-messages.md).

Installed-font discovery and visual behavior still need native acceptance on macOS; Linux remains unverified.

## Interaction

**Default harness** shows the effective harness beside **Change…**, globally or as a project override. Initially Pi; choose Pi, Copilot or Codex from the registered harness list. It applies only to new conversations, never existing sessions, Resume or Reload. A one-off **New session with harness…** choice does not modify it. An unavailable or unsupported default opens an explicit picker instead of silently substituting another harness. See [session creation](sessions.md#create-a-session).

**Accept autocomplete with** shows its current value beside **Change…**. Project inheritance stays in the separate provenance column.

**Accept autocomplete with** applies to slash-command name suggestions and inline
argument completions, across harnesses:

- **Tab only (default):** Tab accepts the selected completion. Enter always follows
  normal composer behavior—submit, or Shift+Enter for a newline—even when a
  partial match or arrow-selected suggestion is showing.
- **Tab or Enter:** Enter also accepts partial or arrow-selected suggestions.
  Fully typed command names/arguments still submit directly, without adding a
  redundant space. If a refresh removes your arrow-selected choice or the
  session reconnects, the replacement suggestion isn't treated as your choice.
  Tab remains available.

This preference supports global defaults and project overrides. Changes apply
immediately to already-open suggestions without altering the draft. Palette and
modal selection are unchanged. It does not change the composer's submission or
newline bindings.

## Notifications

Use the **Enabled** checkbox for Background session alerts; Test and Refresh remain separate actions.

**Background session alerts** are on by default. Turn them off across windows, send a fixed-content delivery test, or refresh read-only macOS diagnostics. See [Notifications](notifications.md) for triggers, click behavior and troubleshooting.

## Performance

**Turns kept in DOM** (`performance.transcriptTurns`, global only) defaults to **100**. Enter a non-negative whole number and press Enter or leave the field. Use **0** to disable [transcript virtualization](reading-conversations.md#long-conversations). This changes rendering, not agent context, saved history or compaction.

## Diagnostics

Diagnostic logging, transcript logging and performance diagnostics use **Enabled** checkboxes, not On/Off menus. Their content/privacy guidance remains visible.

**Diagnostic logs** is off by default. Capture allowlisted Copilot connection/model/context metadata and Nimrod's display decision, without conversation content or credentials. Enable before Resume or Reload for a complete connection trace. Files are local and separate from transcript/performance captures; the resolved path appears below the checkbox. See [Diagnostic logs](diagnostic-logs.md).

**Transcript debug logs** is off by default. Enable full-content local conversation traces for debugging; logs can contain secrets and are never uploaded. Logging is best-effort and never waits for disk during session delivery. Full buffers drop diagnostic records and report an incomplete capture rather than slowing session processing. See [Transcript debug logs](transcript-logs.md) for storage, retention and troubleshooting.

**Performance diagnostics** are off by default. Enable timing-only in-memory history in global Settings, then choose **Capture performance report** in the affected project window’s command palette when typing or scrolling feels slow. Capture can also be bound to a shortcut. The project window’s notice strip shows capture progress and the saved path; the command’s detail also retains that path. See [Performance reports](performance-diagnostics.md) for privacy, local storage and limitations.

## Keybindings

Search actions, record shortcuts, resolve conflicts explicitly, remove bindings or reset defaults. Saved changes synchronize across project windows without changing running sessions. See [Keybindings](keybindings.md).

## Runtime

Runtime defaults are the command names **`pi`**, **`node`**, **`copilot`** and **`codex`**, resolved using Nimrod’s `PATH`. Defaults are not expanded to installation-specific paths or selected through mise. Set an explicit path when a command is unavailable on the app’s `PATH`—desktop launches may have a different `PATH` from your terminal. Existing saved global/project paths remain unchanged.

In **Project settings**, leave a Runtime field **blank** to inherit from Global Settings (or command-name defaults when omitted globally). Its effective inherited path is shown as muted placeholder text, not saved input text. An explicit project override appears as actual text—even when it matches the global value. Clearing the field and leaving it or pressing Enter deletes only that project key; the placeholder follows subsequent global changes. No override is created by simply focusing or leaving an untouched blank field. **Global Settings** retains filled Runtime inputs and requires nonempty executable names/paths.

Nimrod checks harness executables at startup. Harnesses it cannot find are omitted from creation and saved-history actions, without errors from unrelated harnesses. Existing sidebar sessions and drafts remain, but their harness-dependent actions are hidden; you can still close or pin those rows. **Restart Nimrod after installing or uninstalling a harness, or after correcting a path for a harness that was unavailable at startup.** Refreshing history does not recheck installed harnesses. This check does not verify authentication or CLI compatibility.

1. Use the command-name defaults, or configure explicit paths where needed.
2. Edit executable names or paths.
3. Leave the edited field or press Enter to save it automatically. Each field saves independently; in Project settings, untouched fields keep inheriting. Clear a project Runtime field to remove its override.
4. Start a new session to use the saved paths.

Saving never changes an already-running process. Typing does not save every keystroke, and an unfinished or invalid field does not block saving another field. Invalid values and failed writes retain the last saved launch path and your typed text, with an error in the application notice strip; edit the affected field to try again. External settings edits update saved launch paths without replacing unfinished edits. Pending saves never disable the form or overwrite newer typing. Unsaved text is not retained across app restart.

On Windows, choose Pi's JS entry point and `node.exe` explicitly; npm `.cmd` wrappers aren't supported. Models and thinking levels are [live session controls](model-thinking.md), not app preferences.

## Configuration files

Under **Runtime → Settings files**, project and global settings have separate labelled entries with **Copy path** controls. The project file is shown as `.nimrod/settings.json`; hover its path for the full location. Global settings shows its actual configured path. App-managed state is listed only in Global Settings, separate from editable preferences.

Default locations are:

```text
<project>/.nimrod/settings.json   # Optional project overrides (JSONC)
~/.config/nimrod/settings.json     # Global defaults (JSONC)
~/.local/state/nimrod/state.json   # App-managed bookkeeping
~/.local/state/nimrod/drafts/      # Native per-session draft records
~/.local/state/nimrod/popouts/     # Saved reference snapshots
```

Absolute `XDG_CONFIG_HOME` and `XDG_STATE_HOME` override the roots. Empty/relative overrides fall back to home defaults. Windows uses the user's home directory, normally `%USERPROFILE%`.

The global `settings.json` accepts comments and trailing commas:

```jsonc
{
  "appearance.theme": "nimrod",
  "appearance.zoom": 125,
  "appearance.conversationFont": "",
  "appearance.conversationFontSize": 14,
  "appearance.monospaceFont": "",
  "appearance.monospaceFontSize": 14,
  "appearance.backgroundOpacity": 100,
  "appearance.backgroundBlur": 20,
  "appearance.autoFollowAfterSending": "whenIdle",
  "appearance.modalAnimation": "subtle",
  "appearance.modalAnimationDuration": 500,
  "appearance.modalScanSpeed": 1000,
  "interaction.autocompleteAccept": "tab",
  "sessions.defaultHarness": "pi",
  "notifications.enabled": true,
  "runtime.piPath": "/path/to/pi",
  "runtime.nodePath": "/path/to/node",
  "runtime.copilotPath": "/path/to/copilot",
  "runtime.codexPath": "/path/to/codex"
}
```

Personal [card plugins](card-plugins.md#personal-typescript-plugins) are discovered/compiled automatically from the dedicated user directory; `cards.autoLoad: false` disables this directory-trusted workflow. Existing manifests use `cards.plugins` / `cards.trustedPlugins`; `cards.renderers` overrides tool matching. Declarative manifests need no executable trust. They are configured in this file, not a dedicated Settings category. Package load errors use the shared notice strip, including while Settings is open; catalog changes affect newly mounted cards without restarting agents.

The project file applies the project-only `window.desktopAppId` and these overrides: `appearance.theme`, `interaction.autocompleteAccept`, `sessions.defaultHarness`, `runtime.piPath`, `runtime.nodePath`, `runtime.copilotPath`, `runtime.codexPath`, and `runtime.claudePath`. Earlier project entries for `appearance.zoom` and `appearance.autoFollowAfterSending` are ignored; their bytes/comments are preserved on unrelated saves, never copied into global preferences, and you can remove those obsolete entries manually. Other unsupported project keys still report a configuration error. Nimrod creates it only on an explicit override save, not when opening a project or Settings. There is no ancestor-directory discovery: the canonical project directory is the only project scope. You can choose whether to version-control `.nimrod/settings.json`; imported theme IDs refer to your global theme library.

Omitted project keys inherit global settings; omitted global keys use built-in defaults. Imported themes live in `appearance.importedThemes`; [keybinding overrides](keybindings.md#configuration-file) live in `keybindings`. Pi's settings remain Pi-owned. [Drafts](drafts.md) use separate Rust-managed per-session files with debounced asynchronous saves; legacy webview drafts are ignored without migration.

Valid external edits update open windows. Invalid files keep the last valid values and show an error in the shared notice strip; correcting the file clears it. UI saves preserve comments and unrelated keys, refuse malformed files and report detected conflicts rather than silently retrying. External editors aren't locked.

Removing a project settings file returns that project to global defaults. Removing global settings resets global defaults without removing project overrides. Removing state clears remembered disk bookkeeping without closing live sessions and can allow legacy migration again on next startup. Existing configuration takes precedence during legacy migration; source data is retained.

Window size, placement and maximized state are saved per project on orderly close/quit. Missing-display fallback is supported, but abrupt termination can lose recent geometry and native multi-display/DPI behavior remains unverified.

Ancestor-directory discovery and cloud sync are not implemented. Native acceptance of the separate Settings window, shortcuts and multi-window behavior still needs verification on macOS; Linux behavior remains unverified.
