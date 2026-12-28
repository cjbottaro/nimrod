# Sessions

Each session has its own conversation, draft and agent process. Switching sessions leaves background work running and preserves reading position and expanded cards. The backend is fixed for that session. The saved/temporary lifecycle below describes Pi; [SDK Copilot sessions](copilot.md) also retain sidebar entries and drafts. [Antigravity](antigravity.md) uses ACP and its own saved-session catalog; there is no generic ACP profile picker. Earlier Copilot integration entries are no longer restored; old stored drafts and agent history are left untouched.

## Create a session

| Action | Use |
| --- | --- |
| **New session** / **⌘/Ctrl+N** | Start a persistent conversation with the effective default harness. |
| **New named session…** / **⌘+Option+N**, **Ctrl+Alt+N** | Enter a single-line name and choose a harness in one modal, then press Enter or Create. Escape cancels. |
| **New temporary session** / **⌘/Ctrl+Shift+N** | Start without saved conversation history. Closing, quitting or reloading the app window discards its drafts, recovery items and pop-outs. |
| **New session with harness…** | Pick a harness for one persistent conversation. |
| **New temporary session with harness…** | Pick a harness supporting unsaved conversations. |

Set **Settings → Interaction → Default harness** globally, or override it in Project settings. The initial default is Pi. Ordinary palette actions identify the effective harness; selecting another session never changes it. The two **with harness…** actions are initially unbound and can be assigned shortcuts in Keybindings. They replace the former harness-specific creation actions and never change your default. In each creation picker, the dot moves with the highlighted harness as you navigate with the keyboard or pointer; it indicates what will be created, not a fixed default.

Pickers offer only available, ready harnesses supporting the creation type. Pi, Copilot, Claude Code and Codex support named creation; Pi and [Claude Code](claude-code.md) support temporary creation. **New named session…** always shows the name field and an inline harness list, with the name focused first. The effective default is selected when eligible; otherwise the first eligible harness is selected with an explanation. Up/Down changes the harness while you keep typing in the name field, or Tab focuses the list for navigation. Typing does not filter the harnesses or reset your selection. Clicking a harness selects it without creating; Enter or Create accepts both inputs. Left/Right and modified editing keys stay native, and IME composition is untouched. Each invocation starts from the effective default, not the last-used harness. Cancel/Escape creates nothing.

Pi applies a requested name at launch. Copilot and Codex create the conversation, then immediately name it through their native APIs. Names are validated before creation; Copilot allows up to 100 characters. You can draft while naming finishes. If naming fails, the created conversation stays open with a session notice; use **Rename session…** for an explicit retry. Reload, Resume and reconnect never reapply the creation name, and no prompt is sent to name a session. Naming alone is not a guarantee of discoverable saved history, particularly for [untouched Codex threads](codex.md#history-drafts-and-close).

If the default is unavailable or does not support the requested type, the ordinary action opens the appropriate picker with an explanation rather than silently using another harness. The configured default remains unchanged. If no harness supports an action, it is unavailable. Runtime availability is discovered at startup; see [Runtime settings](settings.md#runtime).

The default applies only to new conversations—not Resume, Reload or existing sessions. Pi writes persistent history. The Project bar shows **Pi** from the start. Reload is disabled until the first verified save; its tooltip explains why. Naming an empty session alone may not save it. Hover over the Pi badge for its file path when available.

## Switch or resume

- Click a Session sidebar row, or use **Switch session…** / **⌘/Ctrl+T** for every open session, including disconnected, temporary and filtered-out rows.
- Use **Resume session…** / **⌘/Ctrl+K** to search saved history for this project by name, available preview/path or harness. Pi history is always included; projects that have used the built-in Copilot option also query [Copilot SDK history](copilot.md#history-close-and-delete). **—** marks closed history; already-open entries keep their sidebar title, time and activity indicator. Press Enter or click to select. Refresh retries discovery; one unavailable source does not hide another source's results.
- **Resume last session** explicitly opens the remembered file/project pair.

Resume orders all harnesses together by the displayed time, newest first, using the sidebar's current time for already-open entries. Unknown times appear last. Each row shows its harness immediately after the date, below the title.

Choosing an already-open entry reuses it. Selecting an inactive saved session loads its history and connects its owning agent without sending a prompt. Reopening a project restores its sidebar entries, pins and drafts but starts with no selected session and a blank conversation area. Restored sessions stay disconnected until you select one. Discovery remains independent and never loads a conversation.

Resume and Delete sessions query every available supported harness for the project directory, including history created outside Nimrod; no prior use in Nimrod is required. Sources load independently, with results sorted newest first as batches arrive. Listing does not create/resume a conversation or send a prompt. An unavailable source does not hide other results.

Pi discovery lists the configured Pi session store. There is no arbitrary session-file chooser. Pi child sessions recorded as subagents or forks/branches are excluded from saved-history pickers; closed Pi children have no opening UI. Copilot supplies its own exact project-directory catalog. Custom ACP history is not included.

Missing, malformed, replaced or wrong-project history shows an error without creating a replacement conversation. Resume restores Pi's active context, not an in-flight process, pending queues or every abandoned/pre-compaction branch. Stop other terminal/editor processes using that file first; Nimrod only coordinates its own writers.

See [Session sidebar](session-sidebar.md) for ordering and filtered navigation.

## Rename a session

Choose **Rename session…** in the command palette or right-click a Session sidebar
row and choose **Rename session…**. The current name is selected so you can type
to replace it immediately, or edit it in place. Choose **Rename session**;
Cancel/Escape leaves it unchanged. **⌘/Ctrl+Shift+R** opens Rename for the selected
session; you can change or unbind it in Keybindings.

Pi, Copilot and Codex use their native naming APIs, not a Nimrod-only label.
Names must be non-empty and single-line; Copilot allows up to 100 characters.
The displayed name follows the harness's confirmed result or title event.
A temporary Pi session's name remains temporary; naming an empty Pi session
does not necessarily save it.

Renaming a background row does not select it, send a prompt, change its message
time or touch drafts. Resume a disconnected session before renaming it. Unsupported
runtime APIs and failures appear in that session's notices; Nimrod never retries
automatically. Installed-runtime and native macOS/Linux acceptance remain pending.

## Close a session

Click its row's **Close** button or use **⌘/Ctrl+W**. Closing waits for the integration to release its connection/resources.

- Saved history, its draft and [session notes](pop-outs.md) remain available when reopened.
- If the harness confirms there is no saved history after stopping, Close discards the local session entry and its draft/attachments—just like Delete. This includes sessions created without ever sending a message. A connection or history-lookup failure is not proof of absence: Close still removes the row, but preserves the uncertain draft.
- Temporary state is discarded; temporary or active-work Close asks for confirmation.
- Cancel or failed shutdown keeps the session and draft available.
- Closing a window stops its owned agents; quitting stops all Nimrod-owned agents. Codex instead detaches its clients from the shared daemon; active Codex work may continue. See [Codex Close](codex.md#history-drafts-and-close).

After closing or deleting the selected session, Nimrod prefers the most recently used connected session in the current view, then across All. With none connected, it chooses the most recently used remaining session in the current view, then across All if the view is empty. This uses message/creation recency, not row adjacency—even in Unread's arrival-ordered view. Deleting a background session leaves the current selection unchanged. An inactive saved replacement loads and connects immediately unless that specific session is still locked for deletion. Removing the last session never creates one.

## Reload session

Use the Project bar's reload-style icon, **Reload session** in the palette, or **⌘/Ctrl+R**.

Reload works with Pi, Copilot and Codex. It reopens the same saved conversation in the same conversation area without reloading the whole window. Pi and Copilot replace only the selected session's owned agent process; their queues and in-flight work do not continue. Codex replaces only Nimrod's client connection to the shared daemon, so active work may continue. The draft remains and disclosure state resets. Active/pending work requires harness-specific confirmation; prompts are never replayed.

Reload is unavailable for temporary sessions, before a saved identity exists (Pi's first verified save), or during lifecycle transitions. Failed shutdown or resume leaves a visible error; retry is explicit. Use [Stop](writing-messages.md#stop-and-recover) to interrupt work without ending its process; Reload refreshes the connection and conversation view; for Pi/Copilot it also replaces the owned agent. Codex Reload does not restart a stuck shared daemon.

## Delete session tree

Right-click a Session sidebar row and choose **Delete session…** to target it without switching to or resuming it. The Project bar trash icon and **Delete session…** / **⌘/Ctrl+Backspace** target the selected session. The action has the same name across Pi, Copilot and Codex.

For an open session whose harness confirms there is no saved history, Delete closes it and discards its local draft/attachments, just like Close. This works across harnesses, including empty sessions that could not be restored after restart. Temporary sessions also close, with the usual confirmation and temporary-state disposal. Active work still asks for Close confirmation; a failed shutdown keeps the session open. A session that gains saved history during confirmation/shutdown uses the saved deletion review instead. Copilot and Codex can save a session at creation, before its first message; Delete then uses their actual deletion operation, not just Close.

This section describes **Pi's tree deletion**. [Codex tree deletion](codex.md#delete-a-codex-thread-tree) reuses the same review/controls for spawned descendants through Codex's own API, with explicit cross-project/fork limitations. Built-in SDK Copilot uses the same controls and shortcut as **Delete session…**, reviewing only one saved session through the SDK deletion API; see [Copilot deletion](copilot.md#history-close-and-delete). Reload is independent of deletion.

1. Open deletion review.
2. Inspect the selected session and its descendants, including any in other projects.
3. Choose **Delete N sessions** to stop affected agents and permanently remove the tree, or Cancel/Escape to retain everything without stopping work.
4. Confirmation immediately disables the actions and replaces the tree with a spinner and **Stopping sessions…**, without waiting for a response. The review stays open at the same size and advances to **Deleting sessions…** during removal, with the Delete label unchanged. It closes with the configured modal animation when deletion and reconciliation finish.

Deletion is permanent, not a move to OS trash. No Pi deletion plugin is required. Working saved sessions can be deleted; temporary/unsaved Pi sessions use Close as described above. Nimrod stops affected owned Pi processes and waits for exit before removing files. Confirmation covers the current tree, including descendants created during review or shutdown, without a second review. Review locks only affected sessions. New sessions and unrelated Resume, Reload and Close actions remain available in other project windows, without stopping unrelated work.

Saved-history pickers can contain a stale row if its file is deleted after discovery. Choosing it shows an error; Nimrod never substitutes a new conversation. A session in the active deletion tree cannot attach a new agent until review is canceled or deletion finishes. The reviewing window retains normal modal focus and shortcut priority.

Slower previews show **Loading session tree…** with Delete disabled. When ready, Delete receives focus unless you have already used the keyboard or pointer in the loading dialog. Cancel during loading prevents deletion even if preparation finishes later. Enter respects the focused action; Enter on Cancel cancels.

Confirmed successes remove their history files, drafts, recovery items and saved references. A failed descendant retains its ancestors; other branches can succeed. Review-time conversation or draft changes do not require another attempt. Invalid history, shutdown failures, late external file changes and uncertain outcomes still show explicit errors without automatic retry. **Recovery needed** sessions require explicit **Resume session…** after the transaction finishes; row selection or Reload cannot bypass that guard.

Deletion supports Pi's session-directory environment override, not arbitrary locations outside the selected store. Unreadable/invalid headers, symlinks or hard-linked sessions can prevent tree discovery rather than silently omit descendants. External writers are not coordinated.

## Delete several conversations

Use **Delete sessions…** / **⌘/Ctrl+Shift+Backspace** to search supported saved project history, including open and closed sessions. Pi and Codex list supported top-level trees; Copilot history uses supported SDK deletion; [Antigravity](antigravity.md) uses exact-ID CLI deletion. The same [project-history discovery](#switch-or-resume) is used as Resume session.

Enter/click opens the integration's review above the still-visible picker without activating the session. Discovery keeps running, but new results are held until review closes so the covered list does not move. On return, newly discovered sessions appear in sorted order while the filter, highlighted session and reading position are preserved. Confirmed-deleted rows disappear in place; if the highlighted session was deleted, selection advances to its next surviving match from before review, or the previous match at the end—not a newly arrived row. Failed/retained rows stay. The picker remains open, even when empty; Refresh explicitly reloads history. Escape from the picker closes it.

Pi deletion includes descendants, not just the listed row. Codex deletion includes its reviewed spawned subtree, including archived/non-interactive descendants. Copilot and Antigravity deletion each target one conversation.

## Usage metrics

The Status area shows session usage as `$0.387 · 6.9% / 1.1M · Auto compact` when all three are available. The percentage is the share of the context window in use, not lifetime token consumption. Cost and auto-compaction state are omitted when the harness doesn't report them. Cost estimates aren't invoices. Account quota, when available, is separate.

## Drafts and recovery

[Saved-session drafts](drafts.md) are Rust-managed Nimrod state, separate from Pi history. Legacy webview drafts are ignored without migration. Send clears the composer immediately; acknowledgement tracking is separate and never changes newer edits. Failed or uncertain sends show an error without submission recovery or automatic resend.

**Recover unattached draft…** copies a newly created unfinished draft into a new session without submitting it or consuming the source. Temporary drafts are not recoverable after disposal. Storage failures are reported; abrupt termination is not a durable-draft guarantee.

See [Writing messages](writing-messages.md), [Paste images](image-paste.md) and [Pop-outs](pop-outs.md). Native multi-window lifecycle, deletion failure/recovery and platform focus edge cases remain incompletely verified.
