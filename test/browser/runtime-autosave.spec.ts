import { expect, test } from '@playwright/test';
import { parse } from 'jsonc-parser';
import { demoFixture } from './demo-fixture';

for (const global of [false, true]) test(`Runtime auto-saves only edited fields (${global ? 'global' : 'project'})`, async ({ page }) => {
  const fixture = await demoFixture(page);
  try {
    const settings = global ? await fixture.settingsWindow() : page;
    if (!global) await settings.locator('#open-settings').click();
    await settings.locator('#settings-category-runtime').click();
    await expect(settings.locator('#save-runtime')).toHaveCount(0);
    await settings.locator('#pi-path').fill('/edited/pi');
    const command = global ? 'preferences_settings' : 'project_preferences_settings';
    const writes = () => fixture.calls.filter(call => call.command === command);
    const before = writes().length;
    await settings.locator('#pi-path').press('Tab');
    await expect.poll(() => writes().length).toBe(before + 1);
    await expect(settings.locator('#runtime-status')).toContainText('Saved.');
    const base = parse(String(writes().at(-1)!.args.expected));
    const persisted = () => parse(String(writes().at(-1)!.args.text));
    expect(persisted()).toEqual({ ...base, 'runtime.piPath': '/edited/pi' });
    for (const key of ['runtime.nodePath', 'runtime.copilotPath', 'runtime.codexPath', 'runtime.claudePath']) {
      expect(persisted()[key]).toBeUndefined();
    }

    // Blank project fields inherit. A nonblank overlong value exercises the
    // same field-local validation path without turning inheritance into an error.
    const invalidNode = global ? '' : 'x'.repeat(4097);
    await settings.locator('#node-path').fill(invalidNode);
    await settings.locator('#codex-path').fill('/edited/codex');
    await expect(settings.locator('#application-notices')).toContainText('non-empty');
    expect(writes()).toHaveLength(before + 1);
    await settings.locator('#codex-path').press('Enter');
    await expect.poll(() => writes().length).toBe(before + 2);
    expect(persisted()).toEqual({ ...base, 'runtime.piPath': '/edited/pi', 'runtime.codexPath': '/edited/codex' });
    await expect(settings.locator('#node-path')).toHaveValue(invalidNode);
    await expect(settings.locator('#application-notices')).toContainText('non-empty');

    if (!global) {
      await settings.locator('#pi-path').fill('');
      await settings.locator('#pi-path').press('Enter');
      await expect.poll(() => writes().length).toBe(before + 3);
      expect(persisted()).toEqual({ ...base, 'runtime.codexPath': '/edited/codex' });
      expect(persisted()['runtime.piPath']).toBeUndefined();
      await expect(settings.locator('#pi-path')).toHaveValue('');
      await expect(settings.locator('#pi-path')).toHaveAttribute('placeholder', 'pi');
      await expect(settings.locator('#application-notices')).toContainText('non-empty');
    }
    expect(fixture.errors).toEqual([]);
  } finally { await fixture.close(); }
});
