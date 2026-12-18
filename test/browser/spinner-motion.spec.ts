import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';

test('spinner angles interpolate on the ring itself at the original periods', async ({ page }) => {
  // Sample a quarter turn without a clock race. Native trackpad smoothness is a separate check.
  const css = ['src/pi/transcript.css', 'src/workspace.css'].map(path => readFileSync(path, 'utf8')).join('\n');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.setContent(`<!doctype html><style>
    ${css}
    .session-indicator[data-state=working]::before { animation-play-state:paused; animation-delay:-225ms; }
    .tool-card-spinner, .activity-spinner { animation-play-state:paused; animation-delay:-200ms; }
  </style>
  <span class="session-indicator" data-state="working"></span>
  <span class="tool-card-spinner"></span>
  <span class="activity-spinner"></span>
  <span class="activity-spinner deletion-spinner"></span>`);

  const rings = await page.locator('span').evaluateAll(nodes => nodes.map(node => {
    const style = getComputedStyle(node, node.matches('.session-indicator') ? '::before' : null);
    const matrix = new DOMMatrixReadOnly(style.transform);
    return { angle: style.getPropertyValue('--nimrod-spinner-angle').trim(), cos: matrix.a, sin: matrix.b };
  }));
  expect(rings).toHaveLength(4);
  for (const ring of rings) {
    expect(ring.angle).toBe('90deg');
    expect(ring.cos).toBeCloseTo(0);
    expect(ring.sin).toBeCloseTo(1);
  }
  await page.emulateMedia({ reducedMotion: 'reduce' });
  expect(await page.locator('.deletion-spinner').evaluate(node => getComputedStyle(node).animationName)).toBe('none');
});
