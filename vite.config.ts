import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import solid from 'vite-plugin-solid';

// Native capture/bubble order is part of the keyboard and modal contracts.
// Do not remount session owners on HMR.
export default defineConfig({
  plugins: [solid({ hot: false, solid: { delegateEvents: false } })],
  define: { 'process.env.BABEL_TYPES_8_BREAKING': 'false' },
  resolve: {
    dedupe: ['solid-js'],
    alias: [
      { find: /^assert$/, replacement: fileURLToPath(new URL('./scripts/compiler-assert.cjs', import.meta.url)) },
      { find: '@nimrod/cards', replacement: fileURLToPath(new URL('./src/extension-cards.tsx', import.meta.url)) },
      { find: '@nimrod/layout', replacement: fileURLToPath(new URL('./src/extension-layout.tsx', import.meta.url)) },
    ],
  },
  build: { commonjsOptions: { include: [/node_modules/, /compiler-assert\.cjs$/] } },
  optimizeDeps: { esbuildOptions: { define: { 'process.env.BABEL_TYPES_8_BREAKING': 'false' } } },
});
