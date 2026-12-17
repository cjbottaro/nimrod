import { expect, test } from '@playwright/test';
import { chooseSetting, demoFixture, visible } from './demo-fixture';

test('modal style options, duration retention, preview and cross-window synchronization', async ({ page }) => {
  const fixture = await demoFixture(page);
  try {
    await page.locator('#open-settings').click();
    const projectSettings = page.locator('#settings-page');
    await expect(projectSettings).toHaveAttribute('open', '');
    await expect(projectSettings.locator('#settings-modal-animation')).toBeHidden();
    const [settings] = await Promise.all([
      page.context().waitForEvent('page'),
      projectSettings.getByRole('button', { name: 'Global Settings…', exact: true }).click(),
    ]);
    await expect(settings.locator('#settings-page')).toHaveAttribute('open', '');
    await expect(settings.locator('#settings-scope-description')).toContainText('Global defaults for all projects');
    await expect(settings.locator('#settings-modal-animation')).toBeVisible();
    const style = settings.locator('#modal-animation-style');
    const duration = settings.locator('#modal-animation-duration');
    await expect(style).toHaveAttribute('value', 'subtle');
    await expect(duration).toHaveValue('500');
    await expect(settings.locator('#modal-animation-hint')).toContainText('Default duration: 500 ms');
    await chooseSetting(settings, 'modal-animation-style', 'crt');
    await expect(duration).toHaveValue('500');
    await expect(duration).toHaveAttribute('step', '50');
    await expect(settings.locator('#modal-animation-value-label')).toHaveText('Scan speed (pixels/second)');
    await expect(settings.locator('#modal-animation-hint')).toContainText('Default scan speed: 500 px/s');
    await expect(page.locator('html')).toHaveCSS('--modal-scan-speed', '500');
    await chooseSetting(settings, 'modal-animation-style', 'subtle');
    await expect(duration).toHaveValue('500');
    await expect(duration).toHaveAttribute('type', 'range');
    await expect(duration).toHaveAttribute('min', '100');
    await expect(duration).toHaveAttribute('max', '1500');
    await expect(duration).toHaveAttribute('step', '10');
    const durationValue = settings.locator('#modal-animation-duration-value');
    await duration.focus(); await duration.press('Home');
    await expect(durationValue).toHaveText('100 ms');
    await expect(page.locator('html')).toHaveCSS('--modal-enter-duration', '100ms');
    await expect(duration).toBeFocused();
    await duration.press('End');
    await expect(durationValue).toHaveText('1500 ms');
    await expect(page.locator('html')).toHaveCSS('--modal-enter-duration', '1500ms');
    await duration.press('ArrowLeft');
    await expect(durationValue).toHaveText('1490 ms');
    await expect(page.locator('html')).toHaveCSS('--modal-enter-duration', '1490ms');
    const writes = fixture.calls.filter(call => call.command === 'preferences_settings').length;
    await duration.evaluate((input: HTMLInputElement) => { input.value = '1200'; input.dispatchEvent(new Event('input', { bubbles: true })); });
    await expect(durationValue).toHaveText('1200 ms');
    expect(fixture.calls.filter(call => call.command === 'preferences_settings')).toHaveLength(writes); // No per-frame saves.
    await duration.dispatchEvent('change');
    await expect(page.locator('html')).toHaveCSS('--modal-enter-duration', '1200ms');
    await expect(page.locator('html')).toHaveCSS('--modal-exit-duration', '900ms');
    await chooseSetting(settings, 'modal-animation-style', 'none');
    await expect(settings.locator('#modal-animation-options')).toBeHidden();
    await expect(page.locator('html')).toHaveCSS('--modal-enter-duration', '0ms');
    await chooseSetting(settings, 'modal-animation-style', 'crt');
    await expect(duration).toHaveValue('500');
    await expect(settings.locator('#modal-animation-hint')).toContainText('CRT powering on');
    await expect(page.locator('html')).toHaveAttribute('data-modal-animation', 'crt');
    await duration.evaluate((input: HTMLInputElement) => { input.value = '750'; input.dispatchEvent(new Event('input', { bubbles: true })); input.dispatchEvent(new Event('change', { bubbles: true })); });
    await expect(durationValue).toHaveText('750 px/s');
    await expect(page.locator('html')).toHaveCSS('--modal-scan-speed', '750');
    await chooseSetting(settings, 'modal-animation-style', 'hologram');
    await expect(duration).toHaveValue('750');
    await chooseSetting(settings, 'modal-animation-style', 'subtle');
    await expect(duration).toHaveValue('1200');
    // Keyboard activation makes the launcher the native focus-restoration target.
    await settings.getByRole('button', { name: 'Preview animation', exact: true }).press('Enter');
    const preview = settings.locator('#modal-animation-preview-dialog');
    await expect(preview).toHaveAttribute('open', '');
    await expect(preview.getByRole('button', { name: 'Close', exact: true })).toBeFocused();
    await settings.keyboard.press('Escape');
    await expect(preview).not.toHaveAttribute('open');
    await expect(settings.locator('#modal-animation-preview')).toBeFocused();
    await expect(settings.locator('#settings-page')).toHaveAttribute('open', '');
    expect(fixture.errors).toEqual([]);
  } finally { await fixture.close(); }
});

test('entrance accepts input immediately, dismissal restores focus, and reduced motion wins', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const fixture = await demoFixture(page);
  try {
    await fixture.editPreferences('{"appearance.modalAnimationDuration":1200}');
    const prompt = page.locator(visible('prompt'));
    await prompt.fill('Keep my draft');
    await prompt.focus();
    // Use an otherwise idle shared shell, without issuing a harness request.
    const enter = await page.locator('#host-dialog').evaluate((dialog: HTMLDialogElement) => {
      dialog.showModal();
      const animation = dialog.getAnimations().find(item => item instanceof CSSAnimation && item.animationName === 'modal-subtle-enter')!;
      animation.pause(); animation.currentTime = 600;
      const field = dialog.querySelector('textarea')!;
      field.hidden = false; field.focus(); field.value = 'Typing during entrance';
      return { duration: animation.effect!.getTiming().duration, transform: getComputedStyle(dialog).transform, focused: document.activeElement === field };
    });
    expect(enter.duration).toBe(1200); expect(enter.transform).not.toBe('none'); expect(enter.focused).toBe(true);
    const closed = await page.locator('#host-dialog').evaluate((dialog: HTMLDialogElement) => {
      dialog.close();
      return { open: dialog.open, focused: document.activeElement?.getAttribute('data-pi-id') };
    });
    expect(closed.open).toBe(false); expect(closed.focused).toBe('prompt');
    await expect(prompt).toHaveValue('Keep my draft');
    for (const mode of ['none', 'reduced'] as const) {
      if (mode === 'none') await fixture.editPreferences('{"appearance.modalAnimation":"none"}');
      else {
        await fixture.editPreferences('{"appearance.modalAnimationDuration":1200}');
        await page.emulateMedia({ reducedMotion: 'reduce' });
      }
      const result = await page.locator('#host-dialog').evaluate((dialog: HTMLDialogElement) => {
        dialog.showModal();
        const result = { duration: getComputedStyle(dialog).animationDuration, transform: getComputedStyle(dialog).transform };
        dialog.close(); return result;
      });
      expect(result).toEqual({ duration: '0s', transform: 'none' });
    }
    expect(fixture.errors).toEqual([]);
  } finally { await fixture.close(); }
});
