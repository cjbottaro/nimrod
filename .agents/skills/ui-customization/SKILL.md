---
name: ui-customization
description: Nimrod layout and styling contributions, public slots, default dogfooding and migration of current workspace and Project bar templates into the unified extension system.
---

# UI customization through extensions

## Direction

Follow the [unified extension decision](../features/references/unified-extensions.md). Layouts, UI components, CSS and themes are contributions to an extension, not separate long-term authoring systems. A style-only package should need no JS or activation. For programmable layouts, compose public host slots with Solid TSX and the same SDK as other extensions. Do not create a new expression language or grant the bundled layout private rendering capabilities.

Read the [features skill](../features/SKILL.md), [architecture](../features/references/architecture.md), [Solid ownership](../features/references/solid-frontend.md) and [UI vocabulary](../nimrod-ui-vocabulary/SKILL.md) before implementation. The five user-facing regions are the **Project bar**, **Session sidebar**, **Transcript**, **Status area** and **Composer**.

**Today** the [existing template loader](../features/references/ui-templates.md) accepts global HTML/CSS, not JSX or executable expressions. Keep that input non-executable during migration. The goals below do not add new supported file formats or slots by themselves.

## Non-negotiable boundary

- The bundled default is an ordinary template using exactly the public template loader, validator, data bindings, actions and component slots. No privileged default-only markup/rendering path. Shared behavior components are allowed and must be equally available to users.
- Layouts place Nimrod-owned components. Regions read a documented presentation model and invoke named actions. Do not expose shell objects, harness controllers, IPC or direct state mutation. Never turn existing template strings into executable code.
- Update text, attributes and availability in place. Do not recreate regions on streaming, configuration or selection updates. Preserve mounted nodes, focus/IME, drafts, disclosures, independent scroll intent and hidden-session catch-up.
- Capabilities and availability remain authoritative. Templates cannot enable unsupported actions, invent metrics, answer permissions or change sending semantics. Follow the [optimistic interaction policy](../features/references/architecture.md#optimistic-interaction-policy).
- Validate before moving live components. Missing/duplicate slots, invalid bindings and malformed templates fall back to the bundled template through the same pipeline at startup; explicit reload failures retain the current UI. Report application-owned errors through the existing notice strip. Never leave users without recovery via Settings/command palette.
- CSS is user-authored presentation code, not a security sandbox. Scope authored selectors to the owned surface, do not allow external stylesheet/resource loading, and keep Settings, dialogs, notices and native windows outside the custom shell.
- The current loader reads only global user configuration. Do not silently enable executable project UI on migration; preserve explicit trust and window ownership.

## Current customization scope

For extension-owned collections, use the [project extension SDK](../project-extensions/SKILL.md). Its optional Solid content slots are not new template syntax or a way to replace native session controls.

The template scope is workspace layout and Project bar templates. The layout places the Project bar, Session sidebar, resize handle and conversation-content container. Transcript, Status area and Composer remain owned by the per-session mounted view. Layout CSS may visually arrange its existing components using the documented styling hooks; independent slots or replacement belong to a separate expansion of the template contract.

Explicit **Reload customizations** refreshes layout/Project bar authoring and the card-plugin catalog without restarting agents; retain the mounted behavior components and reject invalid reloads before changing the current UI.

The Project bar supports live presentation bindings and named action buttons. Core controls own action semantics, accessibility/availability metadata and shortcut hints; templates own content and arrangement. An omitted action is still available through its existing palette/shortcut route.

The [Customize Nimrod… specification](../customize-nimrod/SKILL.md) owns the user-initiated session workflow separately.

The detailed template contract, loading paths, code map and limitations live in [UI templates](../features/references/ui-templates.md). User-facing authoring examples belong in [UI templates guide](../../../docs/ui-templates.md). Verification evidence belongs in [verification](../features/references/verification.md), not here.

## Candidate layout contributions

1. Layout and Project bar: prove composition, reactive values, named actions and default dogfooding.
2. Session sidebar header/row templates: keyed identity with Nimrod-owned list selection, order, attention, menus and resize behavior.
3. Status-area templates: integration-advertised metrics/controls and current availability, without interpreting harness settings.
4. More Composer arrangement around owned prompt, attachment and Send/Stop components; preserve drafts, focus and IME behavior.
5. Transcript containers and card extensions; keep streaming reconciliation and scroll ownership internal. Do not replace these with arbitrary HTML regeneration.

For new programmable contributions use Solid's conditionals and keyed collections rather than extending HTML bindings into another framework. The existing template format, default files and validation behavior are the migration baseline, not a parallel API to expand.

## Change checklist

Define the public bindings/slots/actions first; use them in the default; add fixture coverage for both default and a structurally different custom template; verify invalid input recovery and retained-node updates. Update the canonical internal contract and user guide rather than duplicating API tables here. Follow repository worktree and validation policy; do not run tests/builds without authorization, except the mandatory post-merge compile check.
