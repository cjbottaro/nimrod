# Attach images

Drop one or more local image files onto the **conversation area** (including the Transcript pane, Status area, and Composer), or copy an image and press **⌘/Ctrl+V** in the prompt field. A single overlay marks the whole drop target. Dropping files attaches them to the current draft without changing its text or sending it.
The composer shows a thumbnail with a Remove button. Paste again to attach more
images, or drop more files; add an optional message, then press Enter. Image-only messages work too.
Text paste retains normal selection/insertion behavior. If a still image is too large, Nimrod scales it down before showing the thumbnail. Images that already fit are left unchanged. If an image can’t be resized without losing animation or exceeding input limits, the error appears only in the session where you attached it.

**Antigravity and Codex** let you paste and preview images while the session is working, when the agent or model advertises image input. An image draft can’t steer the active turn: remove all attachments to steer with text, or wait until idle and explicitly send the draft. Captions are optional. Images also work in **Pi, Claude Code and Copilot** sessions. In Pi, Enter sends/steers, and
Option-Enter (Alt-Enter on Linux) queues a follow-up while Pi is working. Copilot
sends images while idle; busy Send keeps the draft, without steering or queueing.
### Images with skills

In **Pi, Copilot, Claude Code, and Codex**, attach an image and type an available
skill invocation, or choose **Browse skills…** with an image already attached.
Send the skill and images together; the usual image limits and skill delivery
rules still apply. Unsupported slash input preserves both text and images.
Antigravity supports images in ordinary messages, but its command catalog does
not identify invocable skills for Nimrod.

Attachments appear in user turns, including restored history when the harness
supplies image bytes. Copilot sends inline image blobs—no temporary files or
file-path references. Unsupported or unavailable saved attachments show their
reported metadata instead of being fetched from a path or URL.

## Transcript feedback

Images appear in a local user turn after their bytes are prepared. Copilot's
user echo updates that same turn rather than duplicating it. When Pi starts
that prompt, its actual user turn replaces the preview in place—even if Pi resizes
or re-encodes the image. Pi's coordinate-scaling note is hidden in the transcript;
other image-processing notes remain visible. Assistant output follows
that single turn; ordinary idle sends are never pinned. Images that finish loading
later retain auto-follow through the image and subsequent output, unless you
have scrolled up to read earlier messages.
Sending images uses the same **Auto-follow after sending** preference as text. Explicit queued follow-ups
retain their [usual sticky behavior](writing-messages.md#queued-messages) until consumed.

This uses Pi's prompt-preflight metadata. Older Pi versions without that metadata,
or extensions that rewrite queued image content, can leave a preview unconfirmed;
Nimrod does not guess delivery from a caption or automatically send it again.

## Drafts and recovery

Send immediately clears the submitted text/images, before image preparation or Pi
acknowledgement finishes. No submission recovery copy is saved. Failed or uncertain
sends show an error; type or paste a new message if needed. Receipts never change
text/images added afterward. Uncertainty does not add a recovery action or block a
new submission once the session is connected and available.
Saved-session image drafts are stored locally, separate from Pi history. Temporary
session images stay in memory and are lost when that session closes or the app
reloads/quits. If an image cannot be read when Send is attempted, nothing is sent:
the attempted message is discarded and the error is shown.

There is no separate image-send recovery section or Restore images action. Images
in accepted user turns belong to their harness's conversation history. A later model/provider
failure does not turn an accepted message into a failed send.

Pi Stop's existing queue restoration returns text only. It does not reconstruct image
attachments; paste an image again if you decide to send it in a new message. Empty
image-only queue text does not create a blank Restore row.

## Limits and platform status

- PNG, JPEG, WebP and GIF; no SVG or arbitrary clipboard HTML images.
- Up to 8 images, 4 MiB each, 8 MiB total per message, 32 megapixels per image. The resize path accepts source files up to 32 MiB. Oversized GIFs and animated PNG/WebP files are not flattened.
- Local image draft storage is bounded to 128 MiB. Unreferenced persistent images
  older than 24 hours are cleaned when another image is saved; temporary storage
  is released when its session closes.
- The harness remains responsible for model/provider image support and normalization.
  Copilot's advertised model formats/count/size limits can narrow these bounds;
  explicitly non-vision models cannot send images. Missing model metadata leaves
  final acceptance to Copilot. A model change never silently drops draft images.
- Paste events are the shared path. A native clipboard fallback reads screenshots
  and other OS image representations when the paste event exposes no image/text.
  Finder/file-manager copied files and HTML-only clipboard images are not imported via paste. Drop local files directly from the file manager instead. Dropped URLs and HTML are not imported as image attachments.
- Copilot SDK delivery and restored image-byte handling have offline fixtures,
  but those new fixtures have not been run. Installed-CLI/model acceptance and
  actual-app behavior remain unverified.
- Native macOS screenshot/image paste and Linux desktop/Wayland clipboard acceptance
  still require manual verification, as does file-manager drag and drop on macOS and Linux. Native clipboard support varies by desktop. No file picker is included.
