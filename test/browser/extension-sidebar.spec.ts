import { expect, test } from '@playwright/test';
import { demoFixture } from './demo-fixture';

test('collection subtabs, explicit harness choice, multiple linked children and secondary-line links', async ({ page }) => {
  const demo = await demoFixture(page, {}, [], { drafts: {}, persistent: true }, undefined, { extensions: [{
    manifest: { version: 1, id: 'example', name: 'Example', sidebar: { label: 'Inbox', refreshAction: 'sync', search: true }, observe: 'linked',
      actions: [{ id: 'sync', scope: 'project', label: 'Refresh inbox', detail: 'Update tasks' }] },
    slot: 'example', fingerprint: 'fixture', trusted: true,
    source: `export function activate() {
      const indicators = ['one','two','three'].map((name, i) => ({
        icon: ['status','x','sync'][i], path: i === 0 ? 'M1 1H15V15H1Z' : undefined,
        label: name, tone: ['green','red','amber'][i], href: 'https://example.org/' + name
      }));
      let title = 'Task A';
      return {
        actions: { sync() { title = 'Refreshed task'; return { refresh: true }; } },
        editItemTitle(item, value) { title = value; },
        list: () => [
          { id: 'other', title: 'Task B', detail: 'Pat', group: 'Waiting', sessionName: 'Work on B', createdAt: 200 },
          { id: 'task', title, detail: 'Alex', group: 'Pending', sessionName: 'Work on A', titleEdit: { value: title }, createdAt: 100, attention: true, indicators }
        ],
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
    await expect(page.locator('#conversation')).toBeHidden();
    await page.locator('#sidebar-all').click();
    await expect(page.locator('#' + original)).toHaveAttribute('aria-current', 'true');
    await expect(page.locator('#conversation')).toBeVisible();
    await tab.click();
    await expect(page.locator('#conversation')).toBeHidden();
    const refresh = page.getByRole('button', { name: 'Refresh inbox' });
    await refresh.click();
    const parents = page.locator('.extension-parent');
    await expect(parents.first()).toContainText('Task B');
    const search = page.getByRole('searchbox', { name: 'Search Inbox' });
    await expect(search).toHaveAttribute('autocomplete', 'off');
    await expect(search).toHaveAttribute('autocorrect', 'off');
    await search.fill('  Alex  refreshed ');
    await expect(parents).toHaveCount(1);
    await expect(parents).toContainText('Refreshed task');
    const heading = page.locator('.extension-item-heading');
    const titleBox = (await heading.locator('.extension-item-title').boundingBox())!;
    const edit = heading.getByRole('button', { name: 'Edit item title · Refreshed task' });
    const editBox = (await edit.boundingBox())!;
    const addBox = (await heading.locator('.extension-add').boundingBox())!;
    expect(Math.abs(editBox.x - (titleBox.x + titleBox.width))).toBeLessThan(3);
    expect(editBox.x + editBox.width).toBeLessThan(addBox.x);
    await expect(edit.locator('svg')).toHaveAttribute('width', '12');
    await search.fill('');
    await expect(parents).toHaveCount(2);
    await page.locator('.extension-filters [role=tab]').filter({ hasText: 'Pending' }).click();
    await expect(parents).toHaveCount(1);
    await expect(parents).toContainText('Refreshed task');
    await expect(refresh).toBeEnabled();
    expect(starts()).toHaveLength(before);
    await page.locator('.extension-item a').first().click();
    expect(starts()).toHaveLength(before);
    await parents.click();
    await expect(page.locator('#palette-title')).toHaveText('New linked session');
    const name = page.getByRole('textbox', { name: 'Session name' });
    await expect(name).toHaveValue('Work on A');
    await expect(name).toBeFocused();
    expect(await name.evaluate(node => {
      const input = node as HTMLInputElement;
      return [input.selectionStart, input.selectionEnd];
    })).toEqual([0, 'Work on A'.length]);
    await expect(page.locator('#palette-list [data-key=pi]')).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('Escape');
    await expect(page.locator('#command-palette')).toBeHidden();
    expect(starts()).toHaveLength(before);
    await parents.click();
    await name.fill('Address feedback');
    await page.getByRole('button', { name: 'Create', exact: true }).click();
    const children = page.locator('.extension-children .session-row');
    await expect(children).toHaveCount(1);
    await expect(children.first()).toHaveAttribute('aria-current', 'true');
    await expect(children.first()).toContainText('Address feedback');
    await expect.poll(() => starts().length).toBe(before + 1);
    await expect(page.locator('#conversation')).toBeVisible();
    await search.fill('no matching item');
    await expect(parents).toHaveCount(0);
    await expect(page.locator('#conversation')).toBeVisible();
    await search.fill('');
    await parents.click();
    await expect(children.first()).toBeHidden();
    // The row is published optimistically, before the named Pi handshake
    // settles. Wait for the same + action to be available for a second launch.
    await expect(page.locator('.extension-add')).not.toHaveAttribute('aria-busy', 'true');
    await page.locator('.extension-add').click();
    await page.locator('#palette-list [data-key=copilot-sdk]').click();
    await expect(children).toHaveCount(1);
    await page.getByRole('button', { name: 'Create', exact: true }).click();
    await expect(children).toHaveCount(2);
    await expect(children.first()).toContainText('Copilot');
    await expect(page.locator('.extension-children')).toHaveCSS('border-inline-start-width', '0px');
    await expect(children.first()).not.toHaveAttribute('aria-busy', 'true');
    const compact = await children.first().evaluate(row => {
      const box = (selector: string) => row.querySelector(selector)!.getBoundingClientRect();
      const title = box('.session-row-label'), harness = box('.session-row-harness'), age = box('time');
      return title.right <= harness.left && harness.right <= age.left &&
        Math.max(title.top, harness.top, age.top) < Math.min(title.bottom, harness.bottom, age.bottom);
    });
    expect(compact).toBe(true);
    await expect(children.first().locator('time')).not.toContainText('·');
    await expect(children.first()).toHaveAttribute('aria-current', 'true');
    await children.last().click();
    await expect(children.last()).toHaveAttribute('aria-current', 'true');
    await expect(page.locator('#mode-badge')).toHaveText('Pi');
    await page.locator('.extension-filters [role=tab]').filter({ hasText: 'All' }).click();
    await expect(parents.first()).toContainText('Refreshed task');
    await expect(tab).toHaveText('Inbox (1)');
    await page.locator('#sidebar-all').click();
    const linked = page.locator('.open-session:has(.session-extension-indicators a)');
    await expect(linked).toHaveCount(2);
    await page.locator('#' + original).click();
    const badge = linked.first().locator('a').nth(1);
    const rect = (await badge.boundingBox())!, time = (await linked.first().locator('small').boundingBox())!;
    expect(Math.abs(rect.y + rect.height / 2 - time.y - time.height / 2)).toBeLessThan(3);
    const artwork = await linked.first().locator('.session-extension-indicators svg').evaluateAll(nodes =>
      nodes.map(node => { const box = node.getBoundingClientRect(); return { center: box.y + box.height / 2, width: box.width }; }));
    expect(artwork).toHaveLength(3);
    for (const icon of artwork) {
      expect(icon.width).toBeLessThan(rect.width);
      expect(Math.abs(icon.center - time.y - time.height / 2)).toBeLessThan(2);
    }
    await badge.click();
    await expect.poll(() => demo.calls.filter(call => call.command === 'open_card_link').map(call => call.args.href))
      .toEqual(['https://example.org/one', 'https://example.org/two']);
    await expect(page.locator('#' + original)).toHaveAttribute('aria-current', 'true');
    expect(starts()).toHaveLength(before + 1);
    expect(demo.errors).toEqual([]);
  } finally { await demo.close(); }
});
