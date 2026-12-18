# Projects

A project is a directory—no Git repository, manifest or registration required. One directory belongs to each window and is the working directory of all sessions in that window. A nested worktree with a different working directory needs its own project window.

On the left of the **Project bar**, the **Project settings** gear sits beside the directory name, followed by its parent path. Home is abbreviated to `~`; hover over the project identity for the full path. On the right, the displayed session’s name sits beside its harness indicator, **Reload session**, and **Delete session**, even when the Session sidebar is collapsed. Long session names truncate; hover for the full name. When no conversation is displayed, the session name and harness indicator are absent.

## Open a project

1. Use **Open project…** (**Ctrl+O**) from the command palette on Linux, **File → Open project…** (**⌘O**) on macOS, or the welcome screen's directory chooser.
2. Choose a directory.
3. Choose **New session** or **Resume session…** when ready to open a conversation.

Opening a project never starts Pi. Opening an already-open directory brings its window forward; another directory opens another window. Closing a project window stops only its owned agents, leaving other projects running.

## Open a recent project

Use **Open recent project…** from the command palette (also in the File menu on macOS), or **⌘/Ctrl+Shift+O**.

Type a directory name or path, then press Enter or click a row. A **•** means the project already has a window; it does not mean it has saved sessions. Escape cancels. To browse a new directory, use **Open project…** instead.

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

**Quit the old build before trying a new build.** Launches forward to an already-running Nimrod, which keeps its old code. On macOS, **⌘+backtick** cycles project windows and skips pop-outs; this native shortcut is separate from session switching and isn't customizable in Nimrod.

To reload customizations in an already-open project without opening/focusing its window, use `nimrod --action reload-customizations --project /path/to/project --json`. Unlike directory launches, [CLI actions](cli-actions.md) wait for the actual result.

Native macOS launch forwarding/window cycling and Linux launcher behavior still need platform acceptance.

See [Sessions](sessions.md) for conversations and [Keybindings](keybindings.md) to customize recent-project navigation.
