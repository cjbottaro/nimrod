import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { JSDOM } from 'jsdom';
import { createSignal, onCleanup } from 'solid-js';
import { activation, type Discovery, type ExtensionBackend, type ExtensionHost } from '../src/extension-activation';
import type { ActivationContext, ExtensionInstance } from '../src/extension-api';
import { createExtensionLoader } from '../src/extension-runtime';
import { compileExtension } from '../src/extension-compiler';
import { installProjectExtensions } from '../src/project-extensions';
import { CardPluginCatalog } from '../src/pi/card-plugins/catalog';

test('approved snapshots reach window presentation through the external compiler and activation', async t => {
  const { window } = new JSDOM();
  const catalog = new CardPluginCatalog();
  const installed: Discovery[] = [
    { slot: 'custom', scope: 'project', fingerprint: 'custom-v2', trusted: true,
      manifest: { id: 'custom', name: 'Custom', version: 2, entry: 'index.tsx',
        contributes: { cards: true, layout: true, styles: ['workspace.css'] } },
      files: { 'workspace.css': '.custom-layout { color: red }', 'index.tsx': `
        import { defineExtension } from '@nimrod/sdk';
        import { defineToolPlugin } from '@nimrod/cards';
        import { Slot, SidebarLayout } from '@nimrod/layout';
        export default defineExtension({ activate() { return {
          cards: [defineToolPlugin('custom.bash', ['bash'], () => ({ title: 'Custom shell', sections: [] }))],
          layout: () => <div class="custom-layout"><Slot name="project-bar" />
            <SidebarLayout side="right"><Slot name="content" /><Slot name="sidebar-resizer" />
              <Slot name="session-sidebar" /></SidebarLayout></div>,
        }; } });` } },
    { slot: 'global:data', scope: 'global', fingerprint: 'data-v2', trusted: true,
      manifest: { id: 'data', name: 'Data', version: 2, contributes: { styles: ['only.css'] } },
      files: { 'only.css': '.only-data { color: blue }' } },
    { slot: 'invalid', fingerprint: 'invalid-v2', trusted: true,
      manifest: { id: 'invalid', name: 'Invalid', version: 2, contributes: { styles: ['bad.css'] } },
      files: { 'bad.css': '@import "unsupported.css";' } },
  ];
  let compileCount = 0, code = '';
  t.mock.method(URL, 'createObjectURL', () => 'data:text/javascript;base64,' + Buffer.from(code).toString('base64'));
  t.mock.method(URL, 'revokeObjectURL', () => {});
  const loadPackage = createExtensionLoader(async (path, snapshot) => {
    compileCount++;
    const compiled = compileExtension(path, snapshot);
    code = compiled.code;
    return compiled;
  });
  const host: ExtensionHost = {
    project: () => '/fixture', sessions: () => [], session: () => undefined,
    readSettings: () => ({}), saveSettings: async () => {}, metadata() {},
    input: async () => undefined, cancel() {}, confirm: async () => true, paint() {}, changed() {}, feedback() {},
    presentationChanged: entries => catalog.setExtensions(entries.flatMap(item => item.cards ?? [])),
    revokeCards: groups => catalog.setExtensions(groups),
  };
  const backend: ExtensionBackend = {
    discover: async () => ({ entries: structuredClone(installed), errors: [] }),
    trust: async (found, trusted) => { installed.find(item => item.slot === found.slot)!.trusted = trusted; },
    load: async () => assert.fail('Unexpected v1 loader'), loadPackage,
    start: async () => {}, stop: async () => {}, exec: async () => ({ stdout: '', code: 0 }),
  };
  const manager = installProjectExtensions(window as unknown as Window, host, backend);
  t.after(() => { manager.dispose(); catalog.dispose(); window.close(); });
  const result = await manager.load();
  assert.equal(result.active, 2);
  assert.match(result.error!, /Invalid.*Extension CSS/);
  assert.equal(compileCount, 1, 'data-only packages do not use the compiler');
  const [custom, data] = manager.presentation();
  assert.match(custom.layout!, /data-nimrod-sidebar-side="right"/);
  assert.match(custom.css!, /data-extension-scope="workspace".*\.custom-layout/);
  assert.match(data.css!, /\.only-data/);
  assert.equal(catalog.select({ name: 'bash' } as Parameters<typeof catalog.select>[0]).id, 'custom.bash');
  await manager.toggle(manager.available(false)[0]);
  assert.notEqual(catalog.select({ name: 'bash' } as Parameters<typeof catalog.select>[0]).id, 'custom.bash');
  assert.equal(manager.presentation().length, 1);
});

test('bundled presentations load as a normal package with only their reserved card IDs replaced', async t => {
  const { window } = new JSDOM();
  const root = new URL('../src/', import.meta.url);
  const local = [
    'pi/card-plugins/bash.ts', 'pi/card-plugins/reasoning.ts', 'claude/card-plugins.ts',
    'codex/card-plugins.ts', 'codex/web-search-card.ts', 'copilot/card-plugins.ts',
    'copilot/patch-card.ts', 'copilot/tool-result.ts', 'acp/card-plugins.ts', 'antigravity/card-plugins.ts',
    'ui-templates/defaults.tsx', 'ui-templates/layout.css', 'ui-templates/project-bar.css',
  ];
  const files = Object.fromEntries(local.map(path => [
    path, readFileSync(new URL(path, root), 'utf8').replaceAll("'nimrod.", "'fixture.").replaceAll('`nimrod.', '`fixture.'),
  ]));
  files['palette.theme.json'] = readFileSync(new URL('themes/dracula.json', root), 'utf8');
  files['activate.ts'] = `
    import bash from './pi/card-plugins/bash';
    import { reasoningDomRenderer } from './pi/card-plugins/reasoning';
    import { bash as claudeBash, fileEdit } from './claude/card-plugins';
    import { codexToolPlugin, codexWebSearchPlugin } from './codex/card-plugins';
    import { copilotToolPlugin, copilotShellPlugin, copilotReadPlugin, copilotSearchPlugin, copilotFetchPlugin } from './copilot/card-plugins';
    import { acpToolPlugin } from './acp/card-plugins';
    import { antigravityToolPlugin } from './antigravity/card-plugins';
    import { activate as layout } from './ui-templates/defaults';
    export const activate = () => ({ ...layout(), cards: [bash, reasoningDomRenderer, claudeBash, fileEdit,
      codexToolPlugin, codexWebSearchPlugin, copilotToolPlugin, copilotShellPlugin, copilotReadPlugin,
      copilotSearchPlugin, copilotFetchPlugin, acpToolPlugin, antigravityToolPlugin] });
  `;
  let code = '';
  t.mock.method(URL, 'createObjectURL', () => 'data:text/javascript;base64,' + Buffer.from(code).toString('base64'));
  t.mock.method(URL, 'revokeObjectURL', () => {});
  const loadPackage = createExtensionLoader(async (path, sources) => {
    const compiled = compileExtension(path, sources);
    code = compiled.code;
    return compiled;
  });
  const found: Discovery = {
    slot: 'fixture', fingerprint: 'bundle-copy', trusted: true, files,
    manifest: { version: 2, id: 'fixture', name: 'Bundle copy', entry: 'activate.ts',
      contributes: { cards: true, layout: true, projectBar: true,
        styles: ['ui-templates/layout.css', 'ui-templates/project-bar.css'], themes: ['palette.theme.json'] } },
  };
  const host: ExtensionHost = {
    project: () => '/fixture', sessions: () => [], session: () => undefined,
    readSettings: () => ({}), saveSettings: async () => {}, metadata() {},
    input: async () => undefined, cancel() {}, confirm: async () => true, paint() {}, changed() {}, feedback() {},
  };
  const backend: ExtensionBackend = {
    discover: async () => ({ entries: [found], errors: [] }), trust: async () => {},
    load: async () => assert.fail('Unexpected v1 loader'), loadPackage,
    start: async () => {}, stop: async () => {}, exec: async () => ({ stdout: '', code: 0 }),
  };
  const active = activation(window as unknown as Window, host, backend, found);
  const catalog = new CardPluginCatalog();
  t.after(() => { catalog.dispose(); active.dispose(); window.close(); });
  await active.start();
  const bundle = active.presentation!;
  assert.match(bundle.layout!, /default-workspace/);
  assert.match(bundle.projectBar!, /data-nimrod-action="settings"/);
  assert.match(bundle.css!, /data-extension-scope="workspace"/);
  assert.equal(bundle.themes?.[0].name, 'Dracula');
  catalog.setExtensions([bundle.cards!]);
  for (const [source, name, id] of [
    ['pi', 'bash', 'fixture.bash'], ['claude-code', 'bash', 'claude.bash'],
    ['copilot-sdk', 'unrecognized', 'fixture.copilot.tool'], ['codex', 'webSearch', 'fixture.codex.web-search'],
    ['antigravity', 'read_file', 'fixture.antigravity.tool'], ['acp', 'custom', 'fixture.acp.tool'],
  ]) assert.equal(catalog.select({ source: { backend: source }, name }).id, id);
  assert.equal(catalog.selectReasoning('Reasoning', { backend: 'codex' }).id, 'fixture.reasoning');
});

const entry = 'extension.ts';
const files = { [entry]: 'export function activate() {}' };
const tick = () => new Promise<void>(resolve => setImmediate(resolve));
const signal = () => new AbortController().signal;
function gate<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

const css = '.chip { color: red }';
const output = { code: '', css };
const factory = { css, instantiate: () => ({ activate: () => ({}) }) };

test('the runtime caches valid factories, not their modules, and revokes import URLs', async t => {
  let code = `export function instantiate(modules) {
    let count = 0;
    return { default: { activate() {
      return { count: ++count, createSignal: modules['solid-js'].createSignal };
    } } };
  }`;
  const compile = t.mock.fn(async () => ({ code, css }));
  // Node cannot import blob URLs. Retain the real import/validation path and
  // translate the fixture's generated JavaScript to an equivalent data URL.
  const create = t.mock.method(URL, 'createObjectURL', (_blob: Blob) =>
    'data:text/javascript;base64,' + Buffer.from(code).toString('base64'));
  const revoke = t.mock.method(URL, 'revokeObjectURL', (_url: string) => {});
  const load = createExtensionLoader(compile);
  const first = await load('approved', entry, files, signal());
  const context = { project: '/fixture', signal: signal() };
  assert.deepEqual(await first.module.activate(context), { count: 1, createSignal });
  assert.deepEqual(await first.module.activate(context), { count: 2, createSignal });
  const second = await load('approved', entry, { ...files }, signal());
  assert.notEqual(first.module, second.module);
  assert.deepEqual(await second.module.activate(context), { count: 1, createSignal });
  assert.equal(second.css, css);
  assert.equal(compile.mock.callCount(), 1);
  assert.equal(create.mock.callCount(), 1);
  const blob = create.mock.calls[0].arguments[0];
  assert.ok(blob instanceof Blob);
  assert.equal(blob.type, 'text/javascript');
  assert.equal(await blob.text(), code);
  assert.deepEqual(revoke.mock.calls.map(call => call.arguments), [[create.mock.calls[0].result]]);

  code = 'export const instantiate = null;';
  await assert.rejects(load('broken', entry, files, signal()), /Invalid compiled extension/);
  assert.deepEqual(revoke.mock.calls[1].arguments, [create.mock.calls[1].result]);
  code = 'export function instantiate() { return { activate() { return {}; } }; }';
  const recovered = await load('broken', entry, files, signal());
  assert.deepEqual(await recovered.module.activate(context), {});
  assert.equal(compile.mock.callCount(), 3);
});

test('top-level module resources belong to one activation, even on a factory cache hit or throw', async () => {
  let mounted = 0, fail = false;
  const load = createExtensionLoader(async () => output, async () => ({
    css,
    instantiate() {
      mounted++;
      onCleanup(() => { mounted--; });
      if (fail) throw new Error('module failed');
      return factory.instantiate();
    },
  }));
  const one = new AbortController(), two = new AbortController();
  await load('digest', entry, files, one.signal);
  await load('digest', entry, files, two.signal);
  assert.equal(mounted, 2);
  one.abort();
  assert.equal(mounted, 1);
  fail = true;
  await assert.rejects(load('digest', entry, files, signal()), /module failed/);
  assert.equal(mounted, 1);
  two.abort();
  assert.equal(mounted, 0);
});

test('cache reuse requires the approved digest, entry and complete source snapshot', async t => {
  const compile = t.mock.fn(async (path: string, snapshot: Record<string, string>) =>
    ({ code: '', css: `${path}:${snapshot['helper.ts']}` }));
  const load = createExtensionLoader(compile, async result => ({ ...factory, css: result.css }));
  const original = { ...files, 'alternate.ts': files[entry], 'helper.ts': 'old' };
  const changed = { ...original, 'helper.ts': 'new' };
  assert.equal((await load('digest', entry, original, signal())).css, `${entry}:old`);
  assert.equal((await load('digest', entry, changed, signal())).css, `${entry}:new`);
  assert.equal((await load('digest', 'alternate.ts', changed, signal())).css, 'alternate.ts:new');
  assert.equal((await load('new-digest', 'alternate.ts', changed, signal())).css, 'alternate.ts:new');
  assert.equal(compile.mock.callCount(), 4);
});

test('the loader retains only the eight most recently used factories', async t => {
  const compile = t.mock.fn(async () => output);
  const load = createExtensionLoader(compile, async () => factory);
  const get = (key: number) => load(String(key), entry, files, signal());
  for (let key = 0; key < 8; key++) await get(key);
  await get(0);
  assert.equal(compile.mock.callCount(), 8);
  await get(8);
  await get(0);
  assert.equal(compile.mock.callCount(), 9);
  await get(1);
  assert.equal(compile.mock.callCount(), 10);
});

test('pre-aborted loads, including cache hits, do not compile or instantiate', async t => {
  const compile = t.mock.fn(async () => output);
  const instantiate = t.mock.fn(factory.instantiate);
  const load = createExtensionLoader(compile, async () => ({ ...factory, instantiate }));
  await load('cached', entry, files, signal());
  const stopped = new AbortController();
  stopped.abort();
  for (const key of ['cached', 'uncached']) {
    await assert.rejects(load(key, entry, files, stopped.signal), { name: 'AbortError' });
  }
  assert.equal(compile.mock.callCount(), 1);
  assert.equal(instantiate.mock.callCount(), 1);
});

for (const stage of ['compile', 'import'] as const) {
  test(`cancellation during ${stage} does not instantiate or replace the cached snapshot`, async t => {
    const stopped = new AbortController();
    const compiled = gate<typeof output>(), imported = gate<typeof factory>();
    const replacement = { [entry]: '// replacement snapshot' };
    const oldOutput = { code: '', css: 'original' };
    const oldFactory = { ...factory, css: oldOutput.css };
    const nextFactory = { ...factory, instantiate: t.mock.fn(factory.instantiate) };
    const compile = t.mock.fn(async (_entry: string, snapshot: Record<string, string>, signal: AbortSignal) => {
      if (snapshot[entry] !== replacement[entry]) return oldOutput;
      if (stage === 'compile' && signal === stopped.signal) return compiled.promise;
      return output;
    });
    const loadFactory = t.mock.fn(async (result: typeof output) => {
      if (result.css === oldOutput.css) return oldFactory;
      return stage === 'import' ? imported.promise : nextFactory;
    });
    const load = createExtensionLoader(compile, loadFactory);
    await load('digest', entry, files, signal());
    const pending = load('digest', entry, replacement, stopped.signal);
    await Promise.race([pending, tick()]);
    assert.equal(loadFactory.mock.callCount(), stage === 'compile' ? 1 : 2);
    stopped.abort();
    compiled.resolve(output);
    imported.resolve(nextFactory);
    await assert.rejects(pending, { name: 'AbortError' });
    assert.equal(nextFactory.instantiate.mock.callCount(), 0);
    assert.equal(loadFactory.mock.callCount(), stage === 'compile' ? 1 : 2);
    assert.equal((await load('digest', entry, files, signal())).css, oldOutput.css);
    assert.equal(compile.mock.callCount(), 2);
    assert.equal((await load('digest', entry, replacement, signal())).css, css);
    assert.equal(compile.mock.callCount(), 3);
    assert.equal(nextFactory.instantiate.mock.callCount(), 1);
  });
}

test('the compiler worker receives the approved snapshot and terminates on every outcome', async t => {
  const workers: FixtureWorker[] = [];
  class FixtureWorker {
    onmessage?: (event: { data: typeof output | { error: string } }) => void;
    requests: unknown[] = [];
    terminated = 0;
    constructor(readonly url: URL, readonly options: WorkerOptions) { workers.push(this); }
    postMessage(request: unknown) { this.requests.push(request); }
    terminate() { this.terminated++; }
  }
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'Worker');
  Object.defineProperty(globalThis, 'Worker', { configurable: true, value: FixtureWorker });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'Worker', previous);
    else Reflect.deleteProperty(globalThis, 'Worker');
  });
  const loadFactory = t.mock.fn(async (result: typeof output) => ({ ...factory, css: result.css }));
  const load = createExtensionLoader(undefined, loadFactory);
  const stopped = new AbortController();
  const cancelled = load('digest', entry, files, stopped.signal);
  assert.match(workers[0].url.pathname, /\/extension-worker\.ts$/);
  assert.equal(workers[0].options.type, 'module');
  assert.deepEqual(workers[0].requests, [{ entry, files }]);
  stopped.abort();
  await assert.rejects(cancelled, /compilation cancelled/i);
  assert.equal(workers[0].terminated, 1);

  const failed = new AbortController();
  const invalid = load('digest', entry, files, failed.signal);
  workers[1].onmessage?.({ data: { error: 'extension.ts: unexpected token' } });
  await assert.rejects(invalid, /extension\.ts: unexpected token/);
  failed.abort();
  assert.equal(workers[1].terminated, 1);
  assert.equal(loadFactory.mock.callCount(), 0);

  const completed = new AbortController();
  const valid = load('digest', entry, files, completed.signal);
  workers[2].onmessage?.({ data: output });
  assert.equal((await valid).css, css);
  completed.abort();
  assert.equal(workers[2].terminated, 1);
  assert.deepEqual(loadFactory.mock.calls.map(call => call.arguments), [[output]]);
});

for (const stage of ['load', 'activate'] as const) {
  test(`retiring a v2 extension during ${stage} fences late results and releases owned resources`, async t => {
    const { window } = new JSDOM();
    const effects: string[] = [];
    const found: Discovery = {
      slot: 'fixture', fingerprint: 'approved', trusted: true, files,
      manifest: { version: 2, entry, id: 'fixture', name: 'Fixture' },
    };
    const lateInstance = gate<ExtensionInstance>();
    const module = {
      activate(context: ActivationContext) {
        assert.equal(context.project, '/fixture');
        context.signal.addEventListener('abort', () => effects.push('abort'), { once: true });
        onCleanup(() => effects.push('cleanup'));
        effects.push('activate');
        return lateInstance.promise;
      },
    };
    const lateModule = gate<{ module: typeof module; css: string }>();
    let lifetime: AbortSignal | undefined;
    const backend: ExtensionBackend = {
      discover: async () => ({ entries: [], errors: [] }), trust: async () => {},
      load: async () => assert.fail('v2 used the v1 source loader'),
      async loadPackage(fingerprint, path, snapshot, signal) {
        assert.deepEqual([fingerprint, path, snapshot], [found.fingerprint, entry, files]);
        lifetime = signal;
        return stage === 'load' ? lateModule.promise : { module, css };
      },
      start: async () => {}, stop: async () => {}, exec: async () => ({ stdout: '', code: 0 }),
    };
    const host: ExtensionHost = {
      project: () => '/fixture', sessions: () => [], session: () => undefined,
      readSettings: () => ({}), saveSettings: async () => {}, metadata() {},
      input: async () => undefined, cancel() {}, confirm: async () => true, paint() {}, changed() {}, feedback() {},
    };
    const active = activation(window as unknown as Window, host, backend, found);
    t.after(() => { active.dispose(); window.close(); });
    const attached = () => window.document.querySelectorAll('style[data-extension-styles]').length;
    const pending = active.start();
    await Promise.race([pending, tick()]);
    assert.equal(active.ready, false);
    assert.equal(attached(), stage === 'activate' ? 1 : 0);
    assert.deepEqual(effects, stage === 'activate' ? ['activate'] : []);
    active.dispose();
    await assert.rejects(pending, /Extension stopped/);
    assert.equal(lifetime?.aborted, true);
    assert.equal(attached(), 0);
    lateModule.resolve({ module, css });
    lateInstance.resolve({ dispose() { effects.push('dispose'); } });
    await tick();
    active.dispose();
    assert.equal(active.ready, false);
    assert.equal(attached(), 0);
    assert.deepEqual(effects, stage === 'activate' ? ['activate', 'abort', 'cleanup', 'dispose'] : []);
  });
}
