---
name: customize-nimrod
description: Specify, implement or review the built-in /nimrod-extension Composer skill, Customize Nimrod staging action, and ordinary user-turn presentation.
---

# Customize Nimrod

`/nimrod-extension [request]` is a Nimrod-owned **Composer skill**, not a harness slash command. It adds installed extension authoring guidance to one ordinary user turn. **Customize Nimrod…** is the discoverable, bindable action that stages the same invocation before the existing draft and focuses the Composer; no modal, no automatic send, no duplicate prefix. Slash suggestions and **Browse skills…** also stage without sending. On explicit Send, a bare invocation is valid: tell the agent to ask what the user wants to create or change and not edit yet.

The command does not start/Resume a session, modify harness configuration, silently install skills, change permissions or submit system context. Use the existing ordinary Send mode and availability for each harness. A same-named native command or alias keeps ownership. Preserve drafts when local guidance or sending policy rejects the request. Never replay after uncertain delivery.

Use the same **skill disclosure** as other skills; collapse the exact instructions by default and render the request separately. Reconcile with the authoritative user turn using normal optimistic Send behavior. Preserve the historical customization envelope and raw fallback.

The [request contract](../features/references/customize-nimrod.md) owns message framing, the authoring-context boundary, and implementation/fixture locations. The [extension skill](../project-extensions/SKILL.md) owns author guidance. For changes, read the [features index](../features/SKILL.md), [Composer](../features/references/composer.md), [slash command ownership](../slash-commands/SKILL.md) and [UI vocabulary](../nimrod-ui-vocabulary/SKILL.md). [Verification](../features/references/verification.md#customize-nimrod) owns executed evidence.
