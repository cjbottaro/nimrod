# Customize Nimrod request contract

The [Customize Nimrod skill](../../customize-nimrod/SKILL.md) owns the workflow. [User guide](../../../../docs/customize-nimrod.md); [verification](verification.md#customize-nimrod).

## Session action and normal submission

The project shell offers `/nimrod-extension` in the Composer and Skills browser. Merge its metadata into the Composer's view of the catalog, not the integration's session command port. A native command or alias with the same spelling takes precedence. **Customize Nimrod…** is a bindable staging action without a default shortcut. It targets the presented session and uses the same stage operation as **Browse skills…**. Stage before exact draft text, preserve attachments, focus without scrolling, and do not duplicate an existing built-in invocation. Do not overwrite another slash command already in the draft.

On Send, consume the slash token and one separating whitespace character, keeping all remaining request text. An empty request is valid. Expand before the native slash dispatch branch and continue through ordinary Send validation, image preparation, mode, optimistic preview, recency/follow, draft clearing and settlement. Pi/Codex may steer; busy-rejecting integrations keep their ordinary restrictions. No Command card, new queue, forced Stop, direct per-harness RPC, draft restoration or retry after uncertainty.

## Installed authoring references

The native `customization_authoring_context` resolves the owning project directory, global extension directory, bundled skill/SDK resources and running executable path. The app preloads this on project entry without blocking startup. The view accepts only context for the current project; missing/failed context gives feedback and preserves the draft. Retry context loading on a subsequent explicit Send attempt after a read failure, never replay a prompt.

The brief points to the installed `nimrod extension [REF]` command and packaged skill/SDK files, without assuming PATH or a checkout. Default to the exact project, unless global scope is requested. Use the target-bound reload CLI where supported and never treat reload success as visual acceptance. No app-source/build/restart fallback. For blank or whitespace-only requests, ask the user's intent without editing.

## Versioned user-message envelope

`src/customization-message.ts` writes `[nimrod-customization:v2]` for the built-in skill. The readable instructions and request labels separate the two parts for the model. The JSON header's exact UTF-16 lengths and matching end marker frame both parts for parsing, including empty requests, multiline text, Unicode or delimiter-like content. V1 messages from the previous modal keep their historical title and semantics. Unknown/malformed versions remain literal user text. No recognition in assistant turns.

The shared user-text boundary calls `renderSkillInvocation` with `/nimrod-extension` and the saved instructions and request. Use the existing lazy collapsed disclosure and keep request text outside it. Preserve disclosure and row identity across optimistic preview, echo, hidden-session catch-up and Resume without file reads.

## Code and fixture map

- `src/nimrod-extension-skill.ts`: Composer-only catalog composition, collision policy, exact request parsing.
- `src/main.ts`, `src/app/session-actions.ts`: project authoring-context ownership and stage entry points.
- `src/conversation-view.ts`: staging, synchronous payload expansion and ordinary Send.
- `src/customization-brief.ts`, `src/customization-message.ts`: exact payload, legacy reader and skill disclosure.
- `test/customization-message.test.ts`, `test/conversation-view.test.ts`, `test/shell.test.ts`, `test/browser/customize-nimrod.spec.ts`: framing, shared composer policy, shell action/shortcut and offline browser fixture. Native/resource tests remain separate.
