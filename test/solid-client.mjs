// Direct jsdom fixtures import the same client primitives as a webview.
// Switching every Node dependency to its browser build would also change
// transports, jsdom and fixture tooling, so scope the condition to Solid.
import { registerHooks } from 'node:module';
registerHooks({
  resolve(specifier, context, next) {
    if (specifier !== 'solid-js' && !specifier.startsWith('solid-js/')) return next(specifier, context);
    return next(specifier, { ...context, conditions: [...context.conditions, 'browser'] });
  },
});
