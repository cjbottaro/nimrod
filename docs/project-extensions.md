# Project extensions

Nimrod can run one explicitly approved project extension per project. Extensions can add session actions to the command palette, offer them in the session-row context menu, and show indicators in the Session sidebar. Card plugins remain separate.

## Enable an extension

1. Review `.nimrod/extension.json` and `.nimrod/extension.js` in the project root. Enabled extensions run inside the Nimrod project window and are trusted code, not sandboxed.
2. Open the project in Nimrod and choose **Enable project extension…** in the command palette. Nimrod loads a self-contained JavaScript module; TypeScript authors can compile or bundle to that file.
3. In **Project settings → Extensions**, configure the fields supplied by the extension. For Multiverse these are **Default repository** and **GitHub CLI path**. Leave the path blank to auto-detect it.
4. Use **Edit project extension keybindings…** to assign shortcuts, or **Disable project extension** to turn it off. Shortcut assignments survive disabling.

Nimrod refreshes linked sessions when the extension is enabled and after restoring sessions at startup. Hover an unavailable indicator for the refresh error.

If you change either file, use **Reload customizations** and approve the new version. Opening a project that contains extension files does not approve them. Extension actions aren't exposed by the `nimrod --action` CLI.

For a non-PR example, open the repository’s `examples/project-extensions/session-label` directory as a project, enable **Session label example**, and choose **Set session label…** in a session row. This example does not request subprocess access.

PR linking and status are available only through an approved extension that provides them. The Multiverse extension imports existing links as their sessions open, without deleting the old records. Configure any repository defaults in the extension, not in Nimrod Settings.
