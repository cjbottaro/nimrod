import { expect, test } from '@playwright/test';
import { demoFixture, visible } from './demo-fixture';

test('Transcript selection never blurs the draft, whether copied or not', async ({ page }) => {
  const demo = await demoFixture(page);
  try {
    await demo.turn(1);
    const prompt = page.locator(visible('prompt'));
    await prompt.fill('Keep draft');
    await prompt.evaluate((node: HTMLTextAreaElement) => {
      node.setSelectionRange(4, 4);
      node.addEventListener('blur', () => { node.dataset.blurred = 'true'; }, { once: true });
    });
    const text = page.locator(visible('messages')).getByText('Offline fixture message 1', { exact: true });
    await text.scrollIntoViewIfNeeded();
    const word = await text.evaluate(node => {
      const range = document.createRange();
      range.setStart(node.firstChild!, 0); range.setEnd(node.firstChild!, 7);
      const { left, right, top, height } = range.getBoundingClientRect();
      return { left, right, y: top + height / 2 };
    });
    await page.mouse.move(word.left + 1, word.y);
    await page.mouse.down();
    await expect(prompt).toBeFocused();
    await page.mouse.move(word.right - 1, word.y, { steps: 6 });
    const selectedText = () => page.evaluate(() => document.getSelection()?.toString().trim() ?? '');
    await expect.poll(selectedText).toBe('Offline');
    const caret = page.locator('.composer-retained-caret > span');
    await expect(caret).toBeVisible();
    await expect(prompt).toBeFocused();
    await page.mouse.up();
    await expect(prompt).toBeFocused();
    await page.keyboard.type(' my');
    await expect(prompt).toHaveValue('Keep my draft');
    await expect(caret).toHaveCount(0);

    await page.mouse.dblclick((word.left + word.right) / 2, word.y);
    const selected = await page.evaluate(() => document.getSelection()?.toString() ?? '');
    expect(selected.trim()).toBe('Offline');
    await expect(prompt).toBeFocused();
    await text.evaluate(node => {
      document.addEventListener('copy', () => {
        (node as HTMLElement).dataset.copiedSelection = document.getSelection()?.toString();
      }, { once: true });
    });
    await page.keyboard.press('ControlOrMeta+C');
    await expect(text).toHaveAttribute('data-copied-selection', selected);
    await expect(prompt).toBeFocused();
    await expect(caret).toBeVisible();
    await page.keyboard.type(' own');
    await expect(prompt).toHaveValue('Keep my own draft');
    expect(await prompt.getAttribute('data-blurred')).toBeNull();
    expect(demo.errors).toEqual([]);
  } finally { await demo.close(); }
});

test('Status area pickers restore the Composer; nested dialogs return to their parent first', async ({ page }) => {
  const demo = await demoFixture(page);
  try {
    const prompt = page.locator(visible('prompt'));
    await prompt.fill('Keep draft');
    const picker = page.locator('#command-palette');
    for (const control of ['model', 'thinking']) {
      await page.locator(`.session-view:not([hidden]) button[data-control-id="${control}"]`).click();
      await expect(picker).toBeVisible();
      await expect(picker.locator('#palette-input')).toBeFocused();
      await page.keyboard.press('Escape');
      await expect(picker).toBeHidden();
      await expect(prompt).toBeFocused();
    }
    await page.keyboard.press('ControlOrMeta+Shift+,');
    const settings = page.locator('#settings-page');
    await expect(settings).toBeVisible();
    const theme = settings.locator('#theme-picker');
    await theme.press('Enter');
    await expect(picker).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(picker).toBeHidden();
    await expect(theme).toBeFocused();
    await settings.locator('#settings-back').click();
    await expect(prompt).toBeFocused();
    await expect(prompt).toHaveValue('Keep draft');
    expect(demo.errors).toEqual([]);
  } finally { await demo.close(); }
});
