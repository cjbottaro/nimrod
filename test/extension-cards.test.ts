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
