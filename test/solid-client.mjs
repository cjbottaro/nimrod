// Direct jsdom fixtures import the same client primitives as a webview.
// Switching every Node dependency to its browser build would also change
// transports, jsdom and fixture tooling, so scope the condition to Solid.
import { createRequire, registerHooks } from 'node:module';
import { fileURLToPath } from 'node:url';
import { compileSolid } from './solid-transform.ts';

const source = new URL('../src/', import.meta.url).href;
const requireHere = createRequire(import.meta.url);
registerHooks({
  load(url, context, next) {
    if (!url.startsWith(source) || !url.endsWith('.tsx')) return next(url, context);
    // Solid clones templates from a document. Fixture windows still own all
    // mounted nodes, events, focus and layout; never install a global window.
    if (!globalThis.document) {
      const { JSDOM } = requireHere('jsdom');
      globalThis.document = new JSDOM().window.document;
    }
    return { format: 'module', source: compileSolid(fileURLToPath(url)), shortCircuit: true };
  },
  resolve(specifier, context, next) {
    if (specifier === '@nimrod/cards' || specifier === '@nimrod/layout') {
      return next(new URL(`extension-${specifier.slice(8)}.tsx`, source).href, context);
    }
    if (specifier !== 'solid-js' && !specifier.startsWith('solid-js/')) return next(specifier, context);
    return next(specifier, { ...context, conditions: [...context.conditions, 'browser'] });
  },
});
