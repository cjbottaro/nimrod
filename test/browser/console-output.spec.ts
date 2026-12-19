import { expect, test } from '@playwright/test';
import { demoFixture, visible } from './demo-fixture';

test('console-style live and final output retains selectable text, raw bytes and independent inspection', async ({ page }) => {
  const demo = await demoFixture(page);
  try {
    await demo.turn(1);
    const token = [...demo.children.keys()][0];
    const ids = ['ansi-output-one', 'ansi-output-two'];
    const source = '\x1b[32m' + Array.from({ length: 60 }, (_, i) => `Line ${i}: ${'x'.repeat(240)}`).join('\n') + '\nprogress 10%';
    const emit = async (values: object[]) => page.evaluate(({ token, values }) => {
      const channels = (window as unknown as { __fixtureChannels: Record<string, { onmessage(packet: unknown): void }> }).__fixtureChannels;
      for (const value of values) channels[token].onmessage({ kind: 'rpc', value });
    }, { token, values });
    await emit([
      { type: 'agent_start' },
      ...ids.map(id => ({ type: 'tool_execution_start', toolCallId: id, toolName: 'bash', args: { command: id } })),
    ]);
    const cards = ids.map(id => page.locator(`details[data-detail-key="tool:${id}"]`));
    const activity = page.locator('details.transcript-activity').filter({ has: cards[0] });
    await expect(activity).toHaveAttribute('open', '');
    // Open explicitly before output can trigger the automatic open/close lifecycle.
    for (const card of cards) {
      await card.locator(':scope > summary').click();
      await expect(card).toHaveAttribute('open', '');
    }
    await emit(ids.map(id => ({ type: 'tool_execution_update', toolCallId: id, partialResult: { content: [{ type: 'text', text: source }] } })));
    for (const card of cards) {
      const output = card.locator('.card-plugin-body .tool-output');
      await expect(output).toBeVisible();
      await expect(output).toContainText('progress 10%');
      await expect(output).toHaveCount(1);
      // The first live paint defers bottom alignment to the next frame.
      await expect.poll(() => output.evaluate(node => node.scrollHeight - node.clientHeight - node.scrollTop)).toBeLessThanOrEqual(2);
      await expect(card.locator('.card-plugin-body .tool-label')).toBeHidden();
      expect(await output.evaluate(node => ({
        wraps: getComputedStyle(node).whiteSpace === 'pre-wrap', fits: node.clientWidth > 0 && node.scrollWidth <= node.clientWidth + 1,
      }))).toEqual({ wraps: true, fits: true });
      await expect(card.locator(':scope > .card-plugin-body + .tool-raw-inputs + .tool-raw-output')).toHaveCount(1);
    }
    await page.locator(visible('prompt')).focus();
    const positions = await page.evaluate(ids => ids.map((id, i) => {
      const output = document.querySelector<HTMLElement>(`details[data-detail-key="tool:${id}"] .card-plugin-body .tool-output`)!;
      output.scrollTop = 30 + i * 30;
      return output.scrollTop;
    }), ids);
    expect(positions).toEqual([30, 60]);
    const updated = `${source}\r\x1b[2K\x1b[1mprogress 90%\x1b[0m`;
    await emit([{ type: 'tool_execution_update', toolCallId: ids[0], partialResult: { content: [{ type: 'text', text: updated }] } }]);
    const output = cards[0].locator('.card-plugin-body .tool-output');
    await expect(output).toContainText('progress 90%');
    expect(await output.textContent()).not.toContain('\x1b');
    await expect(page.locator(visible('prompt'))).toBeFocused();
    expect(await output.locator('.console-output-line').first().locator('span').evaluate(node => getComputedStyle(node).color)).not.toBe('');
    for (let i = 0; i < cards.length; i++) expect(await cards[i].locator('.card-plugin-body .tool-output').evaluate(node => node.scrollTop)).toBe(positions[i]);
    const final = `${updated}\ndone`;
    await emit([{ type: 'tool_execution_end', toolCallId: ids[0], toolName: 'bash', result: { content: [{ type: 'text', text: final }] }, isError: false }]);
    await expect(cards[0]).toHaveAttribute('open', '');
    await expect(cards[0].locator('.card-plugin-body [data-output-kind="result"] .tool-output-final')).toBeVisible();
    await expect(cards[0].locator('.card-plugin-body [data-output-kind="result"] .tool-output-final')).toContainText('done');
    expect(await cards[0].locator('.card-plugin-body [data-output-kind="result"] .tool-output').evaluate(node => node.scrollTop)).toBe(positions[0]);
    await expect(cards[0].locator('.card-plugin-body .tool-output')).toHaveCount(1);
    await page.setViewportSize({ width: 800, height: 900 });
    expect(await output.evaluate(node => node.clientWidth > 0 && node.scrollWidth <= node.clientWidth + 1)).toBe(true);
    const raw = cards[0].locator(':scope > .tool-raw-output');
    await raw.locator(':scope > summary').click();
    expect(await raw.locator('[data-output-kind="result"] pre').textContent()).toBe(final);
    expect(demo.errors).toEqual([]);
  } finally { await demo.close(); }
});
