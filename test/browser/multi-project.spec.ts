import { test, expect } from '@playwright/test';
import { demoFixture, visible } from './demo-fixture';

test('forwarded launches add or select a project without starting sessions or moving rows', async ({ page }) => {
  const demo = await demoFixture(page, { 'nimrod.project-sidebar.v1': { width: 249 } }, [], undefined, undefined, { projects: ['/one/app'], home: '/one' });
  try {
    const active = page.frameLocator('iframe.project-frame:not([hidden])');
    await expect(active.locator('#workspace-bar')).toContainText('app');
    await expect(page.locator('#project-sidebar')).toBeHidden();
    await demo.launchProject('/two/app');
    const rows = page.locator('#open-projects .session-row');
    await expect(rows).toHaveCount(2);
    await expect(rows.locator('.session-row-label')).toHaveText(['app', 'app']);
    await expect(rows.locator('.session-row-text small')).toHaveText(['~/app', '/two/app']);
    await expect(rows.locator(':scope > .project-badges:first-child')).toHaveCount(2);
    await expect(page.locator('#project-resizer')).toHaveAttribute('aria-valuenow', '249');
    await expect(rows.nth(1)).toHaveAttribute('aria-current', 'true');
    await demo.launchProject('/one/app');
    await expect(rows.first()).toHaveAttribute('aria-current', 'true');
    await expect(rows.first()).toHaveAttribute('title', '/one/app');
    await expect(page.locator('iframe.project-frame')).toHaveCount(2);
    expect(demo.calls.filter(c => c.command === 'start_pi')).toHaveLength(0);
    expect(demo.errors).toEqual([]);
  } finally { await demo.close(); }
});

test('the guest command palette dims the Project sidebar without hiding it or letting it intercept clicks', async ({ page }) => {
  const demo = await demoFixture(page, {}, [], undefined, undefined, { projects: ['/alpha', '/beta'] });
  try {
    const frame = page.locator('iframe.project-frame:not([hidden]):not([inert])');
    const guest = frame.contentFrame();
    const sidebar = page.locator('#project-sidebar');
    const row = sidebar.locator('.session-row').first();
    await expect(frame).toBeVisible();
    await expect(row).toBeVisible();
    // A visible DOM node can still be obscured by an opaque guest canvas.
    // Sample the row's left padding, outside the centered dialog.
    await row.evaluate(el => { el.style.background = 'rgb(255, 0, 255)'; });
    await guest.locator('#workspace-bar').click();
    await page.keyboard.press('ControlOrMeta+Shift+p');
    await expect(guest.locator('#palette-input')).toBeFocused();
    await expect(sidebar).toBeVisible();
    await expect(sidebar).toHaveAttribute('inert', '');
    await expect(page.locator('#project-resizer')).toHaveAttribute('inert', '');
    const rect = (await row.boundingBox())!;
    const clip = { x: Math.floor(rect.x + 3), y: Math.floor(rect.y + rect.height / 2), width: 1, height: 1 };
    const png = await page.screenshot({ clip, scale: 'css', animations: 'disabled' });
    const [red, green, blue] = await page.evaluate(async source => {
      const image = new Image(); image.src = 'data:image/png;base64,' + source; await image.decode();
      const context = document.createElement('canvas').getContext('2d')!;
      context.drawImage(image, 0, 0);
      return [...context.getImageData(0, 0, 1, 1).data];
    }, png.toString('base64'));
    expect(Math.min(red, blue)).toBeGreaterThan(green + 60);
    expect(red).toBeLessThan(255);
    await page.keyboard.press('Escape');
    await expect(sidebar).not.toHaveAttribute('inert', '');
    await sidebar.locator('.session-row').nth(1).click();
    await expect(guest.locator('#workspace-bar')).toContainText('beta');
    expect(demo.errors).toEqual([]);
  } finally { await demo.close(); }
});

test('shared shell hydrates on demand and parks independent live project views', async ({ page }) => {
  const demo = await demoFixture(page, {}, [], undefined, undefined, { projects: [process.cwd(), '/fixture/beta', '/fixture/gamma'], enforceCsp: true });
  try {
    const active = page.frameLocator('iframe.project-frame:not([hidden])');
    const rows = page.locator('#open-projects .session-row');
    await expect(rows).toHaveCount(3);
    await expect(page.locator('#project-problem')).toBeHidden();
    expect(demo.errors).toEqual([]);
    await expect(page.locator('iframe')).toHaveCount(1);
    expect(demo.calls.filter(c => c.command === 'start_pi')).toHaveLength(0);
    await expect(page.locator('#project-feedback')).toBeHidden();
    await rows.first().focus(); await page.keyboard.press('ControlOrMeta+Shift+n');
    const prompt = active.locator(visible('prompt'));
    await expect(prompt).toBeEnabled();
    await prompt.fill('keep my draft');
    await rows.nth(1).click();
    await expect(page.locator('#open-projects [aria-current=true]')).toHaveText(/beta/);
    await expect(page.locator('iframe')).toHaveCount(2);
    expect(demo.calls.filter(c => c.command === 'start_pi')).toHaveLength(1);
    await expect(page.locator('#project-feedback')).toBeHidden();
    expect(demo.calls.filter(c => c.command === 'stop_pi').map(c => c.args.projectOwner)).toEqual(['project-0', 'project-1']);
    await rows.nth(1).focus(); await page.keyboard.press('ControlOrMeta+Shift+t');
    await expect(page.locator('#command-palette')).toBeVisible();
    await page.keyboard.press('Enter');
    await expect(prompt).toHaveValue('keep my draft');
    await page.keyboard.press('ControlOrMeta+Alt+]');
    await expect(page.locator('#open-projects [aria-current=true]')).toHaveText(/beta/);
    await rows.nth(1).focus(); await page.keyboard.press('ControlOrMeta+Shift+w');
    await expect(rows).toHaveCount(2);
    await rows.first().click();
    await expect(prompt).toHaveValue('keep my draft');
    expect(demo.errors).toEqual([]);
  } finally { await demo.close(); }
});

test('project ordering, sidebar resize, independent collapse and return to a single project', async ({ page }) => {
  const demo = await demoFixture(page, {}, [], undefined, undefined, { projects: ['/a/alpha', '/b/beta', '/c/gamma'] });
  try {
    const active = page.frameLocator('iframe.project-frame:not([hidden])');
    const rows = page.locator('#open-projects .session-row');
    const sidebar = page.locator('#project-sidebar');
    const handle = page.locator('#project-resizer');
    await expect(rows).toHaveCount(3);
    await handle.press('ArrowRight');
    await expect(handle).toHaveAttribute('aria-valuenow', '230');
    await rows.nth(2).dragTo(rows.nth(0), { targetPosition: { x: 12, y: 3 } });
    await expect(rows.first()).toHaveText(/gamma/);
    await rows.first().click();
    await expect(page.locator('#open-projects [aria-current=true]')).toHaveText(/gamma/);
    await expect(handle).toHaveAttribute('aria-valuenow', '230');
    await handle.press('ControlOrMeta+Shift+b');
    await expect(sidebar).toBeHidden();
    await expect(active.locator('#session-sidebar')).toBeVisible();
    await page.keyboard.press('ControlOrMeta+Shift+b');
    await expect(sidebar).toBeVisible();
    await rows.nth(1).click({ button: 'right' });
    await page.locator('#project-menu').getByText('Close project', { exact: true }).click();
    await expect(rows).toHaveCount(2);
    await rows.first().press('ControlOrMeta+Shift+w');
    await expect(sidebar).toBeHidden();
    await expect(active.locator('#workspace-bar')).toContainText('beta');
    expect(demo.errors).toEqual([]);
  } finally { await demo.close(); }
});

test('five project runtimes stream independently; project filters do not change session filters', async ({ page }) => {
  const projects = ['alpha', 'beta', 'gamma', 'delta', 'epsilon'].map(name => '/fixture/' + name);
  const demo = await demoFixture(page, {}, [], undefined, undefined, { projects, enforceCsp: true });
  try {
    const active = page.frameLocator('iframe.project-frame:not([hidden])');
    const rows = page.locator('#open-projects .session-row');
    const prompt = active.locator(visible('prompt'));
    for (const [index, cwd] of projects.entries()) {
      if (index) await rows.nth(index).click();
      await expect(page.locator('#open-projects [aria-current=true]')).toHaveAttribute('title', cwd);
      await expect(page.locator('#project-feedback')).toBeHidden();
      await rows.nth(index).focus();
      await page.keyboard.press('ControlOrMeta+Shift+n');
      await expect(prompt).toBeEnabled();
    }
    expect(demo.children.size).toBe(5);
    for (const [i, cwd] of projects.entries()) {
      await rows.nth(i).click();
      await expect(page.locator('#open-projects [aria-current=true]')).toHaveAttribute('title', cwd);
      await prompt.fill('offline ' + cwd);
      await prompt.press('Enter');
      await expect(rows.nth(i).locator('[data-state=working]')).toBeVisible();
    }
    await expect(page.locator('#project-working')).toContainText('5');
    await rows.first().click({ button: 'right' });
    await page.locator('#project-menu').getByText('Close other projects', { exact: true }).click();
    await expect(page.locator('#host-dialog')).toContainText('4 sessions across 4 projects');
    await page.locator('#host-dialog [value=cancel]').click();
    await expect(rows).toHaveCount(5);
    await expect(page.locator('#project-unread')).toContainText('4', { timeout: 12000 });
    await page.locator('#project-unread').click();
    await expect(page.locator('#open-projects .session-row:visible')).toHaveCount(4);
    await rows.first().click();
    await expect(active.locator('#sidebar-all')).toHaveAttribute('aria-selected', 'true');
    await expect(active.locator(visible('transcript-viewport'))).toContainText('offline /fixture/alpha');
    await expect(page.locator('#project-unread')).toContainText('3');
    expect(demo.calls.filter(c => c.command === 'start_pi')).toHaveLength(5);
    expect(demo.errors).toEqual([]);
  } finally { await demo.close(); }
});
