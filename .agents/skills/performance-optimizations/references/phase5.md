# Phase 5 hot paths and retention diagnostics

See [recorded evidence and limitations](../../features/references/verification.md#phase-5-targeted-performance). The [Solid comparison](solid-comparison.md) exercises the shared shell with Pi-shaped events. It cannot establish Claude scaling or WebKit module lifetime by itself.

## Optimization choices

- Claude used to copy every historical row reference on a write and send no dirty metadata. [Claude publication](../../features/references/claude-sdk.md#incremental-transcript-publication) now retains bounded immutable pages and publishes exact deltas. This trades a short path copy for lazy, point-in-time fallback without backward snapshot chains. Structural changes still require full history. The 500-row diagnostic found zero history reads in 32 continuous paints versus 64 on the baseline.
- [Slash command completion](../../features/references/session-commands.md) previously expanded aliases and serialized suggestions even for unfocused sessions. Session-scoped revisions avoid both on unchanged publications. Raw, non-versioned consumers retain their compatibility behavior.
- [Native theme validation](../../features/references/theme-catalog.md#generating-the-runtime-catalog) only needs membership. Cargo derives IDs from the same snapshot as the frontend; no second list, production JSON tree or lazy first-lookup parse.
- [Session sidebar](change-driven-sidebar.md) measurements distinguish row work, membership reconciliation, linked association refresh and geometry reads.

## Offline measurement

Use trusted checkouts with local dependencies and generated theme assets. From the candidate on an otherwise idle machine:

```sh
for root in ../solid-phase5-base .; do
  node --import tsx test/benchmarks/claude-streaming.mjs "$root"
done
NIMROD_RELOAD_PROBE=1 npm run test:browser -- extension-reloads.spec.ts --trace=off
```

The Claude fixture uses the real session adapter, a fake client and a mounted jsdom view. It reports median elapsed time for five 32-delta batches after warmup (one synchronous frame flush per delta), excluding setup and initial render. The read counter observes the consumer's messages getter, not bytes or allocations. The fixture checks the exact accumulated response and original node. Do not compare these numbers to native frame latency.

The WebKit probe uses the real compiler, CSP and reload lifecycle. A test-only Blob wrapper records weak references to exported factories. The extension separately tracks activation instances and unretained controls. Check disposal, stylesheet counts and URL revocation deterministically. Retention counts after GC requests are observations, not pass/fail thresholds or a byte estimate. The page retained imported modules past cache eviction, but no instance survived final removal. No additional runtime isolation or cache redesign without evidence of material memory cost; never cache activated code or mutable state.

## Regression risks and maintenance guardrails

- Extend `test/claude-publication.test.ts` when adding any SDK row shape, publication source, command or Composer policy dependency. Include skipped revisions, independently settling children and synchronous hidden catch-up. Read retained snapshots out of order.
- Test catalog owner replacement, repeated revision numbers, unavailable sessions, hidden updates, live validation and focused selection (`test/session-commands.test.ts`, `test/conversation-solid.test.ts`). Never cache permission to invoke.
- Keep exact native ID parity, rejection of near misses and independent import validation. Do not measure a generated source file as an installed binary size.
- Recheck reloads beyond the eight-entry cache capacity. Do not relax CSP, approval or fresh module instantiation to hide module retention.
