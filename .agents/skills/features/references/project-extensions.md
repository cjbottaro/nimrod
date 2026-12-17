# Project extensions

Nimrod is an extensible GUI for agent harnesses. **Project extensions** add behavior to the project workspace: observe lifecycle events, read project and session context, and contribute to Nimrod-owned UI surfaces. [Card plugins](card-plugins.md) remain the contract for rendering transcript content. Sharing discovery, packaging or tooling does not grant a card plugin project-level capabilities.

The initial runtime is an in-process JavaScript module contract, separate from card rendering. See [usage](../../../../docs/project-extensions.md) and [verification](verification.md#project-extension-runtime). PR workflow code lives in extensions, not the shared shell.

### Protocol v1

- Discover one `.nimrod/extension.json` and `.nimrod/extension.js` pair from the exact project root. The manifest declares `version`, `id`, `name`, `metadataKey`, `actions`, optional `refreshSeconds` (15–3600), and `refreshOnSettlement`. An action declares `id`, `label`, `detail`, `rowMenu`, `requiresMetadata`, and optional `input` dialog title. Only session scope is exposed in v1.
- Core imports the approved self-contained JavaScript module in the project webview and calls `handle(request, api)`; TypeScript can be bundled to the JavaScript entry externally. The first refresh runs on activation, after session restoration at startup. Both operations include `version` and `project`. `event: "refresh"` includes `sessions` (up to 24 linked rows with opaque `id`, `title`, `harness`, string `metadata`); return `{rows:[{id,indicators,error?}]}`. Each row supports up to three `{icon,tone,label}` indicators. `event: "action"` includes `action`, `session`, and optional `input`; return `{metadata?: string|null, refresh?: true, error?: string}`. Null explicitly removes metadata. Native approval is tied to a digest of both files and the canonical project. JavaScript runs in the project webview as trusted code, not in a sandbox; only the two top-level files are hashed. `api.githubReviews(urls)` is a fixed, bounded read-only Github.com review query through authenticated `gh`: it accepts up to 12 canonical PR URLs and returns viewer and aligned PR data. No caller-defined query or process arguments.
- `src/project-extensions.ts` owns scheduling, generation checks, action lifetime and structured rendering; `src-tauri/src/project_extensions.rs` owns discovery, approval, size/time bounds and invocation. V1 only exposes session settlement as a refresh trigger, not the general hook or harness-event APIs below. The interval is a manifest feature of this initial event protocol, not a public general scheduler. `github-pull-request` is a compatibility metadata key backed by existing PR link storage to preserve previously saved links without rewriting history.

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

## Actions

Project extensions can register first-class **Nimrod actions**, not harness slash commands. Use a stable namespaced ID, label, description, project or session scope, and an invocation handler. Nimrod registers them in the same action registry, dispatches them through the same eligibility checks, and exposes them in the command palette and Keybindings; default shortcuts may be empty. Extensions can opt eligible session actions into the session-row context menu. Menu actions capture that row's identity; palette and shortcut actions capture the selected session on invocation. Never retarget to the current selection if the original target disappears. Host-owned dialogs and feedback preserve the normal focus and interaction contracts.

An action is available only while its owning extension is active and its target is eligible. Disable or unload removes its entries and prevents stale invocations; keep user keybinding overrides so they work again when the same action ID returns. Registering an action does not expose it through the local CLI or give permission to invoke other actions; those are separate capability decisions. See [Keybindings](keybindings.md#invariants) for the shared registry contract.

## First consumer: team PR review status

Start with activation/disposal, linked-session snapshots, a settlement hook and a session-row contribution. Use one refresh path for initial/link changes, periodic timer ticks, settlement and explicit refresh. Deduplicate work by PR where inputs permit; a settlement or manual refresh during an older read can queue one follow-up. Fan out only to still-matching sessions. No skill detection or harness-specific tool-output parsing.

Keep GitHub lifecycle (open, draft, merged, closed) separate from review signals. The team extension decides when to show red **×** for changes requested, green **✓** for approval, and amber **↻** when the current head differs from the viewer's last reviewed revision. The head-change signal can coexist with a verdict. Review-request indicators are out of scope for this first consumer. Persona attribution, what supersedes a prior objection, and whether bot approval counts belong to the team extension, not Nimrod. A shared bot's GitHub identity alone cannot establish which person reviewed a revision. The extension can reuse the team's read-only classification logic without importing its Slack reporting or review-publication behavior. An optional later explicit handoff after publishing can carry a PR and the exact reviewed commit, without adding a skill hook.

**Link pull request…** and **Refresh PR status** are extension-owned actions. The extension owns the link, repository default and workflow policy; Nimrod provides session-scoped metadata storage, actions and UI slots. No approved extension means no PR actions or polling.

See [CLI actions](cli-actions.md) for the separate local action mechanism.
