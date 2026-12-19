import { test, expect } from '@playwright/test';
import path from 'node:path';
import { demoFixture } from './demo-fixture';

test('session title stays centered, with project settings on the left and compact session controls on the right', async ({ page }) => {
  const f = await demoFixture(page);
  try {
    await page.evaluate(() => {
      document.querySelector('#project-name')!.textContent = 'nimrod';
      document.querySelector('#workspace-label')!.textContent = '~/Projects';
      (document.querySelector('#project-session') as HTMLElement).hidden = false;
      document.querySelector('#project-session-name')!.textContent = 'A long session name '.repeat(30);
    });
    for (const width of [1100, 560, 360]) {
      await page.setViewportSize({ width, height: 800 });
      const layout = await page.evaluate(() => {
        const session = document.querySelector<HTMLElement>('#project-session-name')!;
        const parent = document.querySelector<HTMLElement>('#workspace-label')!;
        const name = document.querySelector<HTMLElement>('#project-name')!;
        const bar = document.querySelector<HTMLElement>('#workspace-bar')!;
        const settings = document.querySelector<HTMLElement>('#open-settings')!.getBoundingClientRect();
        const badge = document.querySelector<HTMLElement>('#mode-badge')!.getBoundingClientRect();
        const reload = document.querySelector<HTMLElement>('#reload-session')!.getBoundingClientRect();
        const trash = document.querySelector<HTMLElement>('#delete-session')!.getBoundingClientRect();
        const style = getComputedStyle(session), parentStyle = getComputedStyle(parent);
        return {
          size: style.fontSize, parentSize: parentStyle.fontSize,
          weight: style.fontWeight, parentWeight: parentStyle.fontWeight,
          color: style.color, parentColor: parentStyle.color,
          truncated: session.scrollWidth > session.clientWidth,
          nameTruncated: name.scrollWidth > name.clientWidth,
          parentGap: parent.getBoundingClientRect().left - name.getBoundingClientRect().right,
          gearGap: settings.left - parent.getBoundingClientRect().right,
          centerDelta: Math.abs((session.getBoundingClientRect().left + session.getBoundingClientRect().right
            - bar.getBoundingClientRect().left - bar.getBoundingClientRect().right) / 2),
          leftClearance: session.getBoundingClientRect().left - settings.right,
          rightClearance: (badge.width ? badge.left : reload.left) - session.getBoundingClientRect().right,
          actionGap: trash.left - reload.right,
          badgeVisible: badge.width > 0,
          actionsOrdered: (!badge.width || badge.right <= reload.left) && reload.right <= trash.left,
          rightGutter: bar.getBoundingClientRect().right - trash.right,
          overflow: bar.scrollWidth > bar.clientWidth + 1,
        };
      });
      expect(layout.size).toBe(layout.parentSize);
      expect(layout.weight).toBe(layout.parentWeight);
      expect(layout.color).not.toBe(layout.parentColor);
      expect(layout.truncated).toBe(true);
      expect(layout.nameTruncated).toBe(false);
      expect(layout.parentGap).toBeCloseTo(width > 640 ? 8 : 4);
      expect(layout.gearGap).toBeCloseTo(width > 640 ? 8 : 4);
      expect(layout.centerDelta).toBeLessThan(1);
      expect(layout.leftClearance).toBeGreaterThanOrEqual(0);
      expect(layout.rightClearance).toBeGreaterThanOrEqual(0);
      expect(layout.actionGap).toBeCloseTo(4);
      expect(layout.badgeVisible).toBe(width > 640);
      expect(layout.actionsOrdered).toBe(true);
      expect(layout.rightGutter).toBeCloseTo(width > 640 ? 18 : 8);
      expect(layout.overflow).toBe(false);
      await expect(page.locator('#open-settings')).toBeInViewport();
    }
    expect(f.errors).toEqual([]);
  } finally { await f.close(); }
});

test('project identity preserves its name while the parent truncates, including narrow windows', async ({ page }) => {
  const f = await demoFixture(page);
  try {
    await expect(page.locator('#project-name')).toHaveText(path.basename(process.cwd()));
    await expect(page.locator('#project-identity')).toHaveAttribute('title', process.cwd());
    await expect(page.locator('#workspace-bar .wordmark, #workspace-bar .spark')).toHaveCount(0);
    // Exercise a typical short project name with a deliberately long parent,
    // independent of the task worktree's unusually long directory name.
    await page.evaluate(() => {
      document.querySelector('#project-name')!.textContent = 'nimrod';
      document.querySelector('#workspace-label')!.textContent = `~/Projects/${'long-parent/'.repeat(30)}`;
    });
    for (const width of [1100, 560, 360]) {
      await page.setViewportSize({ width, height: 800 });
      await expect(page.locator('#project-name')).toBeVisible();
      const layout = await page.locator('#project-identity').evaluate(identity => {
        const name = identity.querySelector<HTMLElement>('#project-name')!;
        const parent = identity.querySelector<HTMLElement>('#workspace-label')!;
        const bar = document.querySelector<HTMLElement>('#workspace-bar')!;
        return {
          nameTruncated: name.scrollWidth > name.clientWidth,
          parentTruncated: parent.scrollWidth > parent.clientWidth,
          barOverflow: bar.scrollWidth > bar.clientWidth + 1,
          nameRight: name.getBoundingClientRect().right,
          identityRight: identity.getBoundingClientRect().right,
          centerDelta: Math.abs((name.getBoundingClientRect().top + name.getBoundingClientRect().height / 2)
            - (parent.getBoundingClientRect().top + parent.getBoundingClientRect().height / 2)),
        };
      });
      expect(layout.centerDelta).toBeLessThan(1);
      expect(layout.nameTruncated).toBe(false);
      expect(layout.barOverflow).toBe(false);
      expect(layout.nameRight).toBeLessThanOrEqual(layout.identityRight + 1);
      if (width === 360) expect(layout.parentTruncated).toBe(true);
    }
    await page.locator('#project-name').evaluate(name => { name.textContent = 'exceptionally-long-project-name-'.repeat(20); });
    const longName = await page.locator('#project-identity').evaluate(identity => {
      const name = identity.querySelector<HTMLElement>('#project-name')!;
      const parent = identity.querySelector<HTMLElement>('#workspace-label')!;
      return { truncated: name.scrollWidth > name.clientWidth, parentWidth: parent.clientWidth };
    });
    expect(longName.truncated).toBe(true);
    expect(longName.parentWidth).toBe(0);
    expect(await page.locator('#workspace-bar').evaluate(bar => bar.scrollWidth > bar.clientWidth + 1)).toBe(false);
    expect(f.errors).toEqual([]);
  } finally { await f.close(); }
});
