---
name: nimrod-extensions
description: Author Nimrod extensions for cards, layout, styling, themes and project workflows.
---

# Nimrod extensions

A Nimrod extension is one package with any combination of supported contributions. It is not a harness plugin. Start with `nimrod extension manifest`, then read only the references for the requested customization. In a checkout, the same files are in the adjacent `references/` directory.

| Command suffix | Covers |
| --- | --- |
| manifest | Installation, declarations, trust and precedence |
| lifecycle, sdk, ui | Activation, supported imports and Solid view ownership |
| sidebar, actions, settings, processes | Project workflows and narrow host capabilities |
| cards | Tool, custom-message, reasoning and parallel card presentation |
| layout, styling, themes | Workspace, Project bar, scoped CSS and palettes |
| examples, testing | Small starter and offline verification |

Read existing packages first. Default to the exact project unless the user requests global scope. Do not edit the app, harness configuration, or another extension as a workaround. Loader approval and visual acceptance are separate from editing files.
