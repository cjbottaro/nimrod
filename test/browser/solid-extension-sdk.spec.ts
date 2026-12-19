import { readFileSync } from 'node:fs';
import { expect, test, type Locator, type Page } from '@playwright/test';
import type { Discovery } from '../../src/extension-activation';
import { demoFixture } from './demo-fixture';

test('the shipped Task Board example updates keyed content without launching a session', async ({ page }) => {
  const root = 'examples/project-extensions/task-board/.nimrod/extensions/task-board/';
  const read = (file: string) => readFileSync(root + file, 'utf8');
  const board: Discovery = {
    manifest: JSON.parse(read('extension.json')), trusted: true, fingerprint: 'board', slot: 'task-board',
    files: Object.fromEntries(['extension.tsx', 'tasks.ts', 'board.css'].map(name => [name, read(name)])),
  };
  const demo = await demoFixture(page, {}, [], undefined, undefined, { extensions: [board], enforceCsp: true });
  try {
    await page.getByRole('tab', { name: 'Task Board (1)' }).click();
    const starts = () => demo.calls.filter(call => call.command === 'start_pi').length;
    const before = starts();
    const scope = page.getByRole('button', { name: /^Define the scope/ });
    await expect(scope).toContainText('15 min');
    await expect(scope).toContainText('In focus');
    const original = await scope.elementHandle();
    await page.getByRole('button', { name: 'Focus next task' }).click();
    await expect(page.getByRole('button', { name: /^Set review criteria/ })).toContainText('In focus');
    await expect(scope).not.toContainText('In focus');
    await page.getByRole('button', { name: 'Refresh board' }).click();
    await expect(scope).toContainText('15 min');
    expect(await scope.evaluate((row, old) => row === old, original)).toBe(true);
    expect(starts()).toBe(before);
    expect(demo.errors).toEqual([]);
  } finally { await demo.close(); }
});

async function runPaletteCommand(page: Page, command: string) {
  await page.keyboard.press('ControlOrMeta+Shift+P');
  const query = page.getByRole('combobox', { name: 'Search commands' });
  await query.fill(command);
  await query.press('Enter');
}

test('approved Solid SDK snapshots compose the sidebar under CSP and retire on reload', async ({ page }) => {
  const task = { id: 'task', title: 'SDK task', detail: 'Fixture detail', group: 'Tasks', sessionName: 'Linked SDK session' };
  const sdkManifest = {
    version: 2, entry: 'extension.tsx', id: 'solid-sdk', name: 'Solid SDK', sidebar: { label: 'Solid SDK' },
    actions: [{ id: 'advance', scope: 'project', label: 'Advance fixture', detail: 'Update the example collection' }],
  } as const;
  // Only the discovery reply is mocked. The app compiles and imports these approved bytes.
  const approvedSdk: Discovery = {
    slot: 'solid-sdk', fingerprint: 'solid-sdk-initial', trusted: true,
    manifest: { ...sdkManifest, actions: [...sdkManifest.actions] },
    files: {
      'extension.tsx': `
        import { defineExtension, type SidebarItem } from '@nimrod/sdk';
        import { ActionButton, Badge, ItemTitle, ItemDetail, Row, SessionStatus, SessionName,
          SessionHarness, SessionAge, type ExtensionViews } from '@nimrod/ui';
        import { createSignal, onCleanup } from 'solid-js';
        import { countLabel } from './parts/labels';
        import './scope.css';
        const task: SidebarItem = ${JSON.stringify(task)};
        function record(event: string) {
          const data = document.documentElement.dataset;
          data.sdkRetired = (data.sdkRetired || '') + event + ' ';
        }
        export default defineExtension({ activate({ signal }) {
          const [count, setCount] = createSignal(0);
          signal.addEventListener('abort', () => record('abort'), { once: true });
          const ui: ExtensionViews = {
            Toolbar() {
              onCleanup(() => record('toolbar'));
              return <Row><span data-testid="sdk-toolbar">Toolbar {countLabel(count())}</span>
                <ActionButton action="advance">Advance fixture</ActionButton></Row>;
            },
            Item() {
              onCleanup(() => record('item'));
              return <Row><ItemTitle /><ItemDetail />
                <Badge><span data-testid="sdk-item">Item {countLabel(count())}</span></Badge></Row>;
            },
            Session(props) {
              onCleanup(() => record('session'));
              return <Row><span data-testid="sdk-session-status"><SessionStatus /></span>
                <span data-testid="sdk-session-name"><SessionName /></span><SessionHarness /><SessionAge />
                <span data-testid="sdk-session-selection">{props.open ? 'Open' : 'Closed'} {props.selected ? 'selected' : 'unselected'}</span></Row>;
            },
          };
          return {
            ui,
            actions: { advance() { setCount(n => n + 1); return { refresh: true }; } },
            list: () => [{ ...task, title: task.title + ' ' + count() }],
            dispose() { record('dispose'); },
          };
        }});
      `,
      'parts/labels.ts': 'export const countLabel = (count: number): string => `count ${count}`;',
      'scope.css': 'span, button { --sdk-fixture-scope: applied; }',
    },
  };
  const extensions: Discovery[] = [approvedSdk, {
    slot: 'sdk-data', fingerprint: 'sdk-data-initial', trusted: true,
    manifest: { version: 2, entry: 'extension.ts', id: 'sdk-data', name: 'Data only', sidebar: { label: 'Data only' } },
    files: { 'extension.ts': `
      import type { ActivationContext } from '@nimrod/sdk';
      export function activate(_ctx: ActivationContext) {
        return { list: () => [${JSON.stringify({ ...task, title: 'Default item', detail: 'Default detail' })}] };
      }
    ` },
  }];
  const demo = await demoFixture(page, {}, [], { drafts: {}, persistent: true }, undefined, { extensions, enforceCsp: true });
  try {
    const sdkTab = page.getByRole('tab', { name: /^Solid SDK \(/ });
    const defaultTab = page.getByRole('tab', { name: /^Data only \(/ });
    const parent = page.locator('button.extension-parent');
    const linked = page.locator('.extension-children button');
    const toolbar = page.getByTestId('sdk-toolbar');
    const item = parent.getByTestId('sdk-item');
    const starts = () => demo.calls.filter(call => call.command === 'start_pi').length;
    const scopeMarker = (element: Locator) => element.evaluate(
      node => getComputedStyle(node).getPropertyValue('--sdk-fixture-scope').trim(),
    );
    const sdkStyles = () => page.evaluate(() => [...document.styleSheets].filter(
      sheet => sheet.ownerNode?.textContent?.includes('--sdk-fixture-scope'),
    ).length);

    await sdkTab.click();
    await expect(toolbar).toHaveText('Toolbar count 0');
    await expect(item).toHaveText('Item count 0');
    expect(await parent.evaluate(button => !!(document.querySelector('[data-testid="sdk-toolbar"]')!
      .compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING))).toBe(true);
    await expect.poll(() => scopeMarker(item)).toBe('applied');
    expect(await scopeMarker(defaultTab)).toBe('');
    await expect.poll(sdkStyles).toBe(1);
    await page.getByRole('button', { name: 'Advance fixture', exact: true }).click();
    await expect(toolbar).toHaveText('Toolbar count 1');
    await expect(item).toHaveText('Item count 1');
    await expect(parent.getByText('SDK task 1', { exact: true })).toBeVisible();

    const before = starts();
    const picker = page.getByRole('dialog', { name: 'New linked session', exact: true });
    await parent.click();
    await expect(picker).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(picker).toBeHidden();
    expect(starts()).toBe(before);
    await page.locator('button.extension-add').click();
    await picker.getByRole('option', { name: /^Pi\b/ }).click();
    await picker.getByRole('button', { name: 'Create', exact: true }).click();
    await expect.poll(starts).toBe(before + 1);
    await expect(linked).toHaveAttribute('aria-current', 'true');
    const liveName = linked.getByTestId('sdk-session-name');
    await expect(liveName).toHaveText('Linked SDK session');
    await expect(linked.getByTestId('sdk-session-status')).toBeVisible();
    await expect(linked.getByText('Pi', { exact: true })).toBeVisible();
    await expect(linked.locator('time')).toHaveAttribute('datetime', /\d{4}-\d\d-\d\dT/);
    await expect(linked.getByTestId('sdk-session-selection')).toHaveText('Open selected');
    await expect(page.getByRole('button', { name: 'Send message', exact: true })).toBeEnabled();

    await runPaletteCommand(page, 'Rename session');
    const rename = page.getByRole('dialog', { name: 'Rename session', exact: true });
    await rename.getByRole('textbox').fill('Updated linked name');
    await rename.getByRole('button', { name: 'Rename session', exact: true }).click();
    await expect(liveName).toHaveText('Updated linked name');
    await expect(parent.getByText('SDK task 1', { exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.dataset.sdkRetired)).toBeUndefined();

    // Reload simulates discovering a newly approved revision of the same slot.
    extensions[0] = {
      ...approvedSdk, fingerprint: 'solid-sdk-replacement', manifest: { ...sdkManifest, actions: [] },
      files: { 'extension.tsx': `export function activate() {
        return {
          list: () => [${JSON.stringify({ ...task, title: 'Fallback item' })}],
          ui: { Toolbar: () => <span>Replacement toolbar</span>, Item() { throw new Error('SDK fixture render failure'); } },
        };
      }` },
    };
    await runPaletteCommand(page, 'Reload customizations');
    await expect.poll(() => page.evaluate(() => document.documentElement.dataset.sdkRetired?.trim().split(/\s+/).sort()))
      .toEqual(['abort', 'dispose', 'item', 'session', 'toolbar']);
    await expect.poll(sdkStyles).toBe(0);
    await expect(sdkTab).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByText('Replacement toolbar', { exact: true })).toBeVisible();
    await expect(toolbar).toHaveCount(0);
    await expect(parent.getByText('Fallback item', { exact: true })).toBeVisible();
    await expect(linked.getByText('Updated linked name', { exact: true })).toBeVisible();
    await parent.click();
    await expect(linked).toBeHidden();
    await parent.click();
    await expect(linked).toBeVisible();
    await runPaletteCommand(page, 'Switch session');
    await page.getByRole('dialog', { name: 'Switch session', exact: true })
      .getByRole('option').filter({ hasNotText: 'Updated linked name' }).click();
    await sdkTab.click();
    await expect(page.locator('#conversation')).toBeHidden();
    await expect(linked).not.toHaveAttribute('aria-current', 'true');
    await linked.click();
    await expect(linked).toHaveAttribute('aria-current', 'true');
    expect(starts()).toBe(before + 1);

    await defaultTab.click();
    await expect(parent.getByText('Default item', { exact: true })).toBeVisible();
    await expect(parent).toContainText('Default detail');
    await expect(page.getByText('Replacement toolbar', { exact: true })).toHaveCount(0);
    expect(demo.errors).toEqual([]);
  } finally { await demo.close(); }
});
