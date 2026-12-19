# macOS Dock “Running in Background” after Quit: Git fsmonitor

**Pending design decision, not implemented.** Start with the [confirmed incident and acceptance gaps](verification.md#macos-quit-and-git-fsmonitor). The Dock indicator is not proof that the old Nimrod binary is running. [macOS 27](https://support.apple.com/en-us/125671) can attribute a detached helper to the app after its main process exits.

## Diagnose before changing shutdown

- Distinguish ⌘Q from closing a window. For a live or stale app instance, see [single-instance ownership](single-instance.md) and [native Quit](projects-and-sessions.md). If the main process is gone, also inspect **related** coalitions. Direct children, process groups and the latest launch's resource coalition can all be empty.
- Run the following from a separate terminal while the indicator is visible. If no retained record is available, repeat after reopening Nimrod. These LaunchServices fields are diagnostic observations on macOS 27, not a supported product API or proof of ownership.

```sh
lsappinfo -all info -only pid -only exitedButHasRemainingItems \
  -only coalitionPIDs -only childApplicationASNs -only relatedCoalitionIDs \
  -only LSApplicationRelatedApplicationCoalitionPIDsArrayKey \
  -only loadedJobs dev.nimrod.desktop
```

Inspect only reported PIDs. Recheck identities; old records can contain recycled PIDs. For a candidate Git process, map the open `fsmonitor--daemon.ipc` socket under `.git/worktrees/<id>/` to its actual working directory. The administrative ID need not equal the directory name.

```sh
# Set pid, repo and wt to the specific PID, repository and linked worktree.
ps -p "$pid" -o pid,ppid,lstart,comm
lsof -nP -a -p "$pid" -U | grep 'fsmonitor--daemon.ipc'
git -C "$repo" -c core.fsmonitor=false worktree list --porcelain
git -C "$wt" config --show-origin --show-scope --get core.fsmonitor
git -C "$wt" fsmonitor--daemon status
```

**Manual workaround, with user approval:** after quitting, run `git -C "$wt" fsmonitor--daemon stop` for each confirmed affected worktree. This does not change Git configuration. With `core.fsmonitor=true`, an index refresh such as `git status` can start it again. Prefer Git's own stop command to signaling PIDs. Do not stop unrelated helpers, reset macOS background settings or change global Git config.

## Picking up the fix

[Git's monitor](https://git-scm.com/docs/git-fsmonitor--daemon) accelerates index refreshes in large working trees. [Config](https://git-scm.com/docs/git-config) is normally shared by linked worktrees, but each can have its own monitor. A terminal, another editor or multiple Nimrod windows can use the same daemon. Neither the project path nor macOS attribution grants exclusive ownership.

- [JetBrains investigated the same issue](https://youtrack.jetbrains.com/issue/IJPL-256834). Their [project-close fix](https://github.com/JetBrains/intellij-community/commit/0de2f5e913783e37d9eaa7e47e3152a06da41e57) stops monitors for known Git roots, excluding roots open elsewhere in the IDE. A [follow-up](https://github.com/JetBrains/intellij-community/commit/b92f831c853cc3b1ef5e9858ac0e405acd961e31) covered roots used outside open projects. Nimrod agents can create or visit worktrees the shell never opens.
- Investigate whether ownership can be established without OS-wide scans or private APIs. Do not automatically stop every monitor under a project. Even a monitor absent at startup could have been started externally. If ownership is ambiguous, prefer explicit user-controlled cleanup or prevention.
- Alternatives: opt-in Git overrides for agent subprocesses, or user-managed configuration limited to linked worktrees. Both can cost performance. A per-command `git -c core.fsmonitor=false …` affects only that invocation. Do not silently override a user's Git settings. `git config --worktree` writes shared settings unless `extensions.worktreeConfig` is enabled.
- For a host fix, start at `src-tauri/src/main.rs` (`request_exit`, `ExitRequested`, `Exit`) and `native_menu.rs`. Keep macOS policy narrow, separate from the extension SDK and harness-specific termination. Preserve draft flushing, owned-child shutdown and single-instance cleanup. Review all harnesses; this is not evidence of a Pi, Copilot or Claude process leak.
