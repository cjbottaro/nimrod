import { expect, test } from '@playwright/test';
import { demoFixture, visible } from './demo-fixture';

type BatchWindow = Window & { __sidebarBatch(run: () => void): void };

test('batched Session sidebar updates restore the committed anchor and focus before applying explicit scroll intent', async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 500 });
  // Use the host's own Solid runtime, not a second copy bundled by the test.
  const demo = await demoFixture(page, {}, [], undefined, undefined, { extensions: [{
    trusted: true, slot: 'sidebar-batch', fingerprint: 'sidebar-batch',
    manifest: { version: 2, id: 'sidebar-batch', name: 'Sidebar batch', entry: 'fixture.ts' },
    files: { 'fixture.ts': `import { batch } from 'solid-js';
      export function activate() { window.__sidebarBatch = batch; return {}; }` },
  }] });
  try {
    await page.waitForFunction(() => typeof (window as unknown as BatchWindow).__sidebarBatch === 'function');
    const oldest = (await page.locator('#open-sessions .session-row').getAttribute('id'))!;
    // One row: switching to an empty filter changes visibility but not the keyed order.
    const filtered = await page.evaluate(() => {
      const row = document.querySelector<HTMLButtonElement>('#open-sessions .session-row')!;
      row.focus();
      (window as unknown as BatchWindow).__sidebarBatch(() => document.getElementById('sidebar-working')!.click());
      return { hidden: row.parentElement!.hidden, focus: document.activeElement?.id };
    });
    expect(filtered).toEqual({ hidden: true, focus: 'sidebar-working' });
    await page.locator('#sidebar-all').click();
    for (let i = 0; i < 6; i++) {
      await page.keyboard.press('ControlOrMeta+Shift+P');
      await page.locator('#palette-input').fill('new temporary session');
      await page.locator('#palette-input').press('Enter');
      await expect(page.locator('#open-sessions .session-row')).toHaveCount(i + 2);
      await expect(page.locator(visible('send'))).toBeEnabled();
    }
    // Read immediately after the outer batch. A timeout or animation frame is too late.
    const result = await page.evaluate(id => {
      const batch = (window as unknown as BatchWindow).__sidebarBatch;
      const panel = document.getElementById('sidebar-session-panel')!, list = document.getElementById('open-sessions')!;
      const row = document.getElementById(id)!, target = row.parentElement!, pin = target.querySelector<HTMLButtonElement>('.session-pin')!;
      const all = document.getElementById('sidebar-all')!;
      panel.style.maxHeight = '140px';
      panel.scrollTop = 120;
      batch(() => { pin.click(); all.click(); }); // A routine reconciliation must not swallow Pin.
      const pinned = { first: list.firstElementChild === target, scroll: panel.scrollTop };

      pin.focus({ preventScroll: true });
      // Scroll past the pin boundary: that row changes its own height on
      // unpin. Measure the first intersecting row, as captureSidebarScroll does.
      panel.scrollTop = 170;
      const top = panel.getBoundingClientRect().top;
      const anchor = [...list.children].find(node => node.getBoundingClientRect().bottom > top)!;
      const before = anchor.getBoundingClientRect().top;
      batch(() => { pin.click(); all.click(); });
      const unpinned = { last: list.lastElementChild === target, focused: document.activeElement === pin,
        displacement: anchor.getBoundingClientRect().top - before, scroll: panel.scrollTop };

      row.click();
      panel.scrollTop = 0;
      batch(() => { document.getElementById('sidebar-working')!.click(); all.click(); });
      return { pinned, unpinned, reveal: target.getBoundingClientRect().bottom - panel.getBoundingClientRect().bottom };
    }, oldest);
    expect(result.pinned).toEqual({ first: true, scroll: 0 });
    expect(result.unpinned.last).toBe(true);
    expect(result.unpinned.focused).toBe(true);
    expect(result.unpinned.scroll).toBeGreaterThan(0);
    expect(Math.abs(result.unpinned.displacement)).toBeLessThanOrEqual(2);
    expect(Math.abs(result.reveal)).toBeLessThanOrEqual(2);

    const prompt = page.locator(visible('prompt'));
    await prompt.fill('Batched Send');
    const sent = await prompt.evaluate(input => {
      (window as unknown as BatchWindow).__sidebarBatch(() => input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })));
      return { first: document.querySelector('#open-sessions .session-row')!.id, scroll: document.getElementById('sidebar-session-panel')!.scrollTop };
    });
    expect(sent).toEqual({ first: oldest, scroll: 0 });
    expect(demo.errors).toEqual([]);
  } finally { await demo.close(); }
});
