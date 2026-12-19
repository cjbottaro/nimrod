import { readFileSync } from 'node:fs';
import { build } from 'esbuild';
import { solidTransform } from './solid-transform';

export function webviewHtml(..._unused: unknown[]): string {
  return `<!doctype html><html><head><style>${readFileSync('src/pi/transcript.css', 'utf8')}\n${readFileSync('src/theme.css', 'utf8')}\n${readFileSync('src/typography.css', 'utf8')}\n${readFileSync('src/modal.css', 'utf8')}\n${readFileSync('src/utility-button.css', 'utf8')}</style></head><body>${readFileSync('src/pi/transcript.html', 'utf8')}</body></html>`;
}
let renderer: Promise<string> | undefined;
export function rendererBundle() {
  return renderer ??= build({ entryPoints: ['src/pi/webview-client.ts'], plugins: [solidTransform],
    bundle: true, format: 'iife', globalName: 'PiView', platform: 'browser', write: false }).then(result => result.outputFiles[0].text);
}
