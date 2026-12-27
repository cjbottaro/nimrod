import { test, expect } from '@playwright/test';
import { demoFixture, visible } from './demo-fixture';

test('shared shell hydrates on demand and parks independent live project views', async ({ page }) => {
  const demo = await demoFixture(page, {}, [], undefined, undefined, { projects: [process.cwd(), '/fixture/beta', '/fixture/gamma'], enforceCsp: true });
  try {
    const active = page.frameLocator('iframe.project-frame:not([hidden])');
    const rows = active.locator('#open-projects .session-row');
    await expect(rows).toHaveCount(3);
    expect(demo.errors).toEqual([]);
    await expect(page.locator('iframe')).toHaveCount(1);
    expect(demo.calls.filter(c => c.command === 'start_pi')).toHaveLength(0);
    await rows.first().focus(); await page.keyboard.press('Control+Shift+n');
    const prompt = active.locator(visible('prompt'));
    await expect(prompt).toBeEnabled();
    await prompt.fill('keep my draft');
    await rows.nth(1).click();
    await expect(active.locator('#open-projects [aria-current=true]')).toHaveText(/beta/);
    await expect(page.locator('iframe')).toHaveCount(2);
    expect(demo.calls.filter(c => c.command === 'start_pi')).toHaveLength(1);
    expect(demo.calls.filter(c => c.command === 'stop_pi').map(c => c.args.projectOwner)).toEqual(['project-0', 'project-1']);
    await rows.nth(1).focus(); await page.keyboard.press('Control+Shift+t');
    await expect(active.locator('#command-palette')).toBeVisible();
    await page.keyboard.press('Enter');
    await expect(prompt).toHaveValue('keep my draft');
    await page.keyboard.press('Control+Alt+]');
    await expect(active.locator('#open-projects [aria-current=true]')).toHaveText(/beta/);
    await rows.nth(1).focus(); await page.keyboard.press('Control+Shift+w');
    await expect(rows).toHaveCount(2);
    await rows.first().click();
    await expect(prompt).toHaveValue('keep my draft');
    expect(demo.errors).toEqual([]);
  } finally { await demo.close(); }
});
