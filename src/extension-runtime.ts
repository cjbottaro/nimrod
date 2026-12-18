import * as solid from 'solid-js';
import * as store from 'solid-js/store';
import * as web from 'solid-js/web';
import * as sdk from './extension-sdk';
import * as cards from './extension-cards';
import * as layout from './extension-layout';
import { ui } from './extension-ui';
import type { ExtensionModule } from './extension-api';

const imports = Object.freeze({
  '@nimrod/sdk': sdk, '@nimrod/ui': ui, '@nimrod/cards': cards, '@nimrod/layout': layout, 'solid-js': solid,
  'solid-js/store': store, 'solid-js/web': web,
});
interface Output { code: string; css: string }
interface Compiled {
  instantiate(modules: typeof imports): { default?: ExtensionModule; activate?: ExtensionModule['activate'] };
  css: string;
}

function transform(entry: string, files: Record<string, string>, signal: AbortSignal) {
  return new Promise<Output>((resolve, reject) => {
    signal.throwIfAborted();
    const worker = new Worker(new URL('./extension-worker.ts', import.meta.url), { type: 'module' });
    const stop = () => {
      signal.removeEventListener('abort', abort);
      worker.terminate();
    };
    const abort = () => { stop(); reject(new Error('Extension compilation cancelled')); };
    signal.addEventListener('abort', abort, { once: true });
    worker.onerror = event => {
      event.preventDefault(); stop();
      reject(new Error(event.message || 'Unable to load the extension compiler'));
    };
    worker.onmessageerror = () => { stop(); reject(new Error('Extension compiler response unavailable')); };
    worker.onmessage = ({ data }: MessageEvent<Output & { error?: string }>) => {
      stop();
      if (data.error) reject(new Error(data.error));
      else resolve(data);
    };
    try { worker.postMessage({ entry, files }); } catch (error) { stop(); reject(error); }
  });
}

// Window-local cache: never persist executable artifacts in webview storage.
// Only static factories are retained, never module instances, closures or UI.
// The host build (and thus its compiler and SDK ABI) is fixed for this window.
export function createExtensionLoader(compile = transform, load = importFactory) {
  const cached = new Map<string, { snapshot: string; factory: Compiled }>();
  return async (fingerprint: string, entry: string, files: Record<string, string>, signal: AbortSignal) => {
    signal.throwIfAborted();
    const snapshot = JSON.stringify([entry, files]);
    const hit = cached.get(fingerprint);
    let factory: Compiled;
    if (hit?.snapshot === snapshot) {
      factory = hit.factory;
    } else {
      const output = await compile(entry, files, signal);
      signal.throwIfAborted();
      factory = await load(output);
      signal.throwIfAborted();
    }
    cached.delete(fingerprint);
    cached.set(fingerprint, { snapshot, factory });
    if (cached.size > 8) cached.delete(cached.keys().next().value!);
    // Source modules may register Solid resources before activate() is called.
    // Never attach those to the caller's owner or to the cached factory.
    return solid.createRoot(dispose => {
      signal.addEventListener('abort', dispose, { once: true });
      try {
        const exports = factory.instantiate(imports);
        return { module: exports.default ?? exports as ExtensionModule, css: factory.css };
      } catch (error) {
        signal.removeEventListener('abort', dispose);
        dispose();
        throw error;
      }
    }, null);
  };
}

async function importFactory(output: Output): Promise<Compiled> {
  const url = URL.createObjectURL(new Blob([output.code], { type: 'text/javascript' }));
  try {
    const { instantiate } = await import(/* @vite-ignore */ url);
    if (typeof instantiate !== 'function') throw new Error('Invalid compiled extension');
    return { instantiate, css: output.css };
  } finally { URL.revokeObjectURL(url); }
}

export const loadPackage = createExtensionLoader();
