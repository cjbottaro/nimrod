import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const generator = path.join(root, 'scripts/prepare-extension-sdk.mjs');
const tsc = path.join(root, 'node_modules/typescript/bin/tsc');

function node(args: string[], cwd: string) {
  const result = spawnSync(process.execPath, args, { cwd, encoding: 'utf8' });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr + result.stdout);
  return result.stdout;
}

test('the staged project-extension SDK typechecks an isolated author subproject', () => {
  const workspace = mkdtempSync(path.join(tmpdir(), 'nimrod-extension-sdk-'));
  try {
    const kit = path.join(workspace, 'extension-sdk');
    const author = path.join(workspace, 'project/.nimrod/extensions/sample');
    const stage = () => node([generator, '--out-dir', kit, '--cargo'], workspace);
    const watchers = stage().split('\n');
    for (const file of ['src/extension-api.ts', 'src/extension-ui-api.ts', 'src/extension-sdk.ts', 'src/extension-cards-api.ts', 'src/extension-layout-api.ts', 'node_modules/solid-js/types/jsx.d.ts']) {
      assert.ok(watchers.includes(`cargo:rerun-if-changed=${path.join(root, file)}`));
    }
    for (const file of ['LICENSE', 'vendor/solid-js/LICENSE', 'vendor/csstype/LICENSE']) {
      assert.ok(readFileSync(path.join(kit, file), 'utf8').includes('Copyright'), file);
    }
    assert.ok(!existsSync(path.join(kit, 'node_modules')));

    mkdirSync(path.join(author, 'nested'), { recursive: true });
    writeFileSync(path.join(author, 'tsconfig.json'), JSON.stringify({
      extends: path.relative(author, path.join(kit, 'tsconfig.json')),
    }));
    // Neither sibling extensions nor unrelated code under cwd are inputs.
    mkdirSync(path.resolve(author, '../other'));
    writeFileSync(path.resolve(author, '../other/unrelated.ts'), 'const wrong: number = "ignored";\n');
    writeFileSync(path.join(author, 'nested/independent.ts'), `
import { createStore } from 'solid-js/store';
import type { DynamicProps } from 'solid-js/web';
export const [button] = createStore<DynamicProps<'button'>>({ component: 'button', disabled: true });
`);
    writeFileSync(path.join(author, 'nested/styles.css'), 'button { display: flex; }\n');
    writeFileSync(path.join(author, 'nested/entry.tsx'), `
import { defineExtension, type ExtensionInstance } from '@nimrod/sdk';
import { ActionButton, type ToolbarProps } from '@nimrod/ui';
import { defineSolidToolCard } from '@nimrod/cards';
import { Value } from '@nimrod/layout';
import { createSignal } from 'solid-js';
import './styles.css';

type Toolbar = NonNullable<NonNullable<ExtensionInstance['ui']>['Toolbar']>;
export default defineExtension({
  activate({ project, signal }) {
    const label: string = project;
    const Toolbar: Toolbar = (props: ToolbarProps) => {
      const [count, setCount] = createSignal(0);
      return <div style={{ display: 'flex' }}>
        <ActionButton action="collect">{props.count}</ActionButton>
        <button disabled={signal.aborted} onClick={event => {
          const button: HTMLButtonElement = event.currentTarget;
          button.title = label;
          setCount(count() + 1);
        }}>{count()}</button>
      </div>;
    };
    return {
      ui: { Toolbar }, actions: { collect: ({ input }) => ({ metadata: input ?? null }) },
      cards: [defineSolidToolCard({ id: 'sample.shell', tools: ['bash'], Body: props => <pre>{props.data.executionOutput}</pre> })],
      projectBar: () => <Value name="project.name" />,
    };
  },
});
// A permissive declaration shim would silently accept this typo.
// @ts-expect-error Invalid DOM prop
export const invalid = <button nonExistentNimrodProp={42} />;
`);
    const sources = node([tsc, '--project', path.join(author, 'tsconfig.json'), '--listFiles', '--pretty', 'false'], workspace);
    assert.match(sources, /nested\/independent\.ts/);
    assert.doesNotMatch(sources, /unrelated\.ts/);
    assert.match(sources, /extension-sdk\/vendor\/solid-js\/jsx-runtime\.d\.ts/);
    assert.match(sources, /extension-sdk\/vendor\/solid-js\/types\/jsx\.d\.ts/);
    assert.match(sources, /extension-sdk\/vendor\/csstype\/index\.d\.ts/);

    const api = path.join(kit, 'types/extension-api.d.ts');
    const valid = readFileSync(api, 'utf8');
    const oldTime = 1_000_000;
    utimesSync(api, oldTime, oldTime);
    stage();
    assert.equal(statSync(api).mtimeMs, oldTime * 1000, 'unchanged inputs do not replace the kit');
    writeFileSync(api, 'corrupt output');
    stage();
    assert.equal(readFileSync(api, 'utf8'), valid, 'damaged output is regenerated');
  } finally {
    rmSync(workspace, { recursive: true, force: true });
  }
});

test('Tauri maps the generated SDK into the portable customization resources', () => {
  const config = JSON.parse(readFileSync(path.join(root, 'src-tauri/tauri.conf.json'), 'utf8'));
  assert.equal(config.bundle.resources['resources/extension-sdk/'], 'resources/customization/extension-sdk/');
});
