# Unified Nimrod extensions

**Decision: one authoring model, multiple contribution points.** This reference owns the approved direction and outstanding cutover criteria. Installed authoring contracts are in the [portable skill](../../project-extensions/authoring/SKILL.md) and [extension guide](../../../../docs/project-extensions.md). The Solid port preserved three existing systems to protect behavior during the rewrite. That was a migration boundary, not the destination. This reference owns the cross-cutting design and migration checklist. Use the [extension runtime](project-extensions.md), [mounted card contract](card-plugins.md) and [retained layout contract](ui-templates.md) for host changes. The latter two also document their legacy compatibility inputs.

## Authoring model

- Call the unit an **extension**. Global and project are installation scopes, not different extension types or APIs. A global installation is available across projects; a project installation belongs to its exact directory. Scope does not grant trust, access to other projects or a shared mutable instance across projects. Each initialized project has its own document and activation lifecycle even within the same webview ([project isolation](multi-project-architecture.md)). Bundled is provenance, not a privileged authoring API.
- Build on the existing `extension.json`, `@nimrod/sdk`, `@nimrod/ui` and the host's [Solid client](solid-frontend.md). One package can combine actions, settings, lifecycle events, session metadata, sidebar collections, Transcript cards, layouts, UI components, stylesheets and themes. Do not make authors assemble a workspace extension plus a separate renderer package plus a template installation.
- Share discovery, validation, approval, compilation, diagnostics, reload and disposal as applicable. Styles or theme data alone must not require a script, activation callback or JS toolchain. Plain JS/TS remains sufficient for behavior. Use Solid TSX for programmable UI, without an author-managed build, second runtime or binding language. Approved v2 packages can omit the entry for declarative styles and themes.
- Preserve contribution-specific interfaces and lifetimes. An activation may span many views; a mounted card receives incremental updates and disposal; a layout arranges retained host slots; a stylesheet has an attachment lifetime. Do not force these through a single catch-all handler or conflate extension manifest version with card API version.
- The host owns session identity, default ordering, native actions, validation, accessibility and focus for its own controls, exact raw recovery and safe fallback. For fully contributed surfaces such as `ui.Collection`, the extension owns its rendering and local browsing mechanics; host intents remain scoped to the mounted contribution. Harnesses own protocol and semantics. A renderer is not authority to send prompts, answer permissions or run commands. No direct IPC or private controllers in the public SDK. Trusted executable code is not sandboxed. Keep scoped styling and a reliable way to recover via Settings and the command palette.

## Dogfooding is a release criterion

Every customizable built-in presentation must be a bundled contribution using the **same public contract** as an installed extension. Packaging at build time and trusted provenance may differ. Matching, public imports, render inputs, lifecycle, supported actions, validation and fallback must not require a private built-in renderer branch. If a default needs a new capability, expose a narrow public primitive or keep the behavior in the host for everyone.

**Portability test:** could an author copy the bundled contribution into a normal extension, give it a non-reserved ID, change its presentation, and use it without private imports or rebuilding Nimrod? Prove this with a fixture through the actual external loader, not only a direct import of the bundled module. Check both the default and a structurally different override, including failure and reload. Keep non-customizable host mechanics explicit; do not fake a tool event to make another surface fit the tool API.

## Current packaging and compatibility

Package discovery, activation, the window presentation registry and the offline authoring CLI use the common extension path. The [manifest reference](../../project-extensions/authoring/references/manifest.md) records declarations, precedence and duplicate policy. Existing card plugins and fixed HTML/CSS templates remain supported for compatibility; do not recommend them for new customizations or transfer their approval into a new package. Preserve existing settings and saved links.

Default layouts import the public slot/binding helpers and bundled styles use the same workspace scoper as package contributions. Named color themes are portable VS Code-style palettes. The system-following Nimrod scheme is the host fallback, not an installed palette. Bundled catalog projections retain their existing IDs and provenance.

## Current presentation inventory

- Pi's tool defaults, shared reasoning and parallel renderer, Copilot's tool categories, Claude Code's Bash/edit renderers, Codex's tool and retained web-search renderers, and the Antigravity/ACP renderers use public card context and helpers. Harness registration still owns native fallback selection. A local copy can declare named/kind selectors or a targeted all-tools fallback; the installed renderer does not inherit approval from the bundled renderer.
- The image preview capability renders only an image identified by the current immutable Codex/Antigravity result; author code does not supply a filesystem path or inline bytes. Native image loading, status, cancellation, and modal focus stay host-owned. Raw/literal fallback serves unknown tools independently of any package.
- Operation/command/configuration rows carry Nimrod action state; skill and customization disclosures project native or versioned user text. Interactive permission/question/plan pickers, streaming identity, disclosure controls, scroll, raw recovery and DOM ownership are host mechanics. They are intentionally not exposed as synthetic tool events.
- The external loader fixture is written to compile bundled source bytes using their public imports, except for reserved card IDs, and supplies sibling modules in the same package. It also checks copied layout styles and a named palette. This fixture is not native acceptance.

## Open design: extension-owned dialogs

Custom workflow presentation should be an extension contribution, not a feature-specific host dialog. For linked creation, explore an optional extension-provided Solid view using public modal and harness-picker primitives, plus a narrow item-scoped create-and-link capability. The host should still own focus, cancellation, capability validation, and native session creation; the extension should own fields, copy, defaults, and layout. Keep the existing generic form as a fallback. This contribution and capability are not available today.

## One offline authoring skill

The CLI is a read-only way to access the **same maintained files**, not a documentation generator. This is separate from [running a reload action](cli-actions.md).

- `nimrod extension` writes the shipped authoring `SKILL.md` byte for byte, including frontmatter and final newline. `nimrod extension <ref>` writes the corresponding maintained reference file unchanged. No wrappers, concatenation, rewriting, status messages or color on stdout.
- Keep the entry short. It directs agents to individual references using commands such as `nimrod extension cards`, `nimrod extension layout` and `nimrod extension styling`. No parallel top-level card-plugin or UI skill commands. The same files must be readable directly in the source checkout when working on unreleased changes.
- Package version-matched files for offline use without an open window, network, project discovery, activation or a checkout. Resolve only known reference names; unknown names fail on stderr with a nonzero exit. Verify byte equality against the repository and packaged files for the entry and every referenced command.
- The [repository skill](../../project-extensions/SKILL.md) owns host implementation and maintenance notes. Only the [portable authoring skill](../../project-extensions/authoring/SKILL.md) and its references are distributed by the command; those files must not rely on private paths or other repository skills.
