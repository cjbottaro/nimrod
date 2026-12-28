import { expect, test } from '@playwright/test';
import { demoFixture, visible } from './demo-fixture';

// Compare the same active workspace with different numbers of warm peers.
// Timing is evidence for this offline WebKit workload, not a portable budget.
for (const count of [1,5]) test(`project load: ${count} live, ten dormant`, async ({ page }) => {
  const projects = Array.from({length:count + 10}, (_,i) => `/fixture/sample-${i}`);
  const demo = await demoFixture(page, {}, [], undefined, undefined, { projects, enforceCsp: true });
  try {
    const rows = page.locator('#open-projects .session-row');
    const active = page.frameLocator('iframe.project-frame:not([hidden])');
    const prompt = active.locator(visible('prompt'));
    await expect(rows).toHaveCount(projects.length);
    for (let i = 0; i < count; i++) {
      if (i) await rows.nth(i).click();
      await expect(page.locator('#project-feedback')).toBeHidden();
      await rows.nth(i).press('ControlOrMeta+Shift+n');
      await expect(prompt).toBeEnabled();
    }
    for (let i = 0; i < count; i++) {
      await rows.nth(i).click(); await prompt.fill(`Fixture ${i}`); await prompt.press('Enter');
      await expect(rows.nth(i).locator('[data-state=working]')).toBeVisible();
    }
    expect(demo.calls.filter(c => c.command === 'start_pi')).toHaveLength(count);
    await expect(page.locator('iframe.project-frame')).toHaveCount(count);
    const result = await page.evaluate(async count => {
      const all = [...document.querySelectorAll<HTMLIFrameElement>('iframe.project-frame')];
      const input = all[count-1].contentDocument!.querySelector<HTMLTextAreaElement>('.session-view:not([hidden]) [data-pi-id=prompt]')!;
      const samples: number[] = [];
      const frames = () => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
      for (let i=0;i<20;i++) {
        const start = performance.now(); input.value += 'x';
        input.dispatchEvent(new input.ownerDocument.defaultView!.Event('input',{bubbles:true}));
        samples.push(performance.now() - start);
        await frames();
      }
      const switches: number[] = [];
      if (count>1) for (let i=0;i<count;i++) {
        const start=performance.now();
        document.querySelectorAll<HTMLButtonElement>('#open-projects .session-row')[i].click();
        await frames(); switches.push(performance.now()-start);
      }
      const attached = all.map(f => f.contentDocument!.getElementsByTagName('*').length);
      return { inputDispatchP95: samples.sort((a,b)=>a-b)[18], switchTwoFrameMs: switches.map(Math.round), attached, parent: document.getElementsByTagName('*').length };
    },count);
    console.log('Project load fixture', JSON.stringify({count,...result, scopedReads:demo.calls.filter(c => c.command === 'scoped_preferences_snapshot').length}));
    await expect(prompt).toHaveValue('x'.repeat(20));
    for(const frame of page.frames().slice(1)) {
      if (await frame.locator('body').evaluate(node => node.ownerDocument.defaultView!.frameElement!.hasAttribute('hidden'))) {
        await expect(frame.locator('[data-pi-id=transcript-viewport]')).toHaveCount(0);
      }
    }
    expect(demo.errors).toEqual([]);
  } finally { await demo.close(); }
});
