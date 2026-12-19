---
name: ui-customization
description: Nimrod workspace layout, Project bar, styles and themes through the unified extension SDK; retained host behavior and legacy template compatibility.
---

# UI customization through extensions

For new work, use one v2 Nimrod extension package. Read the [portable authoring skill](../project-extensions/authoring/SKILL.md), then its [layout](../project-extensions/authoring/references/layout.md), [styling](../project-extensions/authoring/references/styling.md) or [themes](../project-extensions/authoring/references/themes.md) reference as needed. In an installation these are available via `nimrod extension [REF]`. Workspace and Project bar overrides use `@nimrod/layout`; styles and themes alone need no script.

For host work, read the [features index](../features/SKILL.md), [architecture](../features/references/architecture.md), [Solid ownership](../features/references/solid-frontend.md) and [UI vocabulary](../nimrod-ui-vocabulary/SKILL.md). The [retained layout contract](../features/references/ui-templates.md) owns preparation, bindings, reload and recovery. It also documents fixed global HTML/CSS files for existing users. Keep those files non-executable; do not use that compatibility reader as a new authoring path.

## Ownership

- Layout arranges the Project bar, Session sidebar, resize handle and conversation-content container. Transcript, Status area and Composer keep their own mounted behavior. Workspace styles can arrange existing UI; there is no independent replacement slot for those session regions.
- Programmable layout produces a synchronous detached Solid snapshot using public slots, named actions and value bindings. The host owns focus/IME, keyboard behavior, drafts, controls, disclosure, accessibility and scroll. Do not retain listeners, private DOM nodes, IPC or harness controllers in layout markup.
- Use the same public bindings and validation for bundled and installed layout. Validate before moving live nodes. Preserve recovery via Settings and the command palette. Keep stylesheet effects scoped to the owning surface; Settings, dialogs, notices and native windows are not layout slots.
- Approvals, project/global precedence and activation are owned by the [extension runtime](../features/references/project-extensions.md). Do not silently enable executable UI or widen scope when migrating a legacy customization.

## Review

Cover default and alternate layouts through the external loader, malformed contributions, retained focus/selection/draft/scroll, and disable/reload fallback. Use shared behavior components rather than remounting owned regions or inventing a second binding language. Record executed evidence in [verification](../features/references/verification.md), not in this skill. [Customize Nimrod…](../customize-nimrod/SKILL.md) owns the separate session workflow. Follow repository worktree and validation policy.
