import { expect, test } from '@playwright/test';
import type { Discovery } from '../../src/extension-activation';
import { demoFixture } from './demo-fixture';

const item = { id: 'one', title: 'Whole view item', detail: 'Details', group: 'Open', sessionName: 'Linked example',
  indicators: [{ icon: 'sync', tone: 'amber', label: 'Compare item changes', href: 'https://example.org/compare' }],
};

test('external collection owns the panel and uses mount-scoped host actions, with a default fallback', async ({ page }) => {
  const extensions: Discovery[] = [{
    manifest: { version: 2, id: 'whole', name: 'Whole view', entry: 'extension.tsx', sidebar: { label: 'Whole view' } },
    slot: 'whole', fingerprint: 'whole-ok', trusted: true,
    files: { 'extension.tsx': `import { For } from 'solid-js';
      import { IndicatorGlyph } from '@nimrod/ui';
      export function activate() {
        return {
          list: () => [${JSON.stringify(item)}],
          ui: { Collection(props) {
            return <section data-testid="whole-view">
              <For each={props.rows}>{row => <article>
                <h3>{row.item.title}</h3>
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
    await page.getByRole('tab', { name: 'Whole view (0)' }).click();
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
    await expect(custom.getByRole('button', { name: 'Linked example' })).toHaveAttribute('aria-current', 'true');

    extensions[0] = { ...extensions[0], fingerprint: 'whole-broken', files: { 'extension.tsx': `export function activate() {
      return { list: () => [${JSON.stringify(item)}], ui: { Collection() { throw new Error('fixture render failure'); } } };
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
