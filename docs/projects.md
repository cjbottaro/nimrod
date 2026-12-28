# Projects

A project is a directory—no Git repository, manifest or registration required. Each project has its own sessions, working directory, settings and extensions. A nested worktree is a separate project, even when both are open in the same window.

On the left of the **Project bar**, the **Project settings** gear follows the directory name and parent path. Home is abbreviated to `~`; hover over the project identity for the full path. The displayed session’s name is centered, even when the Session sidebar is collapsed. Its harness indicator, **Reload session**, and **Delete session** are on the right. Long session names truncate; hover for the full name. When no conversation is displayed, the session name and harness indicator are absent.

## Open a project

1. Use **Open project…** (**Ctrl+O**) from the command palette on Linux, **File → Open project…** (**⌘O**) on macOS, or the welcome screen's directory chooser.
2. Choose a directory.
3. Choose **New session** or **Resume session…** when ready to open a conversation.

Opening a directory selects it in the main window without starting or resuming an agent. For example, run `nimrod ~/Projects/api`, then `nimrod ~/Projects/web`. The first launch shows just the project. The second reveals the **Project sidebar** to the left of the Session sidebar. Open the same directory again to return to it.

## Manage open projects

- Use **+ Open project**, or launch another directory from your terminal. Switching keeps agents running and returns you to the project's conversation and draft. Each row shows the directory name above its full path, with `~` for your home directory. Hover for the unabridged path.
- A spinner means at least one session is working. A dot means a reply is unread, an agent needs input, or a session failed. When both apply, the spinner circles the dot. **Unread** and **Working** count projects; each project's [Session sidebar](session-sidebar.md) has independent filters.
- The Project sidebar stays visible behind the command palette. Dismiss the palette to interact with the sidebar again.
- Drag rows in **All** to reorder them. Resize either sidebar by its edge. Toggle the Project sidebar with **⌘/Ctrl+Shift+B**. It disappears when only one project remains.
- **Switch project…** (**⌘/Ctrl+Shift+T**) searches open projects by name or path, with the previous project highlighted. Cycle in manual order with **⌘+Option+[ / ]** on macOS or **Ctrl+Alt+[ / ]** on Linux, regardless of the filter.
- Right-click a project for settings or **Close project** (**⌘/Ctrl+Shift+W** for the selected project). **All** also offers **Close other projects** and **Close projects below**. Close disconnects the project's sessions without deleting saved history. Closing the last project closes the window.

## Startup and restoration

Closing the main window or quitting keeps the list of open projects, their order and selection. **Close project** removes a directory from that list. By default the next ordinary launch restores the list and selects any directory you supplied. Projects load on first selection. Saved session rows come back disconnected; select a session to reconnect. The Project sidebar stays available while a project loads. A centered spinner appears only if the switch takes longer than a moment. Use **Back** to return to a loaded project, or **Retry** if loading failed. You can also close an unavailable project.

Closing reviews running or pending work across the affected projects, including hidden ones. If the selection or work changes during review, Nimrod may ask you to try again. A project that failed to stop offers **Retry close**. If the project list could not be saved, cancel and repair storage before retrying, or explicitly discard the list changes. Discarding may restore the previous list on the next launch.

Choose **Global Settings → Interaction → On startup → Start fresh** to skip restoring projects. This doesn't clear recent directories, saved sessions or drafts, and doesn't change what happens when you open another directory while the main window is running.

Nimrod remembers each project window's size and maximized state. On Wayland, the compositor chooses the window's position and monitor. To leave room for the frame and desktop panels, Nimrod caps restored window height to fit the shortest connected display's reported work area.

## Open a recent project

Use **Open recent project…** from the command palette (also in the File menu on macOS), or **⌘/Ctrl+Shift+O**.

Type a directory name or path, then press Enter or click a row. A **•** means the project is already open; it does not mean it has saved sessions. Escape cancels. To browse a new directory, use **Open project…** instead.

Recents remember opened directories, including empty directories and home. There is no Remove from recents action yet. Missing or moved directories show an error rather than substituting another directory. An empty Session sidebar means no open sessions; use **Resume session…** to look for closed history.

## Terminal launches

A [Homebrew installation](installation.md#homebrew) includes the launcher and uses the installed app. For a development build, package the app and install the launcher from your primary checkout:

```sh
mise run install-cli            # ~/.local/bin/nimrod
nimrod .                       # terminal's current directory
nimrod /path/to/project
nimrod --help
```

Ensure `~/.local/bin` is on PATH. Without installation, use `./bin/nimrod .`. A different installation directory can be passed to `bash scripts/install-cli.sh /your/bin`; installation refuses to overwrite another command and does not edit shell configuration.

The development launcher uses that checkout's packaged app; the Homebrew/packaged launcher resolves its own containing app, including a custom Applications directory. Set `NIMROD_APP=/Applications/Nimrod.app` for another macOS bundle, or a Linux executable path for another Linux build. No Windows terminal wrapper is included.

Terminal launches open/focus projects without starting or resuming agents. Rapid macOS launches are intended to share one app instance. The command returns on OS launch acceptance, not a window-focus acknowledgement; later routing errors appear in the app.

**Quit the old build before trying a new build.** Launches forward to an already-running Nimrod, which keeps its old code. Use **Switch project…** to navigate within the main window.

To reload customizations in an already-open project without opening/focusing its window, use `nimrod --action reload-customizations --project /path/to/project --json`. Unlike directory launches, [CLI actions](cli-actions.md) wait for the actual result.

### Project desktop launchers (Linux Wayland)

To show a project as a separate app in the GNOME app switcher and dock, create a `nimrod-my-project.desktop` entry in `~/.local/share/applications/`:

```ini
[Desktop Entry]
Type=Application
Name=My Project
Exec="/home/you/.local/bin/nimrod" --desktop-app-id nimrod-my-project "/absolute/path/to/project"
Icon=/absolute/path/to/project-icon.png
Terminal=false
StartupNotify=false
```

Use a unique ID beginning with `nimrod-` and matching the launcher's filename without `.desktop`. The launcher opens a standalone project window with its own desktop identity, outside the main window’s project list. **First opener wins:** an ordinary launch of that directory focuses its standalone window. If it is already in the main window, the launcher selects it there without changing the main window’s identity. Close the project before reopening it in the other mode. The launcher provides the name and icon. **Ctrl+Q** closes only that project window, leaving other Nimrod windows running. This doesn't create another Nimrod process, alter session ownership, or change third-party launchers’ activation behavior. On X11, the option has no effect; on macOS, it is not supported. Other Wayland desktops may group windows differently.

Native macOS launch forwarding/window cycling and Linux launcher behavior still need platform acceptance.

See [Sessions](sessions.md) for conversations and [Keybindings](keybindings.md) to customize recent-project navigation.
