# Solid port — working log

## Phase 5 — targeted performance

User approved the next pass. Baseline `bbdadd8` includes the post-Phase-4 image lifetime and adopted-control fixes. Work in `.worktrees/solid-phase5` on `perf/solid-phase5`. Keep separate checkpoints for Claude incremental delivery, command metadata caching, change-driven sidebar projection, equivalent extension layout, compact native theme IDs and the extension reload investigation. Use the authorized offline gates and comparison protocol; no live services, user-session changes, app build, launch, cleanup or push.

### Phase 5 checkpoints

- `958b944a` native theme IDs; `d9239dc1` Claude incremental publication; `402c1a5f` slash suggestion revisions; `333fddd5` narrow row projections; `91bc58f4` equivalent tree invalidation; `c6747120` module retention probe.
- [Evidence and limitations](.agents/skills/features/references/verification.md#phase-5-targeted-performance). Claude streaming, status-only publications, unchanged collection refresh and command suggestion expansion have deterministic work guards. No change to shared service lifetimes, SDK approval or module-loading policy. The engine can retain imported code beyond cache eviction; distinguish that from a retained activation.

### Phase 5 handoff

Worktree gates, 212 regular WebKit cases including a focused retry, the reload probe and ten comparison trials passed. The shared WebKit wall-clock measurements were too variable for a latency verdict. Retain the deterministic work guards and repeat comparisons on an idle machine before broad performance claims. The edited-extension probe established module retention, not a byte budget or a reason to change SDK isolation. Keep this work local; user handles builds and native acceptance.

## Phase 4 — architectural simplification

User approved the next pass after Phase 3.1. Worktree `.worktrees/solid-phase4`, branch `refactor/solid-phase4` from `6317a3d`. Keep the baseline checkout, untracked review and installed extensions untouched. No build, launch, push or cleanup. Do not mix in Phase 5 harness, catalog, geometry or streaming optimizations.

Use the [authoring conventions](.agents/skills/features/references/solid-frontend.md): TSX for ordinary UI, one owner per fact, direct accessors instead of mirrored publications, synchronous functions for one-shot derivation, explicit native/retained boundaries. Checkpoint the planner, ordinary controls, notices/dialogs, Status area, Settings, session rows, palette and orchestration separately. Compare against the [Phase 3.1 baseline](.agents/skills/features/references/verification.md#phase-31-streaming-baseline).

### Phase 4 checkpoints

- `41b13f1` conventions; `b057dea` direct and bundled TSX fixtures; `3d10e50` one-shot Transcript paint plan. Integrated the newer benchmark requirements at `207a27c` (visible tool output and synchronous catch-up).
- `9b9453c` shared rows; `2ca6060` notices and dialogs; `ad7a026` Status area; `bf3db2a` Settings. Use the actual host control where the template, browser editing or composition owns its identity.
- `552f4b5` palette interaction and presentation. The retained decision test caught layout running before a nested option list mounted. Layout and active-descendant effects now belong to the page generation and follow its row bindings.
- `d3da90d` project/session coordinators and boundary gate; `99297bd` retained rendering and media separated from delivery, attachment view and primary button simplification. No shared harness protocol, controller API or external SDK change.

### Phase 4 handoff

All worktree gates and the [strengthened comparison](.agents/skills/features/references/verification.md#phase-4-architectural-simplification) passed. The split is about ownership, not net line reduction: relative to `207a27c`, the four large controllers went from 4,836 to 3,009 lines, but production sources grew by 430 lines overall, primarily from typed project coordinators. Review the extracted ports as well as the shorter entry points. No Phase 5 work, app build or launch. For native acceptance, try a pending decision while streaming, image draft removal, Settings composition, linked rows, an inspected tool and switching back to a hidden session.

## Phase 3.1 — comparison coverage

The [revised WebKit baseline](.agents/skills/features/references/verification.md#phase-31-streaming-baseline) separates replacement, plain append and ANSI append workloads, verifies every streamed session after timing and uses the portable palette shortcut in the sidebar regression. No application changes. Keep equivalent-refresh geometry scans and a compact native theme ID manifest on the Phase 5 backlog, separate from architectural simplification.

## Phase 3 — stabilization and local integration

User requested Phase 3 and then a local merge into main, superseding the historical merge hold below. No build, launch, cleanup or push. Implement on `stabilize/solid-phase3` in the existing SDK task worktree, from `530bfd0` with the `rewrite/solid` documentation follow-up `b227b8f` included. Preserve the untracked review in the primary checkout. Keep the larger architecture refactor and harness optimizations separate.

Plan: compare identical offline workloads to vanilla `504cd60` and Phase 1 `3eba62b`; fix batched Session sidebar and command palette layout; eliminate catalog-wide first-use theme parsing; guard extension refresh work. Validate before integration and rerun the mandatory check on main. No live harness traffic.

Checkpoints:
- Implemented post-commit list geometry for the Session sidebar and palette, plus guards for same-order visibility changes, explicit reveal priority, coalescing, stale pages and decision-driven draws. The focused WebKit case checks the first **intersecting** anchor, not a different fully visible sibling beyond the pin divider.
- Replaced per-window normalization of all 267 theme sources with offline generation (10.9 MB snapshot → 535 KB module). Browsing uses metadata only. Equivalent extension inventory refresh: 0 list mutations. Added independent linked item/open projections; initialize selection before mounting to avoid a second computation.
- Ran five rotated WebKit trials per revision with 30 sessions. Final first theme selection took 18 ms versus 90 ms (Phase 1) and 17 ms (vanilla). The jsdom benchmark found ~5 MiB more retained per 1,000 mounted cards on Solid. Removed per-field memo bookkeeping at explicit synchronous commit points, retaining memoization for input formatting; rerun reduced that gap to ~1.8 MiB. Guard unchanged accessible labels and raw arguments. See the [benchmark protocol](.agents/skills/performance-optimizations/references/solid-comparison.md).
- Both the Phase 1 and SDK builds have since been exercised by the user. The Multiverse v2 consumer was installed with user approval outside this repository. No new app build or live session activity during this stabilization pass.

Integration gate passed in the task checkout: `mise run check`, `mise run test`, all eight WebKit shards and the final rotated comparison (including simultaneous typing and background streams). [Evidence and limitations](.agents/skills/features/references/verification.md#phase-3-stabilization). The temporary rewrite-only hold is retired for local integration. Run the required post-merge check from main; do not build or publish.

Remaining work after integration, on separate branches:
- Architecture: simplify mirrored presentation state and component lifetimes, favor declarative TSX for ordinary controls, extract orchestration and reassess the synchronous transcript planner. Preserve retained DOM, IME, focus and exact streaming.
- Performance: use comparative fixtures to prioritize Claude incremental publication, slash catalog revision gating, narrower host row invalidation, and measuring repeated extension reloads. Do not infer native heap behavior from jsdom or treat a bounded factory cache as unloading imported ESM.

## Historical Phase 1 and Phase 2 notes

The holds, checkout locations and build instructions below record earlier handoffs, not current instructions.

**Integration branch:** `rewrite/solid` forked at `504cd60`, now checked out in the primary checkout for the user's Phase 1 build at `3eba62b`.
**Stabilization branch:** `fix/solid-webkit` in `.worktrees/solid`, branched from `dc9113f`. Fast-forwarded into Phase 1; leave the build checkout stable. Do not merge to main, push, clean up, build, publish or launch. User coordinates the build. Preserve unrelated work. Update this log at each substantive checkpoint, including evidence and blockers. On resumption read this, AGENTS.md and relevant project skills, inspect git status and prior local commits first.

## Sequence and acceptance

1. **Phase 1: Nimrod UI.** Convert the host frontend to Solid. Keep existing user and extension contracts working, including the current Multiverse extension. Record and validate the assembled worktree. No Phase 2 dependency needed to run this checkpoint.
2. **User handoff.** Give user exact branch/revision, build instructions, known limitations and manual smoke targets. User builds and starts using Phase 1. Wait for their go-ahead before starting Phase 2. Keep the Phase 1 checkpoint available to build and compare.
3. **Phase 2: extension platform.** Implement while user exercises Phase 1. Do not publish over their running build or silently change consumer installations. Separate milestones and evidence. No merging without later explicit instruction.

The user authorized `mise run check`, `mise run test` and `npm run test:browser` here. Worktree-local dependencies/targets only; use offline fixtures. No live agents, API calls against user projects, deleting user sessions or live compactions. A passing suite is not macOS/Linux acceptance. No test failures to be hidden by weakening existing assertions.

## Decisions

- Solid 1.x + TypeScript + Solid-compiled TSX for application UI. No React/Lit, Web Component wrapper layer, or second custom binding language. Keep data/protocol/control logic framework-independent and references narrow. Do not invent a universal harness. No Rust rewrite.
- Use owned roots and synchronous reactive bindings for mounted controls and existing public templates. One runtime. Separate effects for independent UI facts; no whole-window rerender on transport traffic. Preserve identity using stable session/item keys, not fresh snapshot object identity. Retain imperative leaves where they own browser/native behavior (IME, layout/scroll/focus measurement, virtualized content, external DOM renderers, template parsing). Do not proxy mutable harness state. Preserve ordering, pending interactions and errors.
- Keep local HTML/CSS workspace templates and trusted project extensions distinct. Framework-free JS/TS for non-UI capabilities. Future custom UI uses Solid and the same components as built-ins. Stream and status updates must work without extension rerenders.
- Extension policy stays out of core. A successful Phase 1 does not grant any new capability to an extension.

## Phase 1 ledger

- [ ] Separate macOS follow-up from the user's SDK build: [Dock “Running in Background” after Quit / Git fsmonitor](.agents/skills/features/references/macos-quit-fsmonitor.md). Diagnosis recorded; no runtime change.

- [x] Dedicated branch/worktree; recorded constraints and architecture.
- [x] Dependency lock, Vite JSX, test transform, client conditions, boundary enforcement.
- [x] Project window composition, welcome, Project bar bindings, session rows and presentation, stable sidebar navigation and teardown.
- [x] Conversation: retained streaming transcript and composer, activity, queue, status, mounted cards and operations.
- [x] Command palette, dialogs, pending decisions, Settings (project/global), application/session notices, reference windows.
- [x] Existing extension collection/settings/indicator presentation. No plugin API migration in this phase.
- [x] Integrate/review changes and disposal paths. Audit Pi, Copilot, Codex, Claude and Antigravity through shared presentation and bespoke capabilities.
- [x] Update skills, contributor docs, changelog if behavior changes, evidence and outstanding manual acceptance.
- [x] Run authorized compile/offline/browser gates. Resolve failures; distinguish environment issues from regressions. Record commands/results here.
- [ ] User build and native acceptance. Smoke: project startup/reload, existing extension, tabs/filters & linked sessions, rename, streaming & background catch-up, disclosure/selection/scroll, draft/IME, keyboard palette, decisions, Settings, pop-outs, Close and shutdown.

## Phase 2 — ready for user build

User confirmed the Phase 1 build is in use and explicitly authorized Phase 2. Work on `rewrite/solid-sdk` in `.worktrees/solid-sdk` from `3eba62b`; do not change the primary checkout, publish, merge, launch, or overwrite the active Multiverse install. Keep v1 consumers operational. The old "on hold" statements below are historical. The user-approved offline checks apply to this task branch.

### Phase 2 checkpoints

- [x] Isolate the Phase 1 build and pin the compiler dependencies.
- [x] v2 manifest, bounded source snapshot, approval and subprocess revalidation.
- [x] Lazy offline compiler and cache; shared host Solid, scoped CSS, typed SDK kit.
- [x] Live components and default dogfooding, identity, actions, error recovery and disposal.
- [x] Neutral example and separately staged Multiverse migration, docs/skills.
- [x] Offline gates, WebKit batches, 2,000-item stress fixture and handoff.

Decisions: `@nimrod/sdk` stays independent of UI at runtime. Solid 1.x views use `@nimrod/ui`. Preserve outer keyboard/focus, row identity, navigation, session creation and linked history as host behavior. Start with toolbar, item and linked-session composition. Don't execute project source to discover it: hash a bounded package snapshot, compile only approved bytes. Compile in the browser from app-bundled Babel + Solid transforms, not a project Node process; avoid runtime package downloads and a second reactive runtime. Card plugins retain their existing compiler and rendering contract.

Initial integration: v1 stays self-contained. v2 snapshots include unreferenced modules too, while compilation visits reachable imports only. A disposable browser Worker bundles the transforms; the window keeps at most eight compiled factories, compares the full snapshot on hits and instantiates afresh. SDK declarations and vendored Solid types are generated by Cargo staging. Application CSP unchanged.

First evidence: 31 targeted Node fixtures passed, including the 2,000-row test. WebKit ran both legacy and v2 sidebar specs successfully (separate runs). Named offline Pi sessions needed the launch name echoed by the fixture; custom rows needed shrinkable text rather than reserving the default detail padding inside every nested layout. The staged, ignored Multiverse package compiled and instantiated through the SDK with all three views; three offline workflow tests passed. Not installed, no service calls. Broader validation pending.

Integration checkpoint `30ffa66`. Added the tracked offline Task Board and tested its actual sources under WebKit CSP. Both it and the staged Multiverse sources typecheck against the generated kit. The first broad check passed. After avoiding redundant host title/ARIA writes, the local 2,000-item refresh diagnostic fell from 8,004 mutation records to 12 (3 list additions/removals); an isolated status update produced 3 records. These are fixture observations, not a native timing guarantee. A legacy browser test attempted a second + during the first handshake; wait for the first action's real busy state to clear. Both sidebar specs now pass together. The first full run reached 1,989 Node passes / 3 skips; rustfmt requested array wrapping in the new tests. Applied and rerunning.

### Phase 2 handoff

- `mise run check` and the complete `mise run test` passed in this worktree: docs/links, harness boundaries, TypeScript, 1,991 Node passes / 3 skips, rustfmt, strict Clippy, 262 Rust passes / 2 ignored. An earlier standalone Rust run overlapping another Cargo invocation failed four card compiler tests with empty subprocess errors; the isolated compiler rerun (8/8) and final sequential gate passed unchanged. Avoid concurrent Cargo staging in this checkout.
- 14/14 focused WebKit cases passed in one batch (extension-sidebar, solid-extension-sdk, session-creation, sidebar-pinning, sidebar-recency, typescript-card-plugins). This is not a rerun of the entire Phase 1 WebKit suite. SDK tests use the application's CSP with offline discovery and esbuild test assets.
- User build: run `mise run build` from `.worktrees/solid-sdk`. Verify packaged Vite worker loading, SDK resources, approval and reload on the target desktop. Open `examples/project-extensions/task-board` as a project, enable Task Board, cycle focus, and try a linked session. Edit an imported style in a disposable copy and confirm reload needs approval and shows the new layout without a rebuild.
- The separate `.scratch/multiverse-pr/` migration is intentionally ignored and only present in this worktree; keep it until handed off. Its optional tsconfig points at this checkout. Installed Multiverse and the user's Phase 1 build were not changed. No app build, launch, live calls, merge, push or cleanup. No installed-platform claims.

### Original objectives

- Specify versioned `@nimrod/sdk` vs `@nimrod/ui` contracts, extension surfaces, actions and reactive data ownership. Keep plain JS extensions trivial. TSX renderers are optional, not a second competing UI model. Expose no raw session controllers or direct IPC as public API.
- Nimrod-managed TS/TSX/CSS and relative modules, SDK type discovery, shared Solid runtime and compiler ABI, fingerprint the actual dependency set and revalidate cached output. No per-plugin build setup. Evaluate current compiler/packaging and desktop platform constraints before implementation.
- Keyed, disposable extension surfaces; action context, error containment, theme scoping, selection and lifecycle. Built-in components use the same public interfaces as extensions. Maintain permission/approval scope. Preserve the separate transcript card contract until intentionally addressed.
- Dogfood via a neutral example and Multiverse PR workflow: change row composition without editing core; status/name/age update without a fresh query. Verify a 2,000-item refresh/reorder with focus, scroll, disclosure and disposal instrumentation. Document migration, behavior, gaps and evidence.

## Progress

- Started from a clean main; installed dependencies locally. Parallel Phase 1 workstreams: conversation, status/composer, card host, palette/dialogs, settings, notices/pop-outs, decision presentation and extension views. Integrator owns shell, tooling, shared rows, docs, verification and all commits. No automatic merge.
- Checkpoints: tooling `2137575`; workspace, sidebar and collections `722e82a`; palette/decisions `0b415bd`; Settings, notices and reference windows `966cd34`; transcript and composer `719b127`. Integration fixes through `5af393d` cover scoped guards, stable slash options, mixed-plugin output, parallel shell repair and inspection lifetimes.
- First compile passed after resolving integration typing. First offline run: 1,902 passed, 54 failed, 3 skipped; Rust test chain did not yet run. Targeted baseline comparison at `504cd60` reproduced Codex quota fixture failure, two Markdown block-separator mismatches, cross-realm preview timing and stale theme dependency assertion. ACP initial focus and parallel-card shell repair were regressions, not baseline issues. First WebKit smoke exposed missing fixture handlers for diagnostics, Claude availability and harness teardown. Updated fixtures and implementations; revalidation in progress.
- Shared row field bindings in `a192005` are used by native session rows, collection children and palette choices. A follow-up review found modal eligibility, repeated sidebar scans, detached MCP inspection lifetime, slash full redraw and Codex results remounts. Addressed in integration commits. Harness audit: shared shell, transcript, status, composer, selection, settings, notice and modal surfaces serve Pi, Copilot, Claude, Codex and Antigravity; preserved adapter-specific creation/retention, permission and notification semantics. No new unsupported capabilities.
- Offline run 3: 1,967 passed, one MCP disabled-state failure, three skipped. Kept native disabled on inactive targets; pending keyboard focus uses aria-disabled plus dispatch guards. No public SDK release or behavior migration yet.
- Offline run 4: 1,968 Node passes, then pinned rustfmt flagged four unchanged Rust files. Isolated formatting in `a5a1c5c`. Run 5 cleared formatting/Clippy but timed out reading a 1 MiB line byte-by-byte in the ACP shell fixture. The fixture now echoes bytes with cat after saturating stdout; production deadlines and both exact packet assertions remain intact.
- Run 6: `mise run check` and `mise run test` both passed, 3 documentation checks, JS/TS 1,968 passed + 3 skipped, Rust 256 passed + 2 ignored. Repaired picker and pop-out keyboard focus in WebKit. The first full WebKit pass timed out at 182/208 (98 passed, 84 failed). Found stale mocks, old delivery and Settings assertions, measurement during animations, missing bridge channel and a shadowed run function in the offline queue. Changed browser fixture to share only in-memory compiled bytes, never application state, and serve them from the local fixture origin. The second WebKit run (`9f17f11`, `npm run test:browser -- --trace=off`) finished in 49.9 minutes with 178 passes and 31 failures out of 209; log `/tmp/nimrod-solid-webkit2.log`. No browser worker remains assigned. Do not use a single long blocking worker for triage. Use bounded spec groups with separate output directories. Preserve assertions and check real regressions before changing fixtures.
- WebKit stabilization: fixed rapid palette re-entry/late native close, permission action handoff, cancellation focus, first-paint tool inspection and preview indentation. Fixtures now wait for actual Activity, disclosure and history states, locate the correct harness/viewport and respect keyboard and hover behavior. Existing user sessions were not used.
- The final runs of eight serial WebKit shards passed 33 + 20 + 28 + 24 + 27 + 26 + 29 + 22 = 209. Shards 1 and 8 were rerun after timing failures; 1 additionally covers the final first-paint change. Test traces were off. Logs: `/tmp/nimrod-wk-{1..8}-8.log`. The 28,040,256-byte eager demo script now loads about 8.5 MB across ESM chunks at startup. The theme catalog is parsed lazily per palette. Timing results are fixture observations; not a production benchmark.
- Final `mise run test` on the stabilization worktree passed: docs, typecheck and boundaries, 1,969 Node passes / 3 skipped, formatting, strict Clippy, 256 Rust passes / 2 ignored. All 209 WebKit specs covered by passing shards. User rebuild/manual approval still pending. Phase 2 remains on hold. Keep `main` and the user's checkout unchanged until instructed.
