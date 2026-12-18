import path from 'node:path';
import { expect, test } from '@playwright/test';
import { demoFixture, visible } from './demo-fixture';

// Opt in with a path-delimited list of trusted checkouts. Use the same WebKit,
// esbuild settings and mock native host, not each revision's own test harness.
const roots = process.env.NIMROD_COMPARE?.split(path.delimiter).filter(Boolean) ?? [];
const rounds = Number(process.env.NIMROD_ROUNDS ?? 5);
const sessions = Number(process.env.NIMROD_SESSIONS ?? 30);

function summary(samples: number[]) {
  const sorted = samples.slice().sort((a, b) => a - b);
  const percentile = (p: number) => sorted[Math.ceil(sorted.length * p) - 1];
  return { median: percentile(.5), p95: percentile(.95) };
}

// A v1 collection works before and after the SDK. Use fresh objects and
// swap two neighbors, not a wholesale reversal or a no-op by reference.
const extension = {
  manifest: { version: 1 as const, id: 'comparison', name: 'Comparison',
    sidebar: { label: 'Comparison', refreshAction: 'swap' },
    actions: [{ id: 'swap', label: 'Swap tasks', detail: 'Swap two tasks', scope: 'project' as const }] },
  slot: 'comparison', fingerprint: 'comparison', trusted: true,
  source: `export function activate() {
    let reverse = false, reads = 0;
    return {
      list() {
        document.documentElement.dataset.fixtureLists = String(++reads);
        const tasks = Array.from({ length: 2000 }, (_, i) => ({
          id: String(i), group: 'Tasks', title: 'Task ' + i, detail: 'Fixture', sessionName: 'Task ' + i,
        }));
        if (reverse) [tasks[0], tasks[1]] = [tasks[1], tasks[0]];
        return tasks;
      },
      // The first refresh reorders; the second returns equivalent fresh objects.
      actions: { swap() { reverse = true; return { refresh: true }; } },
    };
  }`,
};

for (let round = 0; round < rounds; round++) for (let n = 0; n < roots.length; n++) {
  const frontendRoot = roots[(n + round) % roots.length];
  test(`offline comparison ${round + 1}: ${frontendRoot}`, async ({ page }) => {
    test.setTimeout(90_000);
    expect(sessions).toBeGreaterThanOrEqual(3);
    const demo = await demoFixture(page, {}, [], undefined, undefined, { frontendRoot, extensions: [extension] });
    try {
      // Navigation to enabled Composer, including local request/fixture overhead
      // but excluding esbuild and browser process startup.
      const ready = await page.evaluate(() => performance.now());
      await page.keyboard.press('ControlOrMeta+Shift+P');
      await page.locator('#palette-input').fill('Select theme');
      const theme = await page.locator('#palette-input').evaluate(async input => {
        const start = performance.now();
        input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
        await Promise.resolve();
        const list = document.querySelector<HTMLElement>('#palette-list')!;
        void list.offsetHeight;
        return performance.now() - start;
      });
      await expect(page.locator('#palette-list')).toContainText('Nord');
      await page.keyboard.press('Escape');
      await expect(page.locator('#command-palette')).toBeHidden();
      const token = [...demo.children.keys()][0];
      const first = await page.locator('.session-view').getAttribute('id');
      const stream = await page.evaluate(async token => {
        const channels = (window as unknown as { __fixtureChannels: Record<string, { onmessage(packet: unknown): void }> }).__fixtureChannels;
        const emit = (value: object) => channels[token].onmessage({ kind: 'rpc', value });
        const frame = () => new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
        const field = document.querySelector<HTMLTextAreaElement>('[data-pi-id="prompt"]')!;
        const history = document.querySelector<HTMLElement>('[data-pi-id="messages"]')!;
        const historyMs: number[] = [];
        for (const count of [20, 380]) {
          await frame();
          const start = performance.now();
          for (let i = 0; i < count; i++) emit({ type: 'message_end', message: {
            role: i % 2 ? 'assistant' : 'user', timestamp: count * 1000 + i,
            content: [{ type: 'text', text: 'Turn ' + count + '-' + i + '\n\n' + 'Some **Markdown** with `code`. '.repeat(5) }],
          } });
          await frame();
          void history.offsetHeight;
          historyMs.push(performance.now() - start);
          if (!history.textContent?.includes('Turn ' + count + '-' + (count - 1))) throw new Error('Missing history');
        }
        emit({ type: 'agent_start' });
        emit({ type: 'message_start', message: { role: 'assistant', timestamp: 500000, content: [] } });
        emit({ type: 'message_update', assistantMessageEvent: { type: 'text_start', contentIndex: 0 } });
        await frame();
        field.focus();
        const input: number[] = [];
        const steps = 36;
        const measure = async (update: (i: number) => void) => {
          const frames: number[] = [];
          for (let i = 0; i < steps; i++) {
            const start = performance.now();
            update(i);
            const typing = performance.now();
            field.value += 'x';
            field.dispatchEvent(new InputEvent('input', { bubbles: true, data: 'x', inputType: 'insertText' }));
            input.push(performance.now() - typing);
            await frame();
            void history.offsetHeight;
            frames.push(performance.now() - start);
          }
          if (document.activeElement !== field || field.value !== 'x'.repeat(input.length)) throw new Error('Typing interrupted');
          return frames;
        };
        const textFrames = await measure(i => emit({ type: 'message_update',
          assistantMessageEvent: { type: 'text_delta', contentIndex: 0, delta: ' sample-' + i } }));
        if (!history.textContent?.includes('sample-' + (steps - 1))) throw new Error('Text stream incomplete');

        emit({ type: 'tool_execution_start', toolCallId: 'bench', toolName: 'bash', args: { command: 'offline' } });
        await frame();
        const card = history.querySelector<HTMLDetailsElement>('details[data-detail-key="tool:bench"]')!;
        if (!card.open) card.querySelector('summary')!.click();
        field.focus();
        const source = 'Offline tool output.\n'.repeat(3000);
        const publish = (text: string) => emit({ type: 'tool_execution_update', toolCallId: 'bench',
          partialResult: { content: [{ type: 'text', text }] } });
        // Check layout outside the timed loops: hidden text can still pass a content assertion.
        const visibleOutput = (workload: string) => {
          const pre = card.querySelector<HTMLElement>('.card-plugin-body .tool-output');
          if (!card.isConnected || !card.open || !pre || !pre.offsetHeight || !pre.clientWidth || getComputedStyle(pre).visibility !== 'visible')
            throw new Error(workload + ' tool output is not visible');
          return pre;
        };
        // Keep the original replacement series. Each suffix overwrites the preceding counter.
        const toolFrames = await measure(i => publish(source + 'tool-' + i));
        const replacement = source + 'tool-' + (steps - 1);
        if (visibleOutput('Replacement').textContent !== replacement) throw new Error('Replacement output incomplete');

        const append = async (ansi: boolean) => {
          const style = (text: string) => ansi ? '\x1b[32m' + text + '\x1b[0m' : text;
          // Seed outside the timer so even the first measured update is an
          // append. Each snapshot retains all previous bytes, including SGR.
          let snapshot = style(source);
          publish(snapshot);
          await frame();
          const workload = ansi ? 'ANSI append' : 'Plain append';
          const pre = visibleOutput(workload);
          const prefix = ansi ? pre.querySelector('.console-output-line span') : pre.firstChild;
          if (!prefix || pre.textContent !== source) throw new Error('Missing append prefix');
          const lines = Array.from({ length: steps }, (_, i) => 'additional output ' + i + '\n');
          const frames = await measure(i => {
            snapshot += style(lines[i]);
            publish(snapshot);
          });
          if (visibleOutput(workload) !== pre || !pre.contains(prefix) || pre.textContent !== source + lines.join(''))
            throw new Error(workload + ' lost its prefix or output');
          if (ansi && ![...pre.querySelectorAll<HTMLElement>('.console-output-line span')].some(
            span => span.style.color && span.textContent === lines.at(-1)!.trim()))
            throw new Error('Missing appended ANSI styling');
          return frames;
        };
        const plainFrames = await append(false);
        const ansiFrames = await append(true);
        // Don't charge the teardown of styled lines to the next session switch.
        publish(replacement);
        await frame();
        return { historyMs, input, textFrames, toolFrames, plainFrames, ansiFrames };
      }, token);

      const live: { token: string; panel: string }[] = [];
      for (let i = 1; i < sessions; i++) {
        await page.keyboard.press('ControlOrMeta+Shift+P');
        await page.locator('#palette-input').fill('New temporary session');
        await page.locator('#palette-input').press('Enter');
        await expect(page.locator('.session-view')).toHaveCount(i + 1);
        await expect(page.locator(visible('send'))).toBeEnabled();
        // Pair each newly connected channel with its panel before recency changes.
        const panel = await page.locator('.session-view:not([hidden])').evaluate(node => node.id);
        live.push({ token: [...demo.children.keys()].at(-1)!, panel });
      }
      expect(new Set([first, ...live.map(s => s.panel)]).size).toBe(sessions);
      expect(new Set([token, ...live.map(s => s.token)]).size).toBe(sessions);
      const background = await page.evaluate(async ({ token, first }) => {
        const channels = (window as unknown as { __fixtureChannels: Record<string, { onmessage(packet: unknown): void }> }).__fixtureChannels;
        const history = document.getElementById(first!)!.querySelector('[data-pi-id="messages"]')!;
        let mutations = 0;
        const observer = new MutationObserver(batch => mutations += batch.length);
        observer.observe(history, { subtree: true, childList: true, attributes: true, characterData: true });
        const frame = () => new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
        const start = performance.now();
        for (let i = 0; i < 200; i++) channels[token].onmessage({ kind: 'rpc', value: {
          type: 'tool_execution_update', toolCallId: 'bench', partialResult: { content: [{ type: 'text', text: 'hidden-' + i }] },
        } });
        const dispatch = performance.now() - start;
        await frame(); await frame();
        observer.disconnect();
        const switches: number[] = [];
        const active = document.querySelector<HTMLElement>('#open-sessions .session-row[aria-current="true"]')!;
        const original = document.querySelector<HTMLElement>('.session-row[aria-controls="' + first + '"]')!;
        for (let i = 0; i < 12; i++) {
          const row = i % 2 ? active : original;
          const before = performance.now();
          row.click();
          void document.body.offsetHeight;
          switches.push(performance.now() - before);
          if (i === 0 && history.querySelector('details[data-detail-key="tool:bench"] .card-plugin-body .tool-output')?.textContent !== 'hidden-199')
            throw new Error('Tool output did not catch up synchronously on first activation');
          await frame();
          if (row.getAttribute('aria-current') !== 'true') throw new Error('Did not switch');
        }
        if (!history.textContent?.includes('hidden-199')) throw new Error('Missing catch-up');
        return { mutations, dispatch, switches };
      }, { token, first });
      expect(background.mutations).toBe(0);

      // Keep the long history mounted and stream simultaneously into every
      // other session, including the one currently accepting input.
      expect(demo.children.size).toBe(sessions);
      const concurrent = await page.evaluate(async live => {
        const channels = (window as unknown as { __fixtureChannels: Record<string, { onmessage(packet: unknown): void }> }).__fixtureChannels;
        const steps = 36;
        const streams = live.map(({ token, panel }, index) => ({
          channel: channels[token], panel: document.getElementById(panel)!,
          deltas: Array.from({ length: steps }, (_, i) => ' concurrent-' + index + '-' + i),
        }));
        const broadcast = (value: object) => {
          for (const { channel } of streams) channel.onmessage({ kind: 'rpc', value });
        };
        const frame = () => new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
        const active = document.querySelector('.session-view:not([hidden])')!;
        const prompt = active.querySelector<HTMLTextAreaElement>('[data-pi-id="prompt"]')!;
        const messages = active.querySelector<HTMLElement>('[data-pi-id="messages"]')!;
        const hidden = document.querySelectorAll('.session-view[hidden] [data-pi-id="messages"]');
        let mutations = 0;
        const observer = new MutationObserver(batch => mutations += batch.length);
        for (const target of hidden) observer.observe(target, { subtree: true, childList: true, attributes: true, characterData: true });
        broadcast({ type: 'agent_start' });
        broadcast({ type: 'message_start', message: { role: 'assistant', timestamp: 600000, content: [] } });
        broadcast({ type: 'message_update', assistantMessageEvent: { type: 'text_start', contentIndex: 0 } });
        await frame();
        prompt.focus();
        const latency: number[] = [];
        for (let i = 0; i < steps; i++) {
          const start = performance.now();
          prompt.value += 'y';
          prompt.dispatchEvent(new InputEvent('input', { bubbles: true, data: 'y', inputType: 'insertText' }));
          for (const { channel, deltas } of streams) channel.onmessage({ kind: 'rpc', value: {
            type: 'message_update', assistantMessageEvent: { type: 'text_delta', contentIndex: 0, delta: deltas[i] },
          } });
          await frame();
          void messages.offsetHeight;
          latency.push(performance.now() - start);
        }
        mutations += observer.takeRecords().length;
        observer.disconnect();
        if (prompt.value !== 'y'.repeat(steps) || document.activeElement !== prompt) throw new Error('Concurrent typing interrupted');

        // Stop timing and observing mutations before activating hidden panels.
        // Unique sequences catch dropped, reordered or misrouted work.
        const rowFor = (panel: Element) => document.querySelector<HTMLElement>(
          '#open-sessions .session-row[aria-controls="' + panel.id + '"]')!;
        const verify = ({ panel, deltas }: typeof streams[number]) => {
          const response = panel.querySelectorAll('[data-pi-id="messages"] .assistant .markdown');
          if (panel.hidden || rowFor(panel).getAttribute('aria-current') !== 'true' ||
            response.length !== 1 || response[0].textContent?.trim() !== deltas.join('').trim())
            throw new Error('Incomplete or misrouted concurrent stream in ' + panel.id);
        };
        const foreground = streams.find(stream => stream.panel === active);
        if (!foreground) throw new Error('No stream for active session');
        verify(foreground);
        const activateAndVerify = async (stream: typeof streams[number]) => {
          rowFor(stream.panel).click();
          verify(stream); // Catch-up must finish before click returns, not on the next frame.
          await frame();
          verify(stream); // A queued paint must not undo the synchronous result.
        };
        for (const stream of streams) {
          if (stream !== foreground) await activateAndVerify(stream);
        }
        await activateAndVerify(foreground);
        return { latency, hidden: hidden.length, mutations };
      }, live);
      expect(concurrent.hidden).toBe(sessions - 1);
      expect(concurrent.mutations).toBe(0);
      await page.locator('#sidebar-extension-comparison').click();
      await expect(page.locator('.extension-parent')).toHaveCount(2000);
      const collection = await page.locator('.extension-collection-refresh').evaluate(async button => {
        const list = document.querySelector('.extension-collection-scroll')!;
        let records = 0;
        const observer = new MutationObserver(batch => records += batch.length);
        observer.observe(list, { subtree: true, childList: true, attributes: true, characterData: true });
        const start = performance.now();
        if (!(button instanceof HTMLButtonElement)) throw new Error('Missing refresh button');
        button.click();
        while (!list.querySelector('.extension-parent')?.textContent?.startsWith('Task 1')) {
          if (performance.now() - start > 5000) throw new Error('No reordered inventory');
          await new Promise(resolve => requestAnimationFrame(resolve));
        }
        void list.scrollHeight;
        observer.disconnect();
        const ms = performance.now() - start;
        const first = list.querySelector('.extension-parent')!;
        const before = Number(document.documentElement.dataset.fixtureLists);
        const again = performance.now();
        button.click();
        do {
          if (performance.now() - again > 5000) throw new Error('No equivalent inventory refresh');
          await new Promise(resolve => requestAnimationFrame(resolve));
        } while (Number(document.documentElement.dataset.fixtureLists) === before || list.getAttribute('aria-busy') === 'true');
        void list.scrollHeight;
        const equivalentMs = performance.now() - again;
        if (Number(document.documentElement.dataset.fixtureLists) !== before + 1 ||
          list.querySelector('.extension-parent') !== first || list.querySelectorAll('.extension-parent').length !== 2000)
          throw new Error('Equivalent inventory failed to preserve keyed rows');
        return { ms, records, equivalentMs };
      });
      expect(demo.errors).toEqual([]);
      console.log('NIMROD_RESULT ' + JSON.stringify({ frontendRoot, round, sessions, ready, theme,
        history: stream.historyMs, input: summary(stream.input), text: summary(stream.textFrames),
        tool: summary(stream.toolFrames), toolAppend: summary(stream.plainFrames), toolAnsiAppend: summary(stream.ansiFrames),
        hidden: background.dispatch, concurrent: summary(concurrent.latency), switches: summary(background.switches), collection }));
    } finally { await demo.close(); }
  });
}
