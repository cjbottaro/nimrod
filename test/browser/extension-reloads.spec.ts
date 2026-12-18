import { expect, test } from '@playwright/test';
import type { Discovery } from '../../src/extension-activation';
import { demoFixture } from './demo-fixture';

interface Probe {
  factories: WeakRef<object>[];
  instances: WeakRef<object>[];
  controls: WeakRef<object>[];
  activated: number;
  disposed: number;
  outstanding: Set<string>;
}
type ProbeWindow = Window & { probe: Probe };

// Opt-in: GC is diagnostic, never a timing or collection guarantee. Instrument
// the test's Blob factories only; don't add probes to production modules.
if (process.env.NIMROD_RELOAD_PROBE) test('extension reload retention beyond the factory cache', async ({ page }) => {
  test.setTimeout(120_000);
  await page.addInitScript(() => {
    const probe: Probe = { factories: [], instances: [], controls: [], activated: 0, disposed: 0, outstanding: new Set() };
    (window as unknown as ProbeWindow).probe = probe;
    const create = URL.createObjectURL, revoke = URL.revokeObjectURL;
    URL.createObjectURL = blob => {
      if (!(blob instanceof Blob) || blob.type !== 'text/javascript') return create(blob);
      const url = create(new Blob([blob, '\nif (typeof instantiate === "function") window.probe.factories.push(new WeakRef(instantiate));'], { type: blob.type }));
      probe.outstanding.add(url);
      return url;
    };
    URL.revokeObjectURL = url => { probe.outstanding.delete(url); revoke(url); };
  });
  const source = (version: number): Discovery => ({
    slot: 'reload-probe', fingerprint: 'approved-' + version, trusted: true,
    manifest: { version: 2, entry: 'main.ts', name: 'Reload probe', id: 'reload-probe' },
    files: {
      'style.css': '.probe { display: flex }',
      'main.ts': `import './style.css';
        export function activate() {
          const probe = window.probe;
          const instance = { version: ${version}, dispose() { probe.disposed++; } };
          probe.instances.push(new WeakRef(instance));
          probe.controls.push(new WeakRef({}));
          probe.activated++;
          return instance;
        }`,
    },
  });
  const extensions = [source(0)];
  const demo = await demoFixture(page, {}, [], undefined, undefined, { extensions, enforceCsp: true });
  try {
    const counts = () => page.evaluate(() => {
      const { activated, disposed, outstanding, factories } = (window as unknown as ProbeWindow).probe;
      return { activated, disposed, urls: outstanding.size, imports: factories.length,
        sheets: document.querySelectorAll('style[data-extension-styles]').length };
    });
    async function reload() {
      await page.keyboard.press('ControlOrMeta+Shift+P');
      const input = page.getByRole('combobox', { name: 'Search commands' });
      await input.fill('Reload customizations');
      await input.press('Enter');
    }
    async function sample() {
      await page.requestGC();
      await page.requestGC();
      const retained = await page.evaluate(() => {
        const probe = (window as unknown as ProbeWindow).probe;
        const count = (refs: WeakRef<object>[]) => refs.filter(ref => ref.deref() !== undefined).length;
        return { factories: count(probe.factories), instances: count(probe.instances), controls: count(probe.controls) };
      });
      console.log('RELOAD_RETENTION ' + JSON.stringify({ ...await counts(), retained }));
    }
    await expect.poll(counts).toEqual({ activated: 1, disposed: 0, urls: 0, imports: 1, sheets: 1 });
    // Two unchanged reloads, then three times the cache capacity in edits.
    for (let i = 1; i <= 26; i++) {
      const version = Math.max(i - 2, 0);
      extensions[0] = source(version);
      await reload();
      await expect.poll(counts).toEqual({ activated: i + 1, disposed: i, urls: 0, imports: version + 1, sheets: 1 });
      if (i === 2 || version === 8 || version === 16 || version === 24) await sample();
    }
    extensions.length = 0;
    await reload();
    await expect.poll(counts).toEqual({ activated: 27, disposed: 27, urls: 0, imports: 25, sheets: 0 });
    await sample();
    expect(demo.errors).toEqual([]);
  } finally { await demo.close(); }
});
