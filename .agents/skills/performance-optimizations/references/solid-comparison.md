# Comparing frontend revisions offline

Use trusted checkouts with checkout-local dependencies (`npm ci`). Keep the runner, toolchain, machine, WebKit version and fixture inputs fixed. Run from the candidate checkout; paths below are examples, not Git branch names. Generate each checkout's theme module first if that revision supports `npm run themes:generate`. Only the candidate's npm hook runs automatically. Do not run a build or other load in parallel.

```sh
NIMROD_COMPARE=../solid-baseline:../solid:. NIMROD_ROUNDS=5 NIMROD_SESSIONS=30 \
  npm run test:browser -- solid-comparison.spec.ts --trace=off
for root in ../solid-baseline ../solid .; do
  node --expose-gc --import tsx test/benchmarks/tool-cards.mjs "$root"
done
```

- `test/browser/solid-comparison.spec.ts` rotates the checkout order and creates a fresh page per trial. The same offline demo transport, esbuild options and synthetic Pi events drive each checkout's HTML, CSS and frontend code. Use revisions that support the same fixture contracts. A v1 extension keeps the collection workload comparable before and after the SDK. The spec registers no tests without `NIMROD_COMPARE`.
- Each `NIMROD_RESULT` reports milliseconds except counts. Compare medians across rounds, including medians of within-run p95 values. Ready includes navigation, local fixture setup after navigation and starting the first offline session, not esbuild or launching WebKit. Theme measures first Enter through synchronous layout. History injects 20 then 380 messages, not disk reads. Each of four workloads gets 36 updates with typing: assistant text (`text`), the original ~63 KB replacement counter (`tool`), cumulative plain output (`toolAppend`) and cumulative ANSI output (`toolAnsiAppend`). Append trials start from an already rendered ~63 KB prefix. They check the complete visible text and prefix node identity, including retained and newly styled ANSI spans. `input` aggregates all four workloads; before Phase 3.1 it covered only text and replacements. Frame intervals include the next animation callback and a layout read; input measures synthetic dispatch, not physical input-to-display latency. Millisecond rounding matters.
- After opening the other temporary sessions, send 200 updates to the hidden first session, switch 12 times (including catch-up), then type through 36 concurrent bursts (one update per other session, including the active one). Measure input dispatch through the next frame and layout read, and require zero hidden Transcript mutations. Only after timing and observation end, activate each background session and verify its complete, session-specific delta sequence. Restore the original foreground session before the collection test. Finally swap neighbors among 2,000 fresh collection items. The browser observer includes loading changes in the scroller. The separate Node scale fixture watches the list itself with a different sparse reorder; do not compare the two record counts directly.
- `test/benchmarks/tool-cards.mjs` samples 1,000 collapsed, connected tool cards in jsdom with explicit GC before, during and after each run. Four warmups precede nine samples. Compare retained heap deltas and mount/dispose time, not an absolute heap size. This includes jsdom allocations, not WebKit heap or native RSS. See [recorded evidence](../../features/references/verification.md#solid-frontend).

## Regression risks and maintenance guardrails

Timing is diagnostic, not an assertion on shared CI. Investigate repeatable changes against an unchanged baseline before extrapolating. Keep deterministic assertions for actual content, selection, hidden mutations, correct catch-up and unchanged fields. Extend the workloads when transport or layout contracts change; a fast result with a missing stream or inactive input is not a win. Preserve the [transcript guardrails](incremental-transcript.md#regression-risks-and-maintenance-guardrails). No live harness calls, native sessions or project content.
