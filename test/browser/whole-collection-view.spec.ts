import { expect, test } from '@playwright/test';
import type { Discovery } from '../../src/extension-activation';
import { demoFixture } from './demo-fixture';

const item = { id: 'one', title: 'Whole view item', detail: 'Details', group: 'Open', sessionName: 'Linked example',
  indicators: [{ icon: 'sync', tone: 'amber', label: 'Compare item changes', href: 'https://example.org/compare' }],
};

test('external collection owns the panel and uses mount-scoped host actions, with a default fallback', async ({ page }) => {
  const extensions: Discovery[] = [{
    manifest: { version: 2, id: 'whole', name: 'Whole view', entry: 'extension.tsx', sidebar: { label: 'Whole view' },
      actions: [{ id: 'find', label: 'Find item…', scope: 'project', detail: 'Find an item in the collection' }] },
    slot: 'whole', fingerprint: 'whole-ok', trusted: true,
    files: { 'extension.tsx': `import { For } from 'solid-js';
      import { CopyButton, IndicatorGlyph, Markdown } from '@nimrod/ui';
      export function activate() {
        return {
          list: () => [${JSON.stringify(item)}],
          actions: { find: () => ({ pickCollectionItem: true }) },
          readItemDetails: () => ({ description: '**Loaded fixture description** [unsafe](javascript:alert(1))' }),
          ui: {
            CollectionPicker(props) { return <For each={props.items}>{item =>
              <button onClick={() => props.choose(item.id)}>{item.title}</button>}</For>; },
            ItemDetails(props) { return <article><h2>{props.item.title}</h2><Markdown text={props.data?.description ?? ''} />
              <CopyButton text="fixture-branch" label="Copy source branch" />
              <For each={props.sessions}>{session => <button onClick={() => props.openSession(session.id)}>{session.label}</button>}</For>
              <button onClick={props.close}>Close item details</button></article>; },
            Collection(props) {
            return <section data-testid="whole-view">
              <For each={props.rows}>{row => <article>
                <h3>{row.item.title}</h3>
                <button onClick={() => props.inspectItem(row.item.id)}>Inspect item</button>
                {props.inspection?.reveal && <span>Reveal in All</span>}
                <button onClick={() => props.createSession(row.item.id)}>Start from custom view</button>
                <button aria-label="Compare changes" onClick={() => props.openIndicator(row.item.id, 0)}>
                  <IndicatorGlyph indicator={row.item.indicators[0]} />
                </button>
                <For each={row.sessions}>{session => <button aria-current={session.selected ? 'true' : undefined}
                  onClick={() => props.openSession(row.item.id, session.id)}>{session.label}</button>}</For>
              </article>}</For>
            </section>;
          } },
        };
      }` },
  }];
  const demo = await demoFixture(page, {}, [], undefined, undefined, { extensions, enforceCsp: true });
  try {
    const startCount = demo.calls.filter(call => call.command === 'start_pi').length;
    await page.keyboard.press('ControlOrMeta+Shift+P');
    const find = page.getByRole('combobox', { name: 'Search commands' });
    await find.fill('Find item'); await find.press('Enter');
    const chooser = page.getByRole('dialog', { name: 'Find item' });
    await chooser.getByRole('button', { name: item.title }).click();
    await expect(chooser).toHaveCount(0);
    await expect(page.getByRole('tab', { name: 'Whole view (0)' })).toHaveAttribute('aria-selected', 'true');
    const details = page.locator('#extension-item-panel');
    await expect(details.locator('strong')).toHaveText('Loaded fixture description');
    await expect(details.locator('a[href]')).toHaveCount(0);
    const copy = details.getByRole('button', { name: 'Copy source branch' });
    await copy.click();
    await expect(copy).toHaveAttribute('title', 'Copied to clipboard');
    await expect.poll(() => demo.calls.find(call => call.command === 'plugin:clipboard-manager|write_text')?.args.text).toBe('fixture-branch');
    await expect(page.locator('#conversation .session-view:not([hidden])')).toHaveCount(0);
    await expect(page.getByText('Reveal in All')).toBeVisible();
    expect(demo.calls.filter(call => call.command === 'start_pi')).toHaveLength(startCount);
    await details.getByRole('button', { name: 'Close item details' }).click();
    const custom = page.getByTestId('whole-view');
    const starts = () => demo.calls.filter(call => call.command === 'start_pi').length;
    await expect(custom.getByRole('heading', { name: item.title })).toBeVisible();
    await expect(page.locator('.extension-parent')).toHaveCount(0);
    const before = starts();
    await custom.getByRole('button', { name: 'Compare changes' }).click();
    await expect.poll(() => demo.calls.some(call => call.command === 'open_card_link' && call.args.href === 'https://example.org/compare')).toBe(true);
    await custom.getByRole('button', { name: 'Start from custom view' }).click();
    const picker = page.getByRole('dialog', { name: 'New linked session' });
    await expect(picker).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(picker).toBeHidden();
    expect(starts()).toBe(before);
    await custom.getByRole('button', { name: 'Start from custom view' }).click();
    await picker.getByRole('button', { name: 'Create', exact: true }).click();
    await expect.poll(starts).toBe(before + 1);
    const linked = custom.getByRole('button', { name: 'Linked example' });
    await expect(linked).toHaveAttribute('aria-current', 'true');
    await custom.getByRole('button', { name: 'Inspect item' }).click();
    await expect(details).toBeVisible();
    await expect(linked).not.toHaveAttribute('aria-current', 'true');
    await details.getByRole('button', { name: 'Linked example' }).click();
    await expect(details).toBeHidden();
    await expect(linked).toHaveAttribute('aria-current', 'true');

    extensions[0] = { ...extensions[0], fingerprint: 'whole-broken', files: { 'extension.tsx': `export function activate() {
      return { actions: { find: () => {} }, list: () => [${JSON.stringify(item)}], ui: { Collection() { throw new Error('fixture render failure'); } } };
    }` } };
    await page.keyboard.press('ControlOrMeta+Shift+P');
    const query = page.getByRole('combobox', { name: 'Search commands' });
    await query.fill('Reload customizations');
    await query.press('Enter');
    await expect(custom).toHaveCount(0);
    const tab = page.getByRole('tab', { name: /^Whole view/ });
    await expect(tab).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('#conversation')).toBeVisible();
    await expect(custom).toHaveCount(0);
    await expect(page.locator('.extension-parent')).toContainText(item.title);
    expect(starts()).toBe(before + 1);
    expect(demo.errors).toEqual([]);
  } finally { await demo.close(); }
});
