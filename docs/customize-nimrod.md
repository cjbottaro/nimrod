# Customize Nimrod

Type `/nimrod-extension` in the Composer of a connected session. For example:

```text
/nimrod-extension Let's add a refresh action to our extension.
/nimrod-extension Create a project extension that styles the Project bar.
```

You can also choose **Customize Nimrod…** from the command palette or pick the skill in **Browse skills…**. Both insert it before text already in the Composer and focus the prompt field. They don't send. **Customize Nimrod…** is bindable with no default shortcut.

Press Enter when ready. With no request, the included instructions ask the agent to clarify what you want to create or change before editing.

## An ordinary user message

Nimrod sends one normal user turn with the installed authoring brief and your exact request. It doesn't install a skill in the harness, add hidden system context or change permissions. Normal Send rules still apply. The Transcript shows the same collapsed skill disclosure as other skill invocations, with your request outside it. Expand it to see the instructions that were actually sent.

## Guidance belongs to the installed app

The brief points the agent to `nimrod extension [REF]` and the version-matched [extension guide](project-extensions.md), without requiring a Nimrod checkout. It identifies project/global installation paths and explains how to [reload customizations](cli-actions.md) in the originating project. Nimrod doesn't make edits or reload anything merely by sending the message.

## Availability and connection changes

The action doesn't start or resume a session. If the harness already advertises a command or alias named `/nimrod-extension`, that command keeps the name in that session. If the installed authoring guidance can't be loaded, Nimrod keeps your draft and reports why nothing was sent.
