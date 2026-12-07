import { copyFile, mkdir, readFile, readdir, rm } from 'node:fs/promises';

const packagePath = 'node_modules/@anthropic-ai/claude-agent-sdk/';
const source = new URL(`../${packagePath}`, import.meta.url);
const resources = new URL('../src-tauri/resources/claude/', import.meta.url);
const target = new URL(packagePath, resources);
const manifest = JSON.parse(await readFile(new URL('package.json', source), 'utf8'));
if (manifest.name !== '@anthropic-ai/claude-agent-sdk' || manifest.version !== '0.3.336')
  throw new Error('Unexpected Claude Agent SDK release');

// The root entry inlines runtime peers. Stage only JS and metadata from the SDK
// itself, never its optional sibling packages containing native Claude binaries.
await rm(resources, { recursive: true, force: true });
await mkdir(target, { recursive: true });
const files = (await readdir(source, { withFileTypes: true }))
  .filter(entry => entry.isFile() && /\.(?:mjs|js|json|md)$/.test(entry.name))
  .map(entry => entry.name);
for (const required of ['sdk.mjs', 'package.json', 'LICENSE.md']) {
  if (!files.includes(required)) throw new Error(`Incomplete Claude Agent SDK: missing ${required}`);
}
for (const file of files) await copyFile(new URL(file, source), new URL(file, target));
await copyFile(new URL('../claude/bridge.mjs', import.meta.url), new URL('bridge.mjs', resources));
