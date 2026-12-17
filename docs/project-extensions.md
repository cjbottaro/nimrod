# Project extensions

Nimrod can run one explicitly approved project extension per project. Extensions can add session actions to the command palette, offer them in the session-row context menu, and show indicators in the Session sidebar. Card plugins remain separate.

## Enable an extension

1. Review `.nimrod/extension.json` and `.nimrod/extension.py` in the project root. An enabled extension runs as your local user, not in a sandbox.
2. Open the project in Nimrod and choose **Enable project extension…** in the command palette. Nimrod needs Python 3 to run it.
3. Use **Edit project extension keybindings…** to assign shortcuts, or **Disable project extension** to turn it off. Shortcut assignments survive disabling.

If you change either file, use **Reload customizations** and approve the new version. Opening a project that contains extension files does not approve them. Extension actions aren't exposed by the `nimrod --action` CLI.

A PR extension can replace **Link pull request…** and **Refresh PR status** for its project. Existing links and the default GitHub repository carry over. When the extension is disabled, the built-in PR workflow is available again.
