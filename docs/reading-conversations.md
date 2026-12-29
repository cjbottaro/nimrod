# Reading conversations

All buttons in the Status area—including model/thinking controls, actionable context-window metrics and recovered-message Restore—use a borderless, transparent ghost style, with hover feedback and a visible keyboard-focus outline. Pending-action review buttons, operation Cancel and edit-preview Copy/Wrap retain outlined secondary-button boundaries. Informational metrics remain plain text.

The **transcript** contains user and assistant turns. An assistant turn can include reasoning, tool activity and response text—not just its final answer. The Status area below shows activity, model/thinking controls and Pi-reported usage metrics.

The **Transcript pane** scrolls vertically only. Long text and links wrap; wide code blocks, tables and tool output can scroll sideways within their own bounds.

Empty assistant text/reasoning entries do not display blank turn markers or gaps. This includes Copilot assistant messages with tool requests but no prose; their tool cards remain visible. If text arrives later, that assistant entry appears in its original position.

[Typography settings](settings.md#typography) let you choose conversation/composer and code/tool-output fonts and sizes independently. Interface typography stays unchanged; zoom still scales the whole window.

## Operation cards

Operation cards show an operation's title and content. **CONFIGURATION CHANGE**, **STEERING** and **QUEUED** keep the same uppercase title throughout their lifetime.

- **Pending:** the title shimmers and the card stays in the shared bottom-pinned stack, including while you read older output.
- **Succeeded:** shimmering stops and the same card joins normal transcript flow. Later entries follow it; no extra success label is needed.
- **Failed:** a red accent and **Failed** outcome, with **Error details** when available.
- **Outcome unknown / Not applied:** a muted grey accent, explicit outcome text and **Details** when available. Unknown means the operation might have taken effect; Not applied means it did not.

**Cancel** appears only when the operation can actually be withdrawn. Confirmed user cancellation removes the card; hiding potentially delivered work is never treated as cancellation. Pi steering/queued messages do not offer individual cancellation because Pi does not supply targeted queue withdrawal. Whole-queue recovery remains separate.

Configuration changes and delivery errors already represented by a card do not also produce duplicate error banners. Independent session problems still use session notices. Details start collapsed and preserve their open state. Reduced motion makes the pending title static without removing its accessible state.

Pi's matching user event—not its enqueue acknowledgement—settles a steering/queued card at Pi's authoritative position. Its title stays on the adopted user turn for this connection; Nimrod does not write that title into Pi history. Ordinary idle sends remain ordinary user turns.

The migration is source-implemented; regression tests and native visual acceptance remain pending. Configuration Cancel is also available as **Cancel pending configuration change** in the command palette (no default shortcut).

## Tool and reasoning cards

Click a disclosure arrow or summary to expand a card.

- An **Activity card** groups consecutive reasoning and/or tool cards in one disclosure. Expand it to see them in their original order. Response text and user turns stay outside the group. The live group opens while the agent works and normally collapses when the agent moves on to a response or finishes the turn. The summary starts directly with tool-call and reasoning-step counts as applicable, plus any failed or stopped calls. Tool-only groups also list the distinct tool names. Your disclosure choice wins, and the group stays open if you’re inspecting it. A single card has no extra disclosure.
- A closed Activity card renders its summary, not the cards inside it. Opening it shows the latest results. Closing it releases its child views. Built-in cards also defer rich output until expanded, and **Raw inputs**, **Raw output**, **Script** and **Output** load independently. This works even when turn virtualization is disabled. Visible image thumbnails remain part of the summary.
- **Tool cards** show one invocation with an input preview, raw inputs and output. Expand for full details; summaries don't use hover tooltips.
- **Reasoning cards** show thinking text supplied by the harness.
- A temporary **parallel-tools overview** summarizes overlapping executions without replacing individual cards.
- **Skill invocations** appear immediately as user turns, with delivery errors shown on the invocation and no separate pending Command card. The disclosure starts collapsed with the command and its arguments. Expand it to read the instructions, or see a spinner while they’re still loading. If no instructions are available, the disclosure says so.

Cards start closed. Sustained non-empty execution updates may open a running tool after about half a second; a fast final result alone does not. Your manual disclosure choice wins. Inspecting one tool's output does not reset another tool's reading position.

A tool may keep its activity indicator after execution finishes while Pi processes the result. Receiving the result text alone does not end that phase. Interrupted tools retain their stopped indication if late output arrives.

### Built-in tool presentations

Each Pi built-in has a dedicated [card plugin](card-plugins.md#matching-and-overrides). Read summaries include the requested path and line range when supplied. Write cards show the destination and literal **Requested content**, separately scrollable from Pi's output; this previews the input, not a successful write. Grep/find show the pattern and path, and ls shows the directory. Edit cards retain requested diffs with Wrap/Copy. Closing and reopening an individual card preserves Pi Edit’s Wrap choice and Codex Web search’s filter and Show all choice. Closing its enclosing Activity group or evicting the turn can reset those controls. Unknown tools use a generic card, and personal plugins can override built-in presentation.

### Images viewed by Codex and Antigravity

Recognized image tool results show an uncropped thumbnail beneath the summary row, even when the tool card is collapsed. Click it to fit the whole image in the [image viewer](#image-links). Press Escape or use the close button to return. Expand the tool card for raw details.

Nimrod loads the file from the harness-reported local path, including files outside the project. It does not fetch URLs or store the image in history. Reopening a conversation shows the file as it exists when the preview loads, not necessarily what the agent saw. Missing, unreadable, unsupported or oversized files show **Image unavailable**.

### Images generated by Codex

A **Generate image** Tool card shows progress and adds a thumbnail when Codex returns the image. The thumbnail opens the same viewer and offers the same Copy action as a viewed image. Expand the card for generation details rather than encoded image bytes. On Resume, the thumbnail is available only if Codex includes the image bytes in history. An artifact ID or saved path alone does not load a preview.

Antigravity-generated images can appear as [image links](#image-links) in the assistant reply instead of in a generation card.

### Pi codemode groups

Codemode scripts appear as one grouped tool card. While running, **n/m calls** and a small progress bar show completed calls out of calls discovered so far. More calls can start as the script runs, so the denominator can increase; reaching n/n does not mean the script has finished. Once it finishes, the summary shows the call count, with failures called out even if the script handled them successfully.

Expand the group to inspect each child tool independently. **Script** reveals the JavaScript; **Output** reveals what the script printed, separately from child results. Expanding or reading one output preserves the others' disclosures and reading positions. Calls with no available parent stay visible as ordinary tool cards.

When resuming history, Pi may retain child names, inputs and statuses without their output. Saved children use the same tool cards and personal plugins as live calls, with themed success/failure dots and whatever input previews or errors Pi retained. Missing inputs or output are simply omitted, without placeholder messages. A **+** after the count and an incomplete-record note mean Pi's saved record is incomplete; omitted calls/results cannot be recovered by Nimrod.

### Copilot question/answer cards

After Copilot reports an answer, its question card shows just the question with a small speech-bubble icon and your answer inset beneath it, marked by a short theme-accent line. The reply line begins beneath the speech-bubble icon, using the same 2px line and 12px inner spacing as nested quotes rather than adding another question-text indent. There is no extra title, badge or enclosing box. Long questions and answers wrap; multiline replies stay literal.

Expand the disclosure to see the offered options as a numbered list in conversation typography (not a code block), **Raw inputs** and the original **Raw output**. Older schema-based questions retain their labelled answers. Pending, cancelled, interrupted, failed or unrecognized results retain the ordinary tool presentation rather than inventing an answer. This read-only transcript card is separate from the [Question picker](copilot.md#answer-agent-questions) and never submits a decision.

### Codex question/answer cards

Answers to Codex async questions use the same speech-bubble question and inset, accent-lined reply as Copilot. Questions and answers stay literal, including multiline text. Expand the card for the original **Raw message**; the offered choices remain in Codex's earlier question message. This presentation applies to both live answers and saved conversation history.

These remain your messages, not tool results or proof that Codex accepted delivery. Existing delivery errors and uncertainty are reported normally. Ignore sends no message and creates no answer card; the interactive [Question picker](codex.md#structured-questions-and-experimental-protocol) is unchanged.

### Copilot plan review cards

After an exit-plan tool call completes, **Plan review** shows Copilot's reported
outcome in the same compact, read-only style as question/answer cards. Expand it
for the Markdown plan summary and exact raw inputs/results. The summary is what
Copilot supplied to the tool, not a separately loaded plan file. Pending decisions
use the [Plan review picker and Review plan banner](copilot.md#plan-and-autopilot),
not buttons inside this transcript card.

### Copilot web cards

Copilot web searches—including its built-in GitHub MCP web search—show the full query in the summary and a formatted **Answer** when expanded. Numbered citations link to source pages; a deduplicated **Sources** list shows their titles and domains. The answer is Copilot's generated summary, not independently verified by Nimrod.

Fetch cards show the requested URL in the summary, a clickable **Page** URL (or **Redirected to** for an explicitly reported redirect), and readable page content. Relative links resolve against the returned page. A reported truncation appears as **Partial content**; Nimrod does not automatically fetch the rest. Raw-source responses remain literal, and failures retain the tool's error message.

Web sections use compact headings and wrapping text/links; code retains its whitespace. Remote images are not loaded. Links use the normal external browser handler, and exact original results remain in **Raw output**. Unknown payloads fall back to literal output.

### Console-style command output

Shell cards share the same layout across Pi, Copilot, Claude Code, Codex and Antigravity. A multiline command shows its first nonblank line in the summary; expand **Raw inputs** for the full command. The primary output viewport has no separate Live output/Result headings and uses soft-wrapping at the card’s edge while preserving indentation and breaking long paths/tokens as needed. Closed **Raw inputs** and **Raw output** disclosures sit underneath; Raw output retains exact supplied live/final text. A matching colorless final extension preserves live colors without repeating the log; a replacement/truncated final snapshot remains authoritative. Failures and supplied nonzero exit diagnostics stay visible. Custom plugins using the shared shell component get the same layout; fully custom cards control their own presentation.

Copilot’s **Running command** card additionally keeps its native final preview/metadata in Raw output instead of adding a second result block. Resumed history uses the output the harness supplies; Copilot history may contain a preview rather than the full live log.

Bash, shell and terminal tool cards render ANSI colors and text styles in both live output and results. Carriage returns, backspaces, tabs, line clearing and common relative cursor movements render progress updates instead of printing escape codes. Output remains selectable text in the existing scrollable viewport; colors follow the theme's terminal palette where available. Copilot cards preserve colors supplied by its live shell stream rather than replacing them with its colorless progress snapshots. Final results and resumed history may still be plain text when that is all Copilot supplies; Nimrod does not infer colors from test dots or other text.

When rendering changes the supplied text, a separate **Raw output** disclosure retains the exact original output, including escape sequences. Formatted or customized plugin sections also retain Raw output when their visible text does not contain the exact original output. Once needed, the disclosure stays available for that tool call—even if later snapshots are plain text—so streaming updates do not repeatedly show and hide it. Other tools keep literal output unless their card plugin requests console rendering.

This is a log renderer, not an interactive terminal: full-screen applications, alternate screens, terminal resizing and exact wide/combining-character cursor geometry are not emulated. Unsupported terminal controls are ignored; terminal titles, clipboard commands and embedded terminal links have no effect. Nimrod renders what Pi supplies—it cannot recover omitted/truncated output or make a command behave as though it had a TTY.

## Code and links

Code blocks have **Pop out** and **Copy** icons. Copy returns source text and briefly shows a checkmark on success. Hover an assistant turn to reveal **Pop out response**, or focus the button with the keyboard. Activate it to capture the response text without reasoning or tool cards. [Pop-outs](pop-outs.md) are separate reference windows; later output does not update the capture.

Use a language label after a Markdown fence for reliable [syntax highlighting](syntax-highlighting.md). Unlabeled user code uses conservative detection; unlabeled agent/reasoning code stays plain.

Linked files open in VS Code, with supported line/column forms such as `path:line:column`, `path#Lline` and `file:///…#Lline`. File targets must exist. Plain path-looking text is not automatically linked. HTTP(S) links open your default browser, not the app's conversation window, including **Open Link** from the link's native right-click menu. External navigation and new-window requests cannot replace Nimrod with a webpage. If the browser cannot be opened, Nimrod reports the failure without loading the page itself. On Linux, Nimrod requests foreground activation through the desktop; whether an already-open browser is raised depends on the compositor and browser.

Right-click a web or file link in the Transcript (or focus it and press **Shift+F10**) and choose **Copy Link** to copy its destination, not its label. You can also use **Copy Link** on a local image thumbnail. For file links, choose **Open location** to reveal the file in Finder on macOS or your file manager on Linux. On Linux desktops without file-selection support, Nimrod opens the containing folder instead. This ignores any line or column in the link and doesn’t open the file itself.

### Image links

Assistant replies automatically preview linked local PNG, JPEG, GIF, and WebP files, including Markdown image embeds. Nimrod checks the file contents, not its extension, and the file can be outside the project. If a local image link is the only content in its paragraph or list item, the loaded preview replaces the link. A lone unordered bullet is removed; numbering and multi-item lists stay intact. With any other text or content, the link stays in place and the thumbnail appears beside it. If the same Markdown block embeds an image and links to the same destination separately, only the embed gets a preview. The separate link stays clickable. Missing or unreadable local images stay as links.

Hover over a thumbnail or Tab to its **Copy image** control to reveal the Copy icon in its upper-right corner. This copies the image without opening the viewer. Click the thumbnail itself to open the whole image in a snug, centered viewer capped at 80% of the window height. Drag the title bar to move the viewer within the window; it opens centered each time. Hover over the viewer or Tab to its controls to reveal the **Copy image** and **Close** icons in the upper-right of the title bar. **Copy image** copies full-resolution pixels to the clipboard (up to 32 megapixels), not the link or the scaled preview. Press Escape or choose **Close** to return to the Transcript.

Remote links to supported image filenames offer **Preview**. Nimrod contacts the host only when you click it, not when you read or resume the conversation. Preview is limited to direct public HTTP(S) image links; redirects and private-network destinations aren’t followed. Use the original link to open other targets normally.

### Audio links

Assistant replies show a round **Play** button (▶) next to MP3 and WAV links. Nimrod leaves the original link in place and loads the file only when you click **Play**. Playback supports files inside the project directory and direct public HTTP(S) links (no redirects), up to 32 MiB. Codec support depends on your platform’s webview. If it asks you to **Play loaded audio**, click again to start playback.

**Pause** keeps your place in the clip. Starting a different clip or switching sessions stops playback.

### Mermaid diagrams

A complete fenced `mermaid` block in an assistant reply renders as a diagram in the transcript. Expand **Diagram source** to inspect the code, or use the block’s **Copy** button. Unsupported or invalid diagrams stay visible as code blocks. Interactive links and external assets aren’t supported.

Just ask for a diagram. Nimrod automatically tells the model about Mermaid in new Pi, Copilot, and Codex sessions, and when connecting to saved Pi or Copilot sessions. It doesn’t rewrite your messages. Nimrod doesn’t add guidance when attaching to an existing Codex thread, but you can still ask for a fenced `mermaid` block directly.

## Long conversations

When you resume a large saved session, the Transcript shows recent history first. Scroll up near the start of the loaded history to load more automatically. Older turns appear above your reading position, and scrolling back toward the latest turn restores the intervening content as you approach it. A large turn can span multiple loads; loading earlier history doesn’t block the Composer. Codex fetches older pages on demand; other harnesses may need to receive their saved history before showing the first batch.

Nimrod renders a window of turns around your reading position. A turn starts with a top-level user message and includes the replies, reasoning and tools that follow. Scroll normally to load older or newer turns. Nested work stays with its owning turn, including a background subagent report that arrives after later prompts. The scrollbar uses estimated heights until those turns have been displayed, so its size and position can adjust.

[Global Settings → Performance](settings.md#performance) sets a soft limit. Visible content, selections, focus and streaming work can keep extra turns mounted. Individual turns can still be large. Nimrod retains conversation data and remembers manual tool, reasoning and activity disclosures. Custom cards are recreated after turn eviction or closing their enclosing Activity card. Their private controls may reset. Only mounted text is available for browser selection, search and accessibility; use **0** to keep the full transcript rendered.

## Auto-follow and reading older output

When you're following live work near the bottom, incoming output keeps the transcript at the bottom. Scroll upward to pause and read older content; return near the bottom to follow again.

Sending while idle jumps to the bottom and enables auto-follow by default. Steering and queued follow-ups preserve your reading position. Change **Settings → Appearance → Auto-follow after sending** to **Always**, **When idle** (default), or **Never**. Never preserves current scroll intent—it does not turn off already-active following. The jump happens when you submit, before Pi responds or image preparation finishes; scrolling upward afterward pauses following. Non-message commands such as `/name` and `/compact` do not jump.

Streaming, card expansion, window resizing, zoom and ordinary session switching preserve reader intent rather than pulling you out of older history. Primary output, Raw output and Script or Raw inputs have independent reading positions. Automatic collapse waits while you focus or select content inside a card. You can still collapse it explicitly.

Each open session retains its draft, disclosures and reading position while hidden. Background agents keep working, but hidden transcripts wait to update until you switch back, then show the latest content. Automatic tool disclosure delay and minimum visible dwell pause while a session is hidden; a tool that finishes entirely in the background does not open just because you return. [Reload](sessions.md#reload-session) reloads history at an explicit resume boundary and resets disclosures. A [notification click](notifications.md#click-to-open-the-session) intentionally jumps its target to the bottom and re-enables auto-follow.

Appearance follows [Settings](settings.md) and [Themes](themes.md); whole-app zoom changes scale, not conversation content.
