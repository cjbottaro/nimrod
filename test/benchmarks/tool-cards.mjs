// Run from this checkout: node --expose-gc --import tsx test/benchmarks/tool-cards.mjs [checkout]
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { setImmediate, setTimeout } from 'node:timers/promises';
import { JSDOM } from 'jsdom';

if (typeof globalThis.gc !== 'function') throw new Error('Run with node --expose-gc');
// Import before the production modules; vanilla has no Solid client hook.
const root = resolve(process.argv[2] ?? '.');
const file = name => pathToFileURL(resolve(root, name)).href;
const solid = existsSync(resolve(root, 'test/solid-client.mjs'));
if (solid) await import(file('test/solid-client.mjs'));
const { createToolDetails, disposeToolCard, renderToolCard } = await import(file('src/pi/tool-card.ts'));
const { bundledToolRenderer } = await import(file('src/pi/card-plugins/registry.ts'));

const warmups = 4;
const sampleCount = 9;
const fixture = Array.from({ length: 1_000 }, (_, i) => ({
  id: `tool-${i}`,
  name: 'bash',
  toolStatus: 'result',
  arguments: { command: `printf 'fixture ${i}\\n'` },
  resultOutput: `fixture ${i}\n`,
}));

const dom = new JSDOM('<!doctype html><main id="messages"></main>');
const document = dom.window.document;
const transcript = document.getElementById('messages');
const errors = [];
const report = error => errors.push(error);

function mountCards() {
  const expanded = new Map();
  for (const block of fixture) {
    const card = createToolDetails(document, expanded, block.id);
    renderToolCard(document, block, card, bundledToolRenderer(block), report);
    transcript.append(card);
  }
}

function disposeCards() {
  for (let card = transcript.firstElementChild; card; card = card.nextElementSibling) disposeToolCard(card);
  // Leave the document and empty transcript alive to expose residual retention.
  transcript.replaceChildren();
}

async function retainedHeap() {
  // Drop transient work/references, including any queued DOM deliveries.
  await setTimeout(0);
  globalThis.gc();
  await setImmediate();
  globalThis.gc();
  return process.memoryUsage().heapUsed;
}

async function sample(verifyFixture = false) {
  const before = await retainedHeap();
  const mountStart = performance.now();
  mountCards();
  const mountMs = performance.now() - mountStart;
  if (verifyFixture) {
    assert.equal(transcript.firstElementChild.querySelector('.card-plugin-body .tool-output')?.textContent, fixture[0].resultOutput);
    assert.equal(transcript.lastElementChild.dataset.detailKey, fixture.at(-1).id);
  }
  const mounted = await retainedHeap();
  const disposeStart = performance.now();
  disposeCards();
  const disposeMs = performance.now() - disposeStart;
  const after = await retainedHeap();
  if (errors.length) throw new AggregateError(errors, 'Tool card renderer reported errors');
  return { before, after, mountMs, disposeMs, mountedKiB: (mounted - before) / 1024, afterDisposeKiB: (after - before) / 1024 };
}

try {
  for (let i = 0; i < warmups; i++) await sample(i === 0);
  const samples = [];
  for (let i = 0; i < sampleCount; i++) samples.push(await sample());

  const columns = ['mountMs', 'disposeMs', 'mountedKiB', 'afterDisposeKiB'];
  const row = value => Object.fromEntries(columns.map(key => [key, Number(value(key).toFixed(2))]));
  console.log(`${solid ? 'Solid client' : 'Vanilla'} · ${process.version} · ${fixture.length} collapsed Pi bash cards · ${warmups} warmups`);
  console.table(Object.fromEntries([
    ...samples.map((sample, i) => [`Sample ${i + 1}`, row(key => sample[key])]),
    ['Median', row(key => samples.map(sample => sample[key]).sort((a, b) => a - b)[Math.floor(sampleCount / 2)])],
  ]));
  console.log(`Heap drift, first empty baseline to final disposal: ${((samples.at(-1).after - samples[0].before) / 1024).toFixed(2)} KiB`);
} finally {
  disposeCards();
  dom.window.close();
}
