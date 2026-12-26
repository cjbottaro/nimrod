import '../src/bundled-card-renderers';
import assert from 'node:assert/strict';
import test from 'node:test';
import { JSDOM } from 'jsdom';
import { batch, createSignal, onCleanup, onMount } from 'solid-js';
import { insert } from 'solid-js/web';
import * as cards from '../src/extension-cards';
import type { SolidCardProps } from '../src/extension-cards';
import { disposeToolCard, renderToolCard, updateToolCard } from '../src/pi/tool-card';

const { defineSolidToolCard } = cards satisfies typeof import('../src/extension-cards-api');

const live = { name: 'functions.BASH', arguments: '{"command":"printf hello"', toolStatus: 'running', executionOutput: '\x1b[32mfirst\x1b[0m' } as const;

function rawOutput(card: HTMLElement, key: string) {
  return card.querySelector(`.tool-raw-output [data-output-kind="${key}"] pre`)?.textContent;
}

test('public card helpers do not leak host-only presentation bookkeeping', () => {
  assert.equal(Object.hasOwn(cards, 'isPresentationPlugin'), false);
});

test('lazy Solid body is reclaimed independently of the live summary and nested raw details', () => {
  const dom = new JSDOM('<body></body>'), { document, Event } = dom.window;
  const card = document.createElement('details'); document.body.append(card);
  let mounted = 0, disposed = 0;
  const plugin = defineSolidToolCard({
    id: 'fixture.lazy', tools: ['bash'], lazyBody: true,
    Summary: () => document.createElement('span'),
    Body(props) {
      mounted++;
      onCleanup(() => disposed++);
      const node = document.createElement('div');
      insert(node, () => props.data.resultOutput ?? 'pending');
      return node;
    },
  });
  const toggle = (target: HTMLDetailsElement, open: boolean) => {
    target.open = open; target.dispatchEvent(new Event('toggle'));
  };
  try {
    renderToolCard(document, live, card, plugin, undefined, { lazy: true });
    const summary = card.querySelector('.card-plugin-summary span');
    assert.ok(summary);
    assert.equal(mounted, 0);
    updateToolCard(document, card, { ...live, toolStatus: 'result', resultOutput: 'latest' });
    assert.equal(mounted, 0);
    for (let i = 1; i <= 3; i++) {
      toggle(card, true);
      assert.equal(mounted, i);
      assert.equal(card.querySelector('.card-plugin-body')?.textContent, 'latest');
      const input = card.querySelector<HTMLDetailsElement>('.tool-raw-inputs')!;
      const raw = card.querySelector<HTMLDetailsElement>('.tool-raw-output')!;
      assert.equal(input.querySelector('pre'), null);
      assert.equal(raw.querySelector('pre'), null);
      toggle(input, true); toggle(raw, true);
      assert.equal(input.querySelector('pre')?.textContent, live.arguments);
      assert.equal(rawOutput(card, 'result'), 'latest');
      toggle(input, false); toggle(raw, false);
      assert.equal(input.querySelector('pre'), null);
      assert.equal(raw.querySelector('pre'), null);
      toggle(card, false);
      assert.equal(card.querySelector('.card-plugin-body')?.childElementCount, 0);
      assert.equal(card.querySelector('.card-plugin-summary span'), summary);
      assert.equal(disposed, i);
    }
  } finally { disposeToolCard(card); dom.window.close(); }
});

test('Solid card revisions commit both retained slots before host raw recovery and viewport restoration', () => {
  const dom = new JSDOM('<body></body>'); const document = dom.window.document;
  try {
    const propsSeen: SolidCardProps[] = [];
    let cleanups = 0;
    const plugin = defineSolidToolCard({ id: 'fixture.solid', tools: ['bash'],
      Summary(props) {
        propsSeen.push(props);
        onCleanup(() => cleanups++);
        const node = props.context.document.createElement('span');
        insert(node, () => `${props.data.name} ${props.state.streaming ? 'busy' : 'settled'}`);
        return node;
      },
      Body(props) {
        propsSeen.push(props);
        const node = props.context.document.createElement('pre');
        node.tabIndex = 0;
        insert(node, () => `Formatted: ${props.data.resultOutput ?? props.data.executionOutput}`);
        onMount(() => { onCleanup(props.context.registerOutput('formatted', node)); });
        onCleanup(() => cleanups++);
        return node;
      },
    });
    assert.equal(plugin.supports({ name: 'terminal' }), false);
    const card = document.createElement('details'); document.body.append(card); card.open = true;
    renderToolCard(document, live, card, plugin);
    assert.equal(propsSeen.length, 2);
    assert.equal(propsSeen[0], propsSeen[1]);
    assert.ok(Object.isFrozen(propsSeen[0].data));
    const summary = card.querySelector('.card-plugin-summary > span');
    const output = card.querySelector<HTMLElement>('.card-plugin-body pre')!;
    assert.equal(summary?.textContent, 'functions.BASH busy');
    assert.equal(output.textContent, `Formatted: ${live.executionOutput}`);
    assert.ok(output.classList.contains('tool-output-streaming'));
    assert.equal(rawOutput(card, 'result'), live.executionOutput);
    assert.equal(card.querySelector('.tool-raw-inputs pre')?.textContent, live.arguments);
    const raw = card.querySelector<HTMLDetailsElement>('.tool-raw-output')!; raw.open = true;
    Object.defineProperties(output, { clientHeight: { value: 40 }, scrollHeight: { value: 200 } });
    output.focus(); output.scrollTop = 31;
    const result = 'final <b>literal</b>\r\n';
    updateToolCard(document, card, { ...live, resultOutput: result, toolStatus: 'result' });
    assert.equal(card.querySelector('.card-plugin-summary > span'), summary);
    assert.equal(summary?.textContent, 'functions.BASH settled');
    assert.equal(card.querySelector('.card-plugin-body pre'), output);
    assert.equal(output.textContent, `Formatted: ${result}`);
    assert.ok(output.classList.contains('tool-output-final'));
    assert.equal(document.activeElement, output);
    assert.equal(output.scrollTop, 31);
    assert.equal(raw.open, true);
    assert.equal(rawOutput(card, 'execution'), live.executionOutput);
    assert.equal(rawOutput(card, 'result'), result);
    assert.equal(propsSeen.length, 2);
    disposeToolCard(card); disposeToolCard(card);
    assert.equal(cleanups, 2);
    assert.equal(card.querySelector('.card-plugin-body pre'), null);
  } finally { dom.window.close(); }
});

for (const fault of ['snapshot', 'body', 'nested'] as const) test(`lazy ${fault} failure latches usable fallback on reveal`, () => {
  const dom = new JSDOM('<body></body>'), doc = dom.window.document;
  const errors: unknown[] = [];
  const data = { ...live, native: fault === 'snapshot' ? { invalid: () => {} } : undefined };
  const plugin = fault === 'nested'
    ? cards.defineToolPlugin('fixture.output', ['bash'], () => ({ title: 'Nested', outputDisclosure: 'Output',
        sections: [{ key: 'nested', text: 'text', label: 'Nested', format: 'markdown' }] }))
    : defineSolidToolCard({ id: 'fixture.fails', tools: ['bash'], lazyBody: true, Body() { throw new Error('broken reveal'); } });
  const card = renderToolCard(doc, data, doc.createElement('details'), plugin, error => errors.push(error), {
    lazy: true, markdown() { throw new Error('broken nested output'); },
  });
  const open = (node: HTMLDetailsElement) => { node.open = true; node.dispatchEvent(new dom.window.Event('toggle')); };
  try {
    doc.body.append(card);
    assert.equal(card.querySelector('.tool-output'), null);
    open(card);
    if (fault === 'nested') open(card.querySelector<HTMLDetailsElement>('.card-output-disclosure')!);
    assert.equal(errors.length, 1);
    assert.equal(card.querySelector('.card-plugin-body pre')?.textContent, live.executionOutput);
    updateToolCard(doc, card, { ...data, resultOutput: 'recovered' });
    assert.equal(card.querySelector('.card-plugin-body [data-output-kind=result] pre')?.textContent, 'recovered');
    assert.equal(errors.length, 1);
  } finally { disposeToolCard(card); dom.window.close(); }
});

test('failed first mount releases both partial slot owners and falls back to exact raw rendering', () => {
  const dom = new JSDOM('<body></body>'); const document = dom.window.document;
  try {
    const released: string[] = [];
    const errors: unknown[] = [];
    const plugin = defineSolidToolCard({ id: 'fixture.partial', tools: ['bash'],
      Summary(props) {
        onCleanup(() => released.push('summary'));
        return props.context.document.createElement('i');
      },
      Body() {
        onCleanup(() => released.push('body'));
        throw new Error('partial slot mount');
      },
    });
    const card = renderToolCard(document, live, document.createElement('details'), plugin, error => errors.push(error));
    assert.deepEqual(released.sort(), ['body', 'summary']);
    assert.match(String(errors[0]), /partial slot mount/);
    assert.equal(card.querySelector('.card-plugin-summary i'), null);
    assert.equal(card.querySelector('.card-plugin-body pre')?.textContent, live.executionOutput);
    disposeToolCard(card);
    assert.equal(released.length, 2);
  } finally { dom.window.close(); }
});

for (const trigger of ['snapshot', 'view state', 'open batch'] as const) test(`Solid card failure from ${trigger} latches host raw fallback`, () => {
  const dom = new JSDOM('<body></body>'); const document = dom.window.document;
  try {
    let cleanup = 0;
    let failView = () => {};
    const errors: unknown[] = [];
    const plugin = defineSolidToolCard({ id: 'fixture.fails', tools: ['bash'],
      Body(props) {
        const [failed, setFailed] = createSignal(false);
        failView = () => { setFailed(true); };
        onCleanup(() => cleanup++);
        const node = props.context.document.createElement('strong');
        insert(node, () => {
          if (failed() || trigger === 'snapshot' && props.data.isError) throw new Error('broken rendering');
          return props.data.executionOutput;
        });
        return node;
      },
    });
    const card = document.createElement('details'); document.body.append(card);
    renderToolCard(document, live, card, plugin, error => errors.push(error));
    assert.ok(card.querySelector('.card-plugin-body strong'));
    const next = { ...live, toolStatus: 'result' as const, resultOutput: '<result>', isError: true };
    const update = () => updateToolCard(document, card, next);
    if (trigger === 'open batch') batch(() => {
      update();
      assert.equal(card.querySelector('.card-plugin-body [data-output-kind="result"] pre')?.textContent, next.resultOutput);
    });
    else if (trigger === 'snapshot') update();
    else failView();
    assert.equal(cleanup, 1);
    assert.equal(errors.length, 1);
    assert.match(String(errors[0]), trigger === 'open batch' ? /open Solid batch/ : /broken rendering/);
    assert.equal(card.querySelector('.card-plugin-body strong'), null);
    assert.equal(card.querySelector('.card-plugin-body [data-output-kind="result"] pre')?.textContent,
      trigger === 'view state' ? live.executionOutput : next.resultOutput);
    updateToolCard(document, card, { ...next, resultOutput: 'later exact result' });
    assert.equal(card.querySelector('.card-plugin-body [data-output-kind="result"] pre')?.textContent, 'later exact result');
    disposeToolCard(card);
    assert.equal(cleanup, 1);
  } finally { dom.window.close(); }
});
