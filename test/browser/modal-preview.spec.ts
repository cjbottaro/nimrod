import { expect, test } from '@playwright/test';
import { demoFixture } from './demo-fixture';

for (const [style, dismissal] of [['subtle', 'button'], ['subtle', 'Escape'], ['hologram', 'button'], ['hologram', 'Escape'], ['pixel', 'button'], ['pixel', 'Escape']] as const) {
  test(`${style} preview native ${dismissal} dismissal shows an exit after trusted user input`, async ({ page }) => {
    const fixture = await demoFixture(page);
    try {
      await fixture.editPreferences(JSON.stringify({ 'appearance.modalAnimation': style, 'appearance.modalAnimationDuration': 1200, 'appearance.modalScanSpeed': 100 }));
      const settings = await fixture.settingsWindow();
      await settings.emulateMedia({ reducedMotion: 'no-preference' });
      const launch = settings.getByRole('button', { name: 'Preview animation', exact: true });
      const preview = settings.locator('#modal-animation-preview-dialog');
      // On WebKit a pointer click needn't focus a button; restore the actual
      // keyboard launcher, not whichever Settings control was focused before.
      await launch.press('Enter');
      await expect(preview).toHaveAttribute('open', '');
      await preview.evaluate(async (dialog, style) => {
        const nextFrame = () => new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
        if (style !== 'subtle') {
          // Finish opening for these native dismissal cases. Partial reversal
          // is covered separately; an unrevealed scan may correctly have no exit.
          await nextFrame();
          const layers = [...document.querySelectorAll('[data-modal-motion=enter]')];
          [...dialog.getAnimations(), ...layers.flatMap(layer => layer.getAnimations({ subtree: true }))]
            .forEach(animation => animation.finish());
        }
        dialog.addEventListener('close', () => {
          // Observe the exit at its first frame, not after Playwright/IPC latency.
          const holdExit = () => document.querySelector('[data-modal-motion=exit]')?.getAnimations({ subtree: true }).forEach(animation => {
            animation.pause(); animation.currentTime = 0;
          });
          if (style === 'subtle') holdExit(); else requestAnimationFrame(holdExit);
        }, { once: true });
      }, style);
      // Use trusted Playwright input, not element.click() inside page.evaluate:
      // native dispatch can checkpoint microtasks before the dialog default.
      if (dismissal === 'button') await preview.getByRole('button', { name: 'Close', exact: true }).click();
      else await settings.keyboard.press('Escape');
      await expect(preview).not.toHaveAttribute('open');
      await expect(launch).toBeFocused();
      await expect(settings.locator('#settings-page')).toHaveAttribute('open', '');
      const layer = settings.locator('[data-modal-motion=exit]');
      await expect(layer).toHaveCount(1);
      expect(await layer.evaluate(node => ({ inert: (node as HTMLElement).inert, hidden: node.getAttribute('aria-hidden'), pointer: getComputedStyle(node).pointerEvents })))
        .toEqual({ inert: true, hidden: 'true', pointer: 'none' });
      await launch.press('Enter');
      await expect(layer).toHaveCount(0);
      await expect(preview).toHaveAttribute('open', '');
      expect(fixture.errors).toEqual([]);
    } finally { await fixture.close(); }
  });
}
