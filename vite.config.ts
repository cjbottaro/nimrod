import { defineConfig } from 'vite';
import solid from 'vite-plugin-solid';

// Native capture/bubble order is part of the keyboard and modal contracts.
// Do not remount session owners on HMR.
export default defineConfig({
  plugins: [solid({ hot: false, solid: { delegateEvents: false } })],
  resolve: { dedupe: ['solid-js'] },
});
