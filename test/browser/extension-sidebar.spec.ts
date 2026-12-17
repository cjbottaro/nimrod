import { expect, test } from '@playwright/test';
import { demoFixture } from './demo-fixture';

test('collection clicks create once; second-line links open without activating the row', async ({ page }) => {
  const demo = await demoFixture(page, {}, [], undefined, undefined, { extensions: [{
    manifest: { version: 1, id: 'example', name: 'Example', sidebar: { label: 'Inbox', refreshAction: 'sync' }, observe: 'linked',
      actions: [{ id: 'sync', scope: 'project', label: 'Refresh inbox', detail: 'Update tasks' }] },
    slot: 'example', fingerprint: 'fixture', trusted: true,
    source: `export function activate() {
      const indicators = ['one','two','three'].map(name => ({ icon: 'check', label: name, tone: 'green', href: 'https://example.org/' + name }));
      let title = 'Task A';
      return {
        actions: { sync() { title = 'Refreshed task'; return { refresh: true }; } },
        list: () => [{ id: 'task', title, detail: 'Alex', group: 'Pending', sessionName: 'Work on A', attention: true, indicators }],
        refresh: rows => rows.map(row => ({ id: row.id, indicators })),
      };
    }`,
  }] });
  try {
    const tab = page.locator('#sidebar-extension-example');
    await expect(tab).toHaveText('Inbox (1)');
    const starts = () => demo.calls.filter(call => call.command === 'start_pi');
    const before = starts().length;
    const original = await page.locator('#open-sessions .session-row[aria-current=true]').getAttribute('id');
    await tab.click();
    const refresh = page.getByRole('button', { name: 'Refresh inbox' });
    await refresh.click();
    await expect(page.locator('.extension-item button')).toContainText('Refreshed task');
    await expect(refresh).toBeEnabled();
    expect(starts()).toHaveLength(before);
    await page.locator('.extension-item a').first().click();
    expect(starts()).toHaveLength(before);
    const item = page.locator('.extension-item button');
    await item.click();
    await expect(item).toHaveAttribute('aria-current', 'true');
    await expect.poll(() => starts().length).toBe(before + 1);
    await item.click();
    await page.locator('#sidebar-all').click();
    const linked = page.locator('.open-session:has(.session-extension-indicators a)');
    await expect(linked).toHaveCount(1);
    await page.locator('#' + original).click();
    const badge = linked.locator('a').nth(1);
    const rect = (await badge.boundingBox())!, time = (await linked.locator('small').boundingBox())!;
    expect(Math.abs(rect.y + rect.height / 2 - time.y - time.height / 2)).toBeLessThan(3);
    await badge.click();
    await expect.poll(() => demo.calls.filter(call => call.command === 'open_card_link').map(call => call.args.href))
      .toEqual(['https://example.org/one', 'https://example.org/two']);
    await expect(page.locator('#' + original)).toHaveAttribute('aria-current', 'true');
    expect(starts()).toHaveLength(before + 1);
    expect(demo.errors).toEqual([]);
  } finally { await demo.close(); }
});
