import { expect, test, type Page } from '@playwright/test';
import { demoFixture, visible } from './demo-fixture';

const widthKey = 'nimrod.settings.sidebar.width';
const sessionKey = `nimrod.sidebar.width:${process.cwd()}`;
const sidebarWidth = (page: Page) => page.locator('#settings-sidebar').evaluate(node => (node as HTMLElement).offsetWidth);
async function drag(page: Page, delta: number, release = true) {
  const bounds = (await page.locator('#settings-resizer').boundingBox())!;
  const x = bounds.x + bounds.width / 2, y = bounds.y + 60;
  await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x + delta, y, { steps: 6 });
  if (release) await page.mouse.up();
}

for (const width of [1440, 800, 480]) {
  test(`Settings categories have fluid panes and scrolling gutters at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 520 });
    const fixture = await demoFixture(page);
    try {
      const settingsPage = await fixture.settingsWindow();
      await settingsPage.setViewportSize({ width, height: 520 });
      await expect(settingsPage.locator('#settings-panel-appearance')).toBeVisible();
      await expect(settingsPage.locator('#settings-panel-runtime')).toBeHidden();
      await settingsPage.locator('#settings-category-keybindings').click();
      const body = settingsPage.locator('#keybindings-section');
      const headerBounds = await settingsPage.locator('.settings-header').boundingBox();
      const sidebarBounds = (await settingsPage.locator('#settings-sidebar').boundingBox())!;
      const bounds = (await body.boundingBox())!;
      expect(Math.abs(bounds.x - sidebarBounds.x - sidebarBounds.width)).toBeLessThanOrEqual(1);
      const pageBounds = (await settingsPage.locator('#settings-page').boundingBox())!;
      expect(Math.abs(bounds.x + bounds.width - pageBounds.width)).toBeLessThanOrEqual(1);
      expect(await settingsPage.locator('#settings-page').evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
      const geometry = await body.evaluate(element => ({
        left: getComputedStyle(element).paddingLeft, right: getComputedStyle(element).paddingRight,
        client: element.clientWidth, scroll: element.scrollWidth, overflows: element.scrollHeight > element.clientHeight,
        containerWidth: element.parentElement!.clientWidth,
      }));
      const gutter = geometry.containerWidth <= 560 ? '16px' : '28px';
      expect(geometry.left).toBe(gutter); expect(geometry.right).toBe(gutter);
      expect(geometry.scroll).toBeLessThanOrEqual(geometry.client); expect(geometry.overflows).toBe(true);
      for (const x of [bounds.x + 8, bounds.x + bounds.width - 8]) {
        await body.evaluate(element => { element.scrollTop = 0; });
        await settingsPage.mouse.move(x, bounds.y + 80); await settingsPage.mouse.wheel(0, 240);
        await expect.poll(() => body.evaluate(element => element.scrollTop)).toBeGreaterThan(0);
        expect(await settingsPage.locator('.settings-header').boundingBox()).toEqual(headerBounds);
        expect(await settingsPage.locator('#settings-sidebar').boundingBox()).toEqual(sidebarBounds);
      }
      const scroll = await body.evaluate(node => node.scrollTop);
      await settingsPage.locator('#settings-category-runtime').click(); await settingsPage.locator('#pi-path').fill('/unsaved/pi');
      await settingsPage.locator('#settings-category-keybindings').click();
      expect(await body.evaluate(node => node.scrollTop)).toBe(scroll);
      await settingsPage.locator('#keybinding-search').fill('effort');
      await settingsPage.locator('#settings-category-runtime').click(); await expect(settingsPage.locator('#pi-path')).toHaveValue('/unsaved/pi');
      await settingsPage.locator('#settings-category-appearance').click(); await settingsPage.locator('#settings-category-runtime').click();
      await expect(settingsPage.locator('#settings-panel-runtime')).toBeVisible();
      await settingsPage.locator('#settings-category-keybindings').click(); await expect(settingsPage.locator('#keybinding-search')).toHaveValue('effort');
      await settingsPage.locator('#settings-category-keybindings').focus(); await settingsPage.keyboard.press('Home');
      await expect(settingsPage.locator('#settings-category-appearance')).toBeFocused();
      await settingsPage.keyboard.press('ArrowUp'); await expect(settingsPage.locator('#settings-panel-runtime')).toBeVisible();
      // Escape closes the native-window substitute on keydown. WebKit's
      // protocol can report closure before Playwright delivers the close event.
      await Promise.all([
        settingsPage.waitForEvent('close'),
        settingsPage.keyboard.down('Escape').catch(error => {
          if (!/Protocol error \(Input\.dispatchKeyEvent\): Page closed|Target page, context or browser has been closed/.test(String(error))) throw error;
        }),
      ]);
      expect(settingsPage.isClosed()).toBe(true);
      expect(fixture.errors).toEqual([]);
    } finally { await fixture.close(); }
  });
}

test('Settings shares zoom-aware resize mechanics with independent persisted width and modal cancellation', async ({ page, context }) => {
  await page.setViewportSize({ width: 1200, height: 800 });
  const fixture = await demoFixture(page, { [sessionKey]: 340, [widthKey]: 220 });
  try {
    await fixture.turn(1); await page.locator(visible('prompt')).fill('Keep my draft');
    const panel = await page.locator('.session-view').getAttribute('id');
    await page.locator('#open-settings').click(); await page.locator('#settings-category-runtime').click();
    await page.locator('#pi-path').fill('/dirty/pi');
    await drag(page, 100); // fixture zoom 125%: 100 physical pixels = 80 layout pixels
    await expect.poll(() => sidebarWidth(page)).toBe(300);
    await expect.poll(() => fixture.state()[widthKey]).toBe(300);
    await expect(page.locator('#pi-path')).toBeFocused(); await expect(page.locator('#pi-path')).toHaveValue('/dirty/pi');
    expect(fixture.state()[sessionKey]).toBe(340);
    await drag(page, -75, false); await page.keyboard.press('Escape'); await page.mouse.up();
    await expect(page.locator('#settings-page')).toBeVisible(); await expect.poll(() => sidebarWidth(page)).toBe(300);
    expect(fixture.state()[widthKey]).toBe(300);
    await page.setViewportSize({ width: 480, height: 700 }); await expect.poll(() => sidebarWidth(page)).toBeLessThan(300);
    expect(fixture.state()[widthKey]).toBe(300);
    await page.setViewportSize({ width: 1200, height: 800 }); await expect.poll(() => sidebarWidth(page)).toBe(300);
    const handle = page.locator('#settings-resizer');
    await handle.focus(); await handle.press('ArrowRight'); await expect.poll(() => fixture.state()[widthKey]).toBe(310);
    await handle.press('Shift+ArrowLeft'); await expect.poll(() => fixture.state()[widthKey]).toBe(260);
    await handle.press('Home'); await expect.poll(() => sidebarWidth(page)).toBe(160);
    await handle.press('End'); await expect.poll(() => sidebarWidth(page)).toBe(360);
    await handle.dblclick(); await expect.poll(() => fixture.state()[widthKey]).toBe(null); await expect.poll(() => sidebarWidth(page)).toBe(220);
    const settingsPage = await fixture.settingsWindow('keybindings');
    const globalHandle = settingsPage.locator('#settings-resizer');
    await settingsPage.locator('.keybinding-row[data-action="sidebar"]').getByRole('button', { name: /^Add/ }).click();
    await globalHandle.evaluate(node => node.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true })));
    expect(fixture.state()[widthKey]).toBe(null);
    await settingsPage.keyboard.press('Escape');
    // Settings stays visible behind the recorder. Its asynchronous close
    // restores search focus; only then can the resizer own the next key.
    await expect(settingsPage.locator('#keybinding-recorder')).toBeHidden();
    await expect(settingsPage.locator('#keybinding-search')).toBeFocused();
    await expect(settingsPage.locator('#settings-page')).toBeVisible();
    await globalHandle.focus(); await globalHandle.press('ArrowRight'); await expect.poll(() => fixture.state()[widthKey]).toBe(230);
    await expect.poll(() => sidebarWidth(page)).toBe(230);
    await settingsPage.locator('#settings-back').click(); await page.bringToFront();
    const reopened = await context.newPage(); await reopened.setViewportSize({ width: 1200, height: 800 });
    const restored = await demoFixture(reopened, fixture.state());
    try {
      await reopened.locator('#open-settings').click(); await expect.poll(() => sidebarWidth(reopened)).toBe(230);
      await expect.poll(() => reopened.locator('#session-sidebar').evaluate(node => (node as HTMLElement).offsetWidth)).toBe(340);
      expect(restored.errors).toEqual([]);
    } finally { await restored.close(); await reopened.close(); }
    await page.locator('#settings-back').click(); await expect(page.locator(visible('prompt'))).toHaveValue('Keep my draft');
    expect(await page.locator('.session-view').getAttribute('id')).toBe(panel);
    expect(fixture.children.size).toBe(1); expect(fixture.errors).toEqual([]);
  } finally { await fixture.close(); }
});
