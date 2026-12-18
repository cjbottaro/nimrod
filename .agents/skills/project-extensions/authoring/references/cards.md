# Transcript cards

Declare `contributes.cards: true`, return `cards: [...]` from activate, and use `@nimrod/cards`. Tool cards can match normalized tool names; non-Pi renderers may also match kinds with explicit targets. Specify the actual harness source and agent when necessary rather than relying on a display label. Custom-message cards declare `customTypes`; other card families declare `kind: "reasoning"` or `kind: "parallel"`.

Use `defineToolPlugin` for a summary/body presentation, `defineSolidToolCard` or `defineSolidCard` for mounted Solid content, or API v2 `mount(context)` with update/dispose for retained DOM. Read live props in JSX/accessors. Nimrod owns disclosure, routing, exact raw recovery and fallback. Never use presentation as authority to send prompts, run commands, or answer harness requests. Selection is fixed per mounted card; retired code falls back without dispatching callbacks to a disabled package.
