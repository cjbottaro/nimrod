# Project extensions

The [author guide](../../../../docs/project-extensions.md) and [public types](../../../../src/extension-api.ts) own the manifest, activation API, limits and example. [Card plugins](card-plugins.md) render transcript content; this is a separate project-window lifetime. Keep workflow policy, service identities, resource deduplication and icon artwork in the consuming extension.

## Ownership and lifetime

- `src-tauri/src/project_extensions.rs`: ordered per-directory discovery, bounded manifest/source validation, approval per canonical project + extension ID + digest of both files. Unapproved source is not returned. Invalid siblings report independently. Trusted JS runs in the project webview, not a sandbox. Named executable resolution uses persisted path → field default → discovery. Window/activation-owned cancellation receivers cover semaphore waits and direct children; window destruction drops all senders for that window.
- `src/project-extensions.ts`: management, discovery results, approval transitions and serialized settings writes. Approval is not successful activation. Failed activation owns no actions or timers. Failed revocation reports failure and restores the approved instance. Disable retires only that instance. [CLI reload](cli-actions.md) awaits discovery and activation, not background refresh.
- `src/extension-activation.ts`: one independent scheduler, cancellation lifetime, operation revision, registration collection, target versions and row cache per activation. Queue by runtime ID; coalesce a full sweep or targeted follow-up, never apply late results to another activation, settings revision, removed row or changed metadata. Hooks observe only; no implicit selection or navigation. The activation signal owns module cleanup; the per-operation signal is also invalidated by settings changes. Async deadlines do not preempt synchronous JS.
- `src/extension-state.ts`: one local-state record per canonical project and harness-owned saved key, partitioned by extension ID. Weakly held temporary values follow confirmed late identity. Session deletion queues removal of the whole record even if all extensions are absent; Close is not deletion. Settings are a separate project/ID record. No workflow migrations or project preference exceptions.
- `src/main.ts` wires the host to sidebar membership, settings, owner-scoped notices and explicit harness settlement. Pi reports non-aborted agent settlement; Copilot, Codex and Antigravity use terminal completion callbacks; Claude uses non-interrupted turn results. Do not derive settlement from busy/compacting flags or notification delivery.

## UI contributions

`src/extension-indicators.ts` validates and paints structured, bounded contributions. Preserve cached status with a diagnostic on refresh error. Never affect focus, attention or recency. `src/extension-settings.ts` presents approval separately from activation and renders declared fields. Dynamic extension actions register under `extension-<id>:<action>`, with shared [keybinding](keybindings.md) overrides; the filtered project editor cannot globally reset overrides. Project actions need no session. Row menu indices bind to the original popup's captured callbacks. Pending and error notices use the owning session or project; cancel input on retirement.

[Verification and gaps](verification.md#project-extension-runtime).
