import { expect, test } from '@playwright/test';
import { demoFixture, visible } from './demo-fixture';

test('a linked image opens in a snug viewer with hover controls and copies natural-size PNG pixels', async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 520 });
  const demo = await demoFixture(page, {}, [], undefined, undefined, { enforceCsp: true });
  try {
    const href = 'file:///home/fixture/project/Art/front.png';
    await page.evaluate(async href => {
      type FixtureWindow = Window & {
        __TAURI_INTERNALS__: { invoke(command: string, args: Record<string, unknown>): Promise<unknown> };
        __fixtureChannels: Record<string, { onmessage(packet: unknown): void }>;
        __fixtureCopiedImage?: number[];
        __fixtureFinishCopy?: () => void;
      };
      const state = window as unknown as FixtureWindow;
      const canvas = document.createElement('canvas'); canvas.width = 1600; canvas.height = 2400;
      const ctx = canvas.getContext('2d')!;
      ctx.fillStyle = '#4787d1'; ctx.fillRect(0, 0, canvas.width, canvas.height);
      const original = new Uint8Array(await (await new Promise<Blob>(resolve => canvas.toBlob(blob => resolve(blob!)))).arrayBuffer());
      const bytes = new Uint8Array(original.length + 1); bytes.set(original, 1);
      const ipc = state.__TAURI_INTERNALS__;
      const invoke = ipc.invoke.bind(ipc);
      ipc.invoke = async (command, args) => {
        if (command === 'read_transcript_image_preview' && args.href === href && args.remote === false) return bytes.buffer;
        if (command === 'plugin:clipboard-manager|write_image') {
          state.__fixtureCopiedImage = args.image as number[];
          return new Promise<void>(resolve => { state.__fixtureFinishCopy = resolve; });
        }
        return invoke(command, args);
      };
      Object.values(state.__fixtureChannels)[0].onmessage({ kind: 'rpc', value: { type: 'message_end', message: {
        role: 'assistant', timestamp: 1, content: `- **Front:** [front.png](${href})\n- **Side:** [side.png](${href})`,
      } } });
    }, href);

    const preview = page.locator(visible('messages')).getByRole('button', { name: 'Open image preview: front.png' });
    await expect(preview).toBeVisible();
    const second = page.locator(visible('messages')).getByRole('button', { name: 'Open image preview: side.png' });
    await expect(second).toBeVisible();
    const frontBox = (await preview.boundingBox())!;
    const sideBox = (await second.boundingBox())!;
    expect(sideBox.y - (frontBox.y + frontBox.height)).toBeGreaterThanOrEqual(8);
    await page.mouse.move(0, 0);
    const quickCopy = page.getByRole('button', { name: 'Copy image: front.png', exact: true });
    await expect(quickCopy).toHaveCSS('opacity', '0');
    await preview.hover();
    await expect(quickCopy).toHaveCSS('opacity', '1');
    const quickCopyPath = await quickCopy.locator('svg path').getAttribute('d');
    await expect(quickCopy).toHaveCSS('width', '22px');
    const thumb = (await preview.boundingBox())!;
    const quick = (await quickCopy.boundingBox())!;
    expect(quick.x + quick.width).toBeCloseTo(thumb.x + thumb.width - 2);
    expect(quick.y).toBeCloseTo(thumb.y + 2);
    await quickCopy.click();
    await expect(quickCopy).toHaveAttribute('title', 'Copying…');
    await expect.poll(() => page.evaluate(() => {
      const bytes = (window as unknown as { __fixtureCopiedImage?: number[] }).__fixtureCopiedImage;
      if (!bytes) return;
      const png = new DataView(Uint8Array.from(bytes).buffer);
      return [png.getUint32(16), png.getUint32(20)];
    })).toEqual([1600, 2400]);
    await page.evaluate(() => {
      const state = window as unknown as { __fixtureFinishCopy(): void; __fixtureCopiedImage?: number[] };
      state.__fixtureFinishCopy();
      delete state.__fixtureCopiedImage;
    });
    await expect(quickCopy).toHaveAttribute('title', 'Copied to clipboard');
    await page.mouse.move(0, 0);
    await expect(quickCopy).toHaveCSS('opacity', '0');
    const viewer = page.getByRole('dialog', { name: 'Image preview: front.png' });
    await expect(viewer).not.toBeVisible();
    await preview.click({ position: { x: 5, y: 40 } });
    const copy = viewer.getByRole('button', { name: 'Copy image' });
    const image = viewer.getByRole('img');
    await expect(image).toBeVisible();
    await expect(viewer).toHaveCSS('height', '416px'); // 80% of the viewport, including frame.
    await expect(viewer).toHaveCSS('width', '258px'); // Portrait width plus frame, allowing for the title bar.
    await expect(image).toHaveAttribute('draggable', 'false');
    const titleBar = viewer.locator('.image-preview-title');
    const title = (await titleBar.boundingBox())!;
    await page.mouse.move(title.x + 20, title.y + title.height / 2);
    await page.mouse.down();
    await page.mouse.move(title.x + 64, title.y + title.height / 2 + 22, { steps: 4 });
    await page.mouse.up();
    await expect(viewer).toHaveCSS('left', '44px');
    await expect(viewer).toHaveCSS('top', '22px');
    const actions = viewer.locator('.image-preview-actions');
    await page.mouse.move(0, 0);
    await expect(actions).toHaveCSS('opacity', '0');
    await image.hover();
    await expect(actions).toHaveCSS('opacity', '1');
    const imageBox = (await image.boundingBox())!;
    const copyBox = (await copy.boundingBox())!;
    expect(copyBox.y + copyBox.height).toBeLessThan(imageBox.y);
    expect(copyBox.x + copyBox.width).toBeLessThan(imageBox.x + imageBox.width);
    expect(quickCopyPath).toBeTruthy();
    await expect(copy.locator('svg path')).toHaveAttribute('d', quickCopyPath!);
    await copy.click();
    await expect(copy).toHaveAttribute('title', 'Copying…');
    await expect.poll(() => page.evaluate(() => {
      const bytes = (window as unknown as { __fixtureCopiedImage?: number[] }).__fixtureCopiedImage;
      if (!bytes) return;
      const png = new DataView(Uint8Array.from(bytes).buffer);
      return [png.getUint32(0), png.getUint32(16), png.getUint32(20)];
    })).toEqual([0x89504e47, 1600, 2400]);
    await page.evaluate(() => (window as unknown as { __fixtureFinishCopy(): void }).__fixtureFinishCopy());
    await expect(copy).toHaveAttribute('title', 'Copied to clipboard');
    await page.mouse.move(0, 0);
    await expect(actions).toHaveCSS('opacity', '0');
    await image.hover();
    await viewer.getByRole('button', { name: 'Close image preview' }).click();
    await expect(viewer).not.toBeVisible();
    await page.mouse.move(0, 0);
    await expect(quickCopy).toHaveCSS('opacity', '0');
    await expect(preview).toHaveCSS('outline-style', 'none');
    await preview.focus();
    await expect(preview).toHaveCSS('outline-style', 'none');
    await preview.click();
    await expect(viewer).toHaveCSS('left', '0px');
    await expect(viewer).toHaveCSS('top', '0px');
    await page.mouse.move(0, 0);
    await page.keyboard.press('Tab');
    await expect(copy).toBeFocused();
    await expect(actions).toHaveCSS('opacity', '1');
    await page.keyboard.press('Escape');
    await expect(viewer).not.toBeVisible();
    await expect(quickCopy).toHaveCSS('opacity', '0');
    expect(demo.errors).toEqual([]);
  } finally { await demo.close(); }
});
