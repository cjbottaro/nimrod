import { test, expect } from '@playwright/test';
import { demoFixture, visible } from './demo-fixture';
import { parseCustomizationMessage } from '../../src/customization-message';

test('Customize Nimrod previews installed guidance, preserves the draft and sends one disclosed ordinary user turn', async ({ page }) => {
  const f = await demoFixture(page);
  try {
    // The fixture already connected an eligible temporary Pi session.
    const prompts = () => f.calls.flatMap(call => {
      const message = call.args.message as { type?: string; message?: string } | undefined;
      return call.command === 'write_pi' && message?.type === 'prompt' ? [message] : [];
    });
    const prompt = page.locator(visible('prompt'));
    await prompt.fill('Keep this Composer draft');
    await prompt.evaluate(input => { (window as unknown as { retainedPrompt: Element }).retainedPrompt = input; });
    const open = async () => {
      await page.keyboard.press('ControlOrMeta+Shift+P');
      await page.locator('#palette-input').fill('Customize Nimrod');
      await page.locator('#palette-input').press('Enter');
      await expect(page.locator('#customize-nimrod')).toBeVisible();
      await expect(page.locator('#customize-nimrod-status')).toHaveText('');
    };
    await open();
    const input = page.locator('#customize-nimrod-input');
    await expect(input).toBeFocused();
    await page.locator('#customize-nimrod-instructions > summary').click();
    const preview = page.locator('#customize-nimrod-instructions > pre');
    await expect(preview).toContainText('/fixture installed app/resources/customization/extension-skill/SKILL.md');
    const before = prompts().length;
    await input.fill('Cancel this request'); await page.keyboard.press('Escape');
    await expect(page.locator('#customize-nimrod')).not.toBeVisible();
    expect(prompts()).toHaveLength(before);
    await expect(prompt).toHaveValue('Keep this Composer draft');
    await open();
    const instructions = await preview.textContent();
    const request = 'Make the Project bar compact.';
    await input.fill(request);
    await input.press('Enter');
    await expect(page.locator('#customize-nimrod')).not.toBeVisible();
    await expect(prompt).toHaveValue('Keep this Composer draft'); await expect(prompt).toBeFocused();
    expect(await prompt.evaluate(input => input === (window as unknown as { retainedPrompt: Element }).retainedPrompt)).toBe(true);
    const card = page.locator('.session-view:not([hidden]) .customization-request');
    await expect(card).toHaveCount(1);
    await expect(card.getByText(request, { exact: true })).toBeVisible();
    await expect(card.locator('details')).toHaveJSProperty('open', false);
    await card.locator('summary').click();
    await expect(card.locator('.skill-body')).toContainText('Do not look for a Nimrod checkout');
    await expect.poll(() => prompts().length).toBe(before + 1);
    expect(parseCustomizationMessage(prompts()[before].message ?? '')).toEqual({ instructions, request });
    expect(f.errors).toEqual([]);
  } finally { await f.close(); }
});
