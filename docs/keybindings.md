# Keybindings

Open **global Settings → Keybindings**, or use **Edit keybindings…** in the command palette.

Search by action name, shortcut, or “modified.” Click a shortcut to change it, or **Add** to assign another. Press the desired combination in the recorder, then **Save**. Escape cancels; recording never executes the shortcut. Changes are saved and synchronized across project windows.

- **×** removes that shortcut. Removing every shortcut leaves the action unbound, not reset.
- **Reset** restores an action’s complete built-in shortcut list.
- **Reset all…** asks for confirmation, then clears all customizations and restores defaults. Enabled reset confirmations focus the plain-label Reset action; Escape cancels. Enter on Cancel cancels instead. Recording a shortcut still requires explicit Save.
- Conflicts name the competing actions. **Reassign** explicitly removes those competing shortcuts before saving. Resetting one action can also require reassignment if another action has borrowed its defaults.
- A failed save retains the current bindings. External edits that introduce new conflicts during a save require review rather than silently stealing another shortcut.

## Defaults

Use **Cmd** on macOS or **Ctrl** on Linux:

| Action | Shortcut |
| --- | --- |
| Open project… | Ctrl+O on Linux; native Cmd+O on macOS |
| Quit Nimrod | Ctrl+Q on Linux; native Cmd+Q on macOS |
| Minimize / Maximize or Restore / Close window; About Nimrod | Linux palette actions, unbound by default |
| Open recent project… | Cmd/Ctrl+Shift+O |
| New session (Pi default) | Cmd/Ctrl+N |
| New session with harness… | Unbound by default |
| New temporary session with harness… | Unbound by default |
| New named session… | Cmd+Option+N / Ctrl+Alt+N |
| New temporary session | Cmd/Ctrl+Shift+N |
| Delete session… | Cmd/Ctrl+Backspace |
| Delete sessions… | Cmd/Ctrl+Shift+Backspace |
| Select theme… | Unbound by default |
| MCP servers… | Unbound by default |
| Select model… | Cmd/Ctrl+Shift+M |
| Select thinking level… (“effort”) | Cmd/Ctrl+Shift+E |
| Select mode… | Unbound by default |
| Select context window… | Unbound by default |
| Command palette | Cmd/Ctrl+Shift+P |
| Switch session… | Cmd/Ctrl+T |
| Resume session… | Cmd/Ctrl+K |
| Close session | Cmd/Ctrl+W |
| Switch project… | Cmd/Ctrl+Shift+T |
| Previous / next project | Cmd+Option+[ / ] on macOS, Ctrl+Alt+[ / ] on Linux |
| Toggle project sidebar | Cmd/Ctrl+Shift+B |
| Close project | Cmd/Ctrl+Shift+W |
| Close other projects / Close projects below | Unbound |
| Toggle session sidebar | Cmd/Ctrl+B |
| Previous / next open session | Cmd/Ctrl+Shift+[ / ] |
| Global Settings… | Cmd/Ctrl+, |
| Project settings… | Cmd/Ctrl+Shift+, |
| Edit keybindings… | Unbound |
| Reload session | Cmd/Ctrl+R |
| Rename session… | Cmd/Ctrl+Shift+R |
| Zoom in / out / reset to 100% | Cmd/Ctrl+Plus / Minus / 0 |

**Switch session** searches only open sessions, including temporary sessions and sessions hidden by the sidebar view. **Resume session** searches saved project history, including closed sessions; choosing an already-open entry focuses it. **New named session** always opens the name field and inline harness list together, preselecting the effective default when supported. Type a name, use Up/Down to change harness without leaving the field, then press Enter to create. Tab can also focus the harness list. Cmd/Ctrl+P has no Nimrod default binding.

**Open recent project…** searches recently opened directories and is configurable like other palette commands. **Open project…** opens the native directory-only chooser. On Linux its Ctrl+O binding and **Quit Nimrod**'s Ctrl+Q are configurable here; on macOS those remain native menu shortcuts.

Every current command-palette command can be rebound or unbound. Application and
project actions can execute without a selected session; session actions execute
only when the selected harness contributes that capability. Unsupported
session-action shortcuts are consumed without falling through to native editing.
The removed ACP actions are absent from the editor; their old overrides remain
stored but inert. **Select theme…**, **Select mode…** and **Select context
window…** have no default shortcut. **Reload session** reopens the selected
saved Pi, Copilot or Codex conversation with a fresh agent process, not the window; its eligibility and
interruption-confirmation rules still apply. Plus and Equals both invoke Zoom
in. Legacy `keybindings.restart` overrides still control Reload unless an explicit `reload` override exists; editing or resetting Reload retires that legacy key. Existing user overrides remain unchanged when defaults change; Reset the
affected action to adopt its new defaults.

**Delete sessions…** opens a searchable saved-history picker for repeated deletion. Enter opens tree review above the retained picker; Cancel leaves it unchanged, and completed deletion removes only confirmed-deleted rows in place, selecting the next match without refreshing history. Escape from the picker closes it. See [Delete sessions picker](sessions.md#delete-several-conversations).

**Delete opens the existing session-tree review; it does not immediately delete a session.** Its normal saved-session/idle eligibility rules still apply. Closing a saved session is not deletion. Temporary sessions use their existing Close/disposal flow.

Project actions pause while Settings, the command palette, a key recorder, or an extension dialog is open. Settings, zoom and Linux application shortcuts (including Quit and Open project) remain available on the Settings page, but not through another dialog. Repeated keydowns and IME composition never execute these actions. Shortcuts target the visible session, not a session hidden by Unread or Working.

[Project extensions](project-extensions.md) contribute actions while enabled. Edit their shared shortcuts in Project settings → Keybindings. That filtered editor can reset individual actions only.

## Configuration file

Only user overrides are stored in [settings.json](settings.md#configuration-files):

```jsonc
{
  "keybindings": {
    "new": ["primary+n"],
    "temporary": ["primary+shift+n"],
    "model": ["primary+j"],
    "thinking": [] // Intentionally unbound
  }
}
```

On macOS, Command+Option shortcuts still identify the underlying letter/digit when Option produces a dead key or alternate symbol (for example, Option+N’s tilde). Plain Option typing and IME composition remain text input, not application shortcuts. Shifted bracket/comma shortcuts also recognize `{`, `}` and `<` when the webview omits physical key codes; ordinary typing and AltGr are unchanged. Alternate keyboard layouts remain incompletely verified.

`primary` means Cmd on macOS and Ctrl on Linux. Explicit `cmd` and `ctrl` modifiers are also accepted. Modifier order is `primary`, `cmd`, `ctrl`, `alt`, `shift`, followed by the lowercase key. Use names such as `backspace`, `enter`, `arrowup`, or `plus`. Each action accepts up to eight single-keystroke shortcuts. Omitted actions inherit built-in defaults; an empty array disables the action’s shortcuts. Reset removes that action’s override; Reset all leaves an empty overrides object.

Valid external edits apply automatically. Conflicting file-authored shortcuts execute neither action and report a conflict; resolve them in the editor. Unknown action IDs are retained for compatibility, but cannot execute an action this build does not implement.

## Boundaries

This editor covers Nimrod’s project-shell actions and zoom, not Pi’s internal keymap, composer Send/Queue/Newline behavior, native text editing, or pop-out Close. Linux app shortcuts and global Settings also work in pop-outs. Multi-step chords, macros, arbitrary context expressions, and per-project overrides are not included.

Linux has no File/Edit/Window/Help menu bar: use the command palette, shortcuts and native title-bar controls. **Quit Nimrod** quits all windows after flushing drafts and stopping owned agents, except in a [separate project desktop app](projects.md#project-desktop-launchers-linux-wayland), where it behaves like **Close window**. Linux-only app actions are hidden on macOS. Ctrl+O and Ctrl+Q are explicit configurable exceptions to the reserved native shortcuts; Cmd/primary O/Q forms and other native editing/menu keys such as H, A, C, V, X, Z and Tab remain reserved. Normal Linux Ctrl+A/C/V/X/Z and Ctrl+Shift+Z editing belongs to the webview, not Nimrod's dispatcher. On macOS, **Cmd+M minimizes the focused project window** through the native Window menu, including while a picker or Settings is open. Cmd/Ctrl+E has no Nimrod default action. Existing Cmd+M overrides are retained in settings, but the native accelerator can intercept them; reset or rebind those actions to use another shortcut. **Close window** remains available in the Linux palette or macOS native menu without a default shortcut, which belongs to Close session in project windows and closes the global Settings window when focused. OS-reserved shortcuts can still be intercepted before Nimrod receives them.

Native menu delivery and alternate keyboard layouts remain incompletely verified on macOS. Linux behavior is intended but not platform-verified; Windows remains a possible future target.
