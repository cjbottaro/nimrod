import assert from 'node:assert/strict';
import test from 'node:test';
import { JSDOM } from 'jsdom';
import * as solid from 'solid-js';
import * as store from 'solid-js/store';
import * as web from 'solid-js/web';
import { compileExtension } from '../src/extension-compiler';

// Node's offline equivalent of importing the host's generated blob URL.
async function load(code: string) {
  const url = 'data:text/javascript;base64,' + Buffer.from(code).toString('base64');
  const bundle = await import(url);
  assert.deepEqual(Object.keys(bundle), ['instantiate']);
  return bundle.instantiate;
}

test('a snapshot links relative modules once per instantiation and collects reachable CSS in order', async () => {
  const files = Object.freeze({
    'src/extension.ts': `
      import '../base.css';
      import { get, identity } from './lib';
      import { increment } from './increment.js';
      import './local.css';
      export function activate({ project }: { project: string }) {
        increment();
        return [identity<string>(project), get()];
      }`,
    'src/lib/index.ts': `
      import '../../base.css';
      import './lib.css';
      export { get } from '../state';
      export const identity = <T>(value: T): T => value;`,
    'src/increment.js': `export { increment } from './state.ts';`,
    'src/state.ts': `
      let count: number = 0;
      export function increment() { count++; }
      export function get() { return count; }`,
    'base.css': '.base {}',
    'src/lib/lib.css': '.lib {}',
    'src/local.css': '.local {}',
    'other.css': '.unreachable {}',
    'unused.js': 'not JavaScript',
  });
  const { code, css } = compileExtension('src/extension.ts', files);
  assert.equal(css, '.base {}\n.lib {}\n.local {}');
  assert.doesNotMatch(code, /: number|<T>|\bimport\b|\.css|\beval\(|new Function/);
  const instantiate = await load(code);
  const first = instantiate({});
  const second = instantiate({});
  assert.deepEqual(first.activate({ project: 'A' }), ['A', 1]);
  assert.deepEqual(first.activate({ project: 'A' }), ['A', 2]);
  assert.deepEqual(second.activate({ project: 'B' }), ['B', 1]);
});

test('Solid TSX and JSX use the supplied runtime, local event handlers and host components', async t => {
  const { code, css } = compileExtension('extension.tsx', {
    'extension.tsx': `
      import { defineExtension } from '@nimrod/sdk';
      import { createSignal } from 'solid-js';
      import { createStore } from 'solid-js/store';
      import { Label } from './Label';
      export default defineExtension({
        activate() {
          const [count, setCount] = createSignal<number>(0);
          const [state] = createStore({ label: 'Selected' });
          return { count, ui: { Item: () =>
            <button onClick={() => setCount(n => n + 1)}>
              <Label text={state.label} count={count()} />
            </button>
          } };
        }
      });`,
    'Label.jsx': `
      import { Prefix } from '@nimrod/ui';
      export function Label(props) {
        return <span><Prefix text={props.text} />{props.count}</span>;
      }`,
  });
  assert.equal(css, '');
  assert.doesNotMatch(code, /<Label |<Prefix |<number>|delegateEvents|\bimport\b/);
  const instantiate = await load(code);
  assert.throws(() => instantiate({}), /(?:extension\.tsx|Label\.jsx).*missing host module/);
  const dom = new JSDOM('<body></body>');
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'document');
  Object.defineProperty(globalThis, 'document', { configurable: true, value: dom.window.document });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'document', previous);
    else Reflect.deleteProperty(globalThis, 'document');
    dom.window.close();
  });
  const entry = instantiate({
    '@nimrod/sdk': { defineExtension: (spec: unknown) => spec },
    '@nimrod/ui': { Prefix: (props: { text: string }) => props.text + ': ' },
    'solid-js': solid, 'solid-js/web': web, 'solid-js/store': store,
  });
  const instance = entry.default.activate();
  const dispose = web.render(instance.ui.Item, document.body);
  try {
    const button = document.querySelector('button')!;
    assert.equal(button.textContent, 'Selected: 0');
    button.click();
    assert.equal(instance.count(), 1);
    assert.equal(button.textContent, 'Selected: 1');
  } finally {
    dispose();
  }
});

test('compilation rejects unsupported module syntax and includes the failing path', () => {
  const cases: [string, RegExp][] = [
    [`import 'node:fs';`, /unsupported import.*node:fs/i],
    [`export * from 'solid-js/h';`, /unsupported import.*solid-js\/h/i],
    [`import 'https://example.invalid/code.js';`, /unsupported import/i],
    [`import '/outside.js';`, /unsupported import/i],
    [`import '../../outside';`, /escapes/i],
    [`import './missing';`, /cannot resolve.*missing/i],
    [`import css from './style.css';`, /side-effect/i],
    [`export const load = () => import('./other.js');`, /dynamic import/i],
    [`export const url = import.meta.url;`, /import\.meta/i],
    [`const other = require('./other.js');`, /require/i],
    [`import other = require('./other.js');`, /ES module/i],
    [`await Promise.resolve();`, /top-level await/i],
    [`export const broken: = 1;`, /unexpected token/i],
    [`import '../extension.js';`, /circular import/i],
  ];
  for (const [source, reason] of cases) {
    assert.throws(() => compileExtension('extension.js', {
      'extension.js': "import './nested/helper';",
      'nested/helper.ts': source,
      'nested/style.css': '',
      'nested/other.js': '',
    }), (error: Error) => {
      assert.match(error.message, /nested\/helper\.ts/);
      assert.match(error.message, reason);
      return true;
    }, source);
  }
  assert.throws(() => compileExtension('../extension.js', {}), /escapes/);
  assert.throws(() => compileExtension('missing.ts', {}), /missing\.ts/);
  assert.throws(() => compileExtension('extension.js', {
    'extension.js': "import './style.css';",
    'style.css': '@import "outside.css";',
  }), /style\.css.*@import/);
});
