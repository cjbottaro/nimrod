import { expect, test } from '@playwright/test';
import type { Discovery } from '../../src/extension-activation';
import { demoFixture } from './demo-fixture';

const extension = (slot: string, name: string): Discovery => ({
  slot, fingerprint: slot + '-v1', trusted: false, manifest: { version: 1, id: slot, name },
  source: 'export function activate() { return {}; }',
});

test('startup remembers only clicked extension decisions, including after an edit', async ({ page }) => {
  const extensions = [extension('alpha', 'Alpha'), extension('beta', 'Beta'), extension('gamma', 'Gamma')];
  const demo = await demoFixture(page, {}, [], undefined, undefined, { extensions });
  try {
    const modal = page.getByRole('dialog', { name: 'Review extensions' });
    await expect(modal).toBeVisible();
    const heading = modal.getByRole('heading', { name: 'Review extensions' });
    await expect(heading).toBeFocused();
    await expect(heading).toHaveCSS('outline-style', 'none');
    await modal.getByRole('button', { name: 'Approve Alpha' }).click();
    await modal.getByRole('button', { name: 'Deny Beta' }).click();
    await page.keyboard.press('Escape');
    await expect(modal).toBeHidden();
    await expect.poll(() => extensions.map(item => [item.trusted, !!item.denied])).toEqual([[true, false], [false, true], [false, false]]);
    expect(demo.calls.filter(call => call.command === 'trust_project_extension').map(call => call.args.slot)).toEqual(['alpha', 'beta']);
  } finally { await demo.close(); }

  extensions[0].fingerprint = 'alpha-v2';
  extensions[1].fingerprint = 'beta-v2';
  const reopened = await page.context().newPage();
  const second = await demoFixture(reopened, {}, [], undefined, undefined, { extensions });
  try {
    const modal = reopened.getByRole('dialog', { name: 'Review extensions' });
    await expect(modal).toBeVisible();
    await expect(modal.getByRole('button', { name: 'Approve Alpha' })).toHaveCount(0);
    await expect(modal.getByRole('button', { name: 'Approve Beta' })).toHaveCount(0);
    await modal.getByRole('button', { name: 'Deny Gamma' }).click();
    await expect(modal).toBeHidden();
  } finally { await second.close(); await reopened.close(); }
});
