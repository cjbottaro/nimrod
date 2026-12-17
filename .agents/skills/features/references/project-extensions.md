# Project extensions

Nimrod is an extensible GUI for agent harnesses. **Project extensions** add behavior to the project workspace: observe lifecycle events, read project and session context, and contribute to Nimrod-owned UI surfaces. [Card plugins](card-plugins.md) remain the contract for rendering transcript content. Sharing discovery, packaging or tooling does not grant a card plugin project-level capabilities.

This reference describes the extension design, not an available API. The existing pull-request indicator is built into the shared shell; it is the first use case for the extension boundary, not a project extension today.

## Activation and context

- An extension has a project-scoped activation and a disposal lifetime. Enabling it is explicit; opening a checkout must not execute extension code found in that repository. Keep discovery separate from authorization. Define execution isolation and access policy before exposing privileged operations; the card-renderer runtime is not a precedent for granting them.
- Provide read-only snapshots with canonical project identity and opaque session identities. Expose only fields needed by supported consumers, initially open-session membership, harness identity, activity, and linked PR metadata. Include disconnected open sessions. Captured targets never fall back to the selected session. Do not expose transcripts, drafts, credentials, or internal harness controllers by default.
- Close, disable, reload and project disposal revoke subscriptions and owned UI contributions. Async results must not mutate a retired activation, removed session or superseded link. Explicit metadata writes and externally callable actions, if added, must target the originating session or PR rather than implicit focus.

## Events and time

- **Nimrod hooks** describe Nimrod-owned facts: project/session lifecycle, metadata changes, and observable session settlement. Keep these semantic and cross-harness where supported. A session waiting for input, disconnecting, or becoming unavailable is not a settled turn. Settlement is not proof that a particular tool ran or that a GitHub write succeeded.
- **Harness events** are optional, namespaced, and discoverable by capability. Forward only events the concrete adapter can observe through supported interfaces, preserving their native meaning. Observation does not imply interception, mutation, or parity; do not invent events to emulate an unsupported harness hook. Preserve each harness's ordering and lifecycle authority.
- **Timers** are not a first-class Nimrod API initially. Use ordinary runtime timers and cancel them at disposal; guard late results. A host scheduler is worth revisiting if shared policy is needed across extensions/windows (coalesced wakeups, sleep recovery, visibility or resource budgets), not merely to support polling.

## UI contributions

Extensions publish into named, owned UI slots; start with a session-row indicator beside the GitHub lifecycle icon. Nimrod owns mounting, accessibility, focus, scroll, and removal. Contributions never implicitly select, reorder, connect or mark sessions unread. Prefer structured icon, semantic tone, accessible label and tooltip data over arbitrary DOM access to the shell. Use the same contribution API for bundled and external behavior.

## First consumer: team PR review status

Start with activation/disposal, linked-session snapshots, a settlement hook and a session-row contribution. Use one refresh path for initial/link changes, periodic timer ticks, settlement and explicit refresh. Deduplicate work by PR where inputs permit; a settlement or manual refresh during an older read can queue one follow-up. Fan out only to still-matching sessions. No skill detection or harness-specific tool-output parsing.

Keep GitHub lifecycle (open, draft, merged, closed) separate from review signals. The team extension decides when to show red **×** for changes requested, green **✓** for approval, and amber **↻** when the current head differs from the viewer's last reviewed revision. The head-change signal can coexist with a verdict. Review-request indicators are out of scope for this first consumer. Persona attribution, what supersedes a prior objection, and whether bot approval counts belong to the team extension, not Nimrod. A shared bot's GitHub identity alone cannot establish which person reviewed a revision. The extension can reuse the team's read-only classification logic without importing its Slack reporting or review-publication behavior. An optional later explicit handoff after publishing can carry a PR and the exact reviewed commit, without adding a skill hook.

See [Pull request indicator](sidebar-attention.md#pull-request-indicator) for current built-in behavior and [CLI actions](cli-actions.md) for the existing, separate local action mechanism.
