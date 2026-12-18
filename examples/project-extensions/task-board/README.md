# Task Board

An offline v2 [project extension](../../../docs/project-extensions.md) with a small task collection and custom Solid views. It needs no credentials, subprocesses, package install, or active session.

1. Open this `task-board` directory as a project in a Nimrod build with v2 support.
2. Enable **Task Board** under **Project settings → Extensions**, then open its view in the Session sidebar.
3. Browse the **Plan** and **Deliver** group subtabs. **Focus next task** moves the focus badge from one item to the next and works from the command palette too. The toolbar summarizes how many tasks are in focus. **Refresh board** rereads the in-memory board; reload or disable resets focus to the first task.
4. Optionally click a task or **+**, keep or edit its suggested session name, choose a harness, and select **Create** to start a linked session. No prompt is sent. The child shows live session status, name, age and harness; try renaming it to see the row update without refreshing the board.

The [manifest](.nimrod/extensions/task-board/extension.json) declares the actions. The [entry](.nimrod/extensions/task-board/extension.tsx) owns the local focus state and view composition, [`tasks.ts`](.nimrod/extensions/task-board/tasks.ts) holds the offline fixtures, and [`board.css`](.nimrod/extensions/task-board/board.css) is scoped to the extension's views. Item IDs stay constant across refreshes so links remain intact.

For editor types, the [example config](.nimrod/extensions/task-board/tsconfig.json) uses the source checkout's generated SDK kit. With the repository dependencies installed, run `npm run prepare:extension-sdk` at the repository root. If copying the extension out of this checkout, point its `tsconfig.json` at your [installed SDK kit](../../../docs/project-extensions.md#editor-and-type-checking-setup). The config is not needed at runtime. After editing the manifest, code or CSS, run **Reload customizations** and approve the changed package.
