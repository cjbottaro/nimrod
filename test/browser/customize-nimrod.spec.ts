import { test, expect } from '@playwright/test';
import { demoFixture, visible } from './demo-fixture';
import { parseCustomizationMessage } from '../../src/customization-message';

test('Customize Nimrod stages one skill and bare invocation asks the agent to clarify', async ({ page }) => {
  const f = await demoFixture(page);
  try {
    const prompts = () => f.calls.flatMap(call => {
      const message = call.args.message as { type?: string; message?: string } | undefined;
      return call.command === 'write_pi' && message?.type === 'prompt' ? [message] : [];
    });
    const prompt = page.locator(visible('prompt'));
    const request = 'Make the Project bar compact.';
    await prompt.fill(request);
    const stage = async () => {
      await page.keyboard.press('ControlOrMeta+Shift+P');
      await page.locator('#palette-input').fill('Customize Nimrod');
      await page.locator('#palette-input').press('Enter');
      await expect(prompt).toBeFocused();
    };
    const before = prompts().length;
    await stage(); await stage();
    await expect(prompt).toHaveValue('/nimrod-extension ' + request);
    expect(prompts()).toHaveLength(before);
    await prompt.press('Enter');
    await expect(prompt).toHaveValue('');
    const card = page.locator('.session-view:not([hidden]) .skill-invocation').last();
    await expect(card.getByText('/nimrod-extension', { exact: true })).toBeVisible();
    await expect(card.getByText(request, { exact: true })).toBeVisible();
    await expect(card.locator('details')).toHaveJSProperty('open', false);
    await card.locator('summary').click();
    await expect(card.locator('.skill-body')).toContainText('extension-skill/SKILL.md');
    await expect.poll(() => prompts().length).toBe(before + 1);
    expect(parseCustomizationMessage(prompts()[before].message ?? '')?.request).toBe(request);

    await prompt.fill('/nimrod-extension');
    await prompt.press('Enter');
    await expect.poll(() => prompts().length).toBe(before + 2);
    const bare = parseCustomizationMessage(prompts()[before + 1].message ?? '');
    expect(bare?.request).toBe('');
    expect(bare?.instructions).toContain('ask what they want to create or change');
    expect(f.errors).toEqual([]);
  } finally { await f.close(); }
});
