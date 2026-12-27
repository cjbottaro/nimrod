import { expect, test } from '@playwright/test';
import { build } from 'esbuild';
import { readFileSync } from 'node:fs';
import { solidTransform } from '../solid-transform';
import { demoFixture, visible } from './demo-fixture';

for (const fallback of [false, true]) {
  test(`host answers grow from one line and submit with Enter (${fallback ? 'fallback' : 'native'} sizing)`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const demo = await demoFixture(page);
    try {
      const prompt = page.locator(visible('prompt'));
      await prompt.fill('Keep my draft');
      if (fallback) {
        await page.addStyleTag({ content: '#host-dialog-input { field-sizing:fixed; }' });
        await page.evaluate(() => {
          const supports = CSS.supports.bind(CSS);
          CSS.supports = (property: string, value?: string) => property === 'field-sizing' ? false
            : value === undefined ? supports(property) : supports(property, value);
        });
      }
      const bundle = await build({ plugins: [solidTransform], entryPoints: ['src/dialogs.ts'], bundle: true, format: 'iife', globalName: 'TestDialogs', write: false });
      await page.addScriptTag({ content: bundle.outputFiles![0].text + `
        window.modalInputs = new TestDialogs.Dialogs();
        window.openAnswer = (prefill = '') => {
          window.answerResult = null;
          window.modalInputs.input('Answer question', prefill, 'fixture', 'Submit answer').then(value => window.answerResult = { value });
        };
      ` });
      await page.evaluate('window.openAnswer()');
      const field = page.locator('#host-dialog-input');
      await expect(field).toBeFocused();
      // Component limits are layout pixels, before the fixture's 125% zoom.
      const measure = () => field.evaluate(node => (node as HTMLTextAreaElement).offsetHeight);
      const height = await measure();
      expect(height).toBeLessThanOrEqual(44);
      await field.fill('First line');
      await page.keyboard.press('Shift+Enter');
      await page.keyboard.type('Second line');
      await expect(field).toHaveValue('First line\nSecond line');
      await expect.poll(measure).toBeGreaterThan(height);
      await field.fill(Array.from({ length: 30 }, () => 'Long answer').join('\n'));
      await expect.poll(measure).toBeLessThanOrEqual(160);
      await expect.poll(() => field.evaluate(node => node.scrollHeight > node.clientHeight)).toBe(true);
      await field.fill('Short answer');
      await expect.poll(measure).toBe(height);
      const borders = await page.locator('#host-dialog .modal-actions, #deletion-review .modal-actions').evaluateAll(nodes => nodes.map(node => getComputedStyle(node).borderTopWidth));
      expect(borders).toEqual(['0px', '0px']);
      await page.keyboard.press('Enter');
      await expect(page.locator('#host-dialog')).not.toBeVisible();
      await expect.poll(() => page.evaluate('window.answerResult')).toEqual({ value: 'Short answer' });
      await expect(prompt).toHaveValue('Keep my draft');
      await expect(prompt).toBeFocused();
      await page.evaluate("window.openAnswer('Prefilled\\nmultiline\\nanswer')");
      await expect(field).toBeFocused();
      expect(await measure()).toBeGreaterThan(height);
      await page.keyboard.press('Escape');
      await expect(page.locator('#host-dialog')).not.toBeVisible();
      await expect.poll(() => page.evaluate('window.answerResult')).toEqual({ value: undefined });
      await expect(prompt).toHaveValue('Keep my draft');
      expect(demo.errors).toEqual([]);
    } finally { await demo.close(); }
  });
}

test('the recovered question draws focus inside the scrollable form', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const css = ['src/theme.css', 'src/modal.css', 'src/pi/transcript.css', 'src/copilot/permission-interaction.css', 'src/acp/session.css']
    .map(path => readFileSync(path, 'utf8')).join('\n');
  const html = readFileSync('index.html', 'utf8').replace('<script type="module" src="/src/bootstrap.ts"></script>', '');
  await page.setContent(html.replace('</head>', `<style>${css}</style></head>`));
  const bundle = await build({ plugins: [solidTransform], stdin: { resolveDir: process.cwd(), loader: 'ts', contents: `
    import { installCommandPalette } from './src/command-palette';
    import { recoveredQuestionPicker } from './src/recovered-question';
    const dialog = document.querySelector('#command-palette');
    const palette = installCommandPalette(window, dialog, {
      commands: () => [], canOpen: () => true, sessions: async () => ({ items: [] }), openSessions: () => ({ items: [] }),
    });
    const picker = recoveredQuestionPicker({ ui: { document, palette, canPresent: () => true }, effects: { notice() {}, resolve() {} } });
    void picker.request({ question: 'Which PR?', choices: [], freeform: true }, new AbortController().signal);
  ` }, bundle: true, format: 'iife', platform: 'browser', write: false });
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
  const field = page.locator('#palette-context .question-answer-input');
  await expect(field).toBeFocused();
  await expect(page.locator('#palette-context')).toHaveCSS('overflow', 'auto');
  const focusColor = await field.evaluate(node => {
    const color = document.createElement('span');
    color.style.color = 'var(--vscode-focusBorder)';
    node.parentElement!.append(color);
    const result = getComputedStyle(color).color;
    color.remove();
    return result;
  });
  await expect(field).toHaveCSS('border-color', focusColor);
  await expect(field).toHaveCSS('outline-style', 'none');
  await page.keyboard.press('Tab');
  await expect(field).not.toBeFocused();
  await expect(field).not.toHaveCSS('border-color', focusColor);
});
