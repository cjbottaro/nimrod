import { expect, test } from '@playwright/test';
import { demoFixture, visible } from './demo-fixture';

test('assistant Mermaid renders under the app CSP and keeps copyable source', async ({ page }) => {
  const demo = await demoFixture(page, {}, [], undefined, undefined, { enforceCsp: true });
  try {
    const input = 'flowchart LR\nA[ABC] --> B[Done]';
    const fence = (text: string) => `\`\`\`mermaid\n${text}\n\`\`\``;
    await page.evaluate(({ good, invalid }) => {
      const channels = (window as unknown as { __fixtureChannels: Record<string, { onmessage(packet: unknown): void }> }).__fixtureChannels;
      const channel = Object.values(channels)[0];
      for (const [i, role, content] of [[1, 'user', good], [2, 'assistant', good], [3, 'assistant', invalid]]) {
        channel.onmessage({ kind: 'rpc', value: { type: 'message_end', message: { role, timestamp: Number(i), content } } });
      }
    }, { good: fence(input), invalid: fence('not a Mermaid diagram') });
    const transcript = page.locator(visible('messages'));
    await expect(transcript.locator('.mermaid-diagram')).toHaveCount(1);
    await expect(transcript.locator('.assistant .mermaid-diagram')).toBeVisible();
    const block = transcript.locator('.code-block:has(.mermaid-diagram)');
    await expect(block.locator('pre')).not.toBeVisible();
    await block.getByText('Diagram source').click();
    await expect(block.locator('pre')).toContainText('A[ABC] --> B[Done]');
    await block.getByRole('button', { name: 'Copy mermaid code' }).click();
    await expect.poll(() => demo.calls.some(call => call.command === 'plugin:clipboard-manager|write_text' && call.args.text === `${input}\n`)).toBe(true);
    await expect(transcript.locator('.assistant pre').filter({ hasText: 'not a Mermaid diagram' })).toBeVisible();
    expect(demo.errors).toEqual([]);
  } finally { await demo.close(); }
});
