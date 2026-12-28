import type { CustomMessageCardData, CustomMessageCardPlugin } from '../../card-plugin-api';
import { pluginKinds, pluginTargets } from '../../card-plugin-targets';
import type { DomCardRenderer } from '../dom-card-renderer';
import type { ToolCardBlock } from '../tool-card';

function pluginId(value: unknown): value is string {
  return typeof value === 'string' && /^[a-z][a-z0-9_-]*(?:\.[a-z0-9_-]+)+$/.test(value) && !value.startsWith('nimrod.');
}

export interface ExecutableManifest { apiVersion: 2; id: string; tools: string[]; entry: string; }
export function parseExecutableManifest(text: string): ExecutableManifest {
  if (new TextEncoder().encode(text).length > 256 * 1024) throw new Error('Card manifest exceeds 256 KiB');
  const value = JSON.parse(text) as Partial<ExecutableManifest>;
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(key => !['apiVersion', 'id', 'tools', 'entry'].includes(key))) throw new Error('Invalid executable card manifest');
  if (value.apiVersion !== 2) throw new Error('Unsupported card plugin API version');
  if (!pluginId(value.id)) throw new Error('Invalid or reserved card plugin ID');
  if (!Array.isArray(value.tools) || !value.tools.length || value.tools.length > 50 || value.tools.some(name => typeof name !== 'string' || !/^[a-z0-9_-]+$/.test(name)) || new Set(value.tools).size !== value.tools.length) throw new Error('Invalid executable tool matching');
  if (typeof value.entry !== 'string' || value.entry.length > 128 || !/^[a-zA-Z0-9][a-zA-Z0-9._-]*\.(?:js|mjs)$/.test(value.entry)) throw new Error('Executable entry must be a local JS filename, not a path or URL');
  return value as ExecutableManifest;
}

export function personalRenderer(module: unknown): { renderer: DomCardRenderer<ToolCardBlock>; tools: string[] } {
  const definition = module && typeof module === 'object' ? (module as { default?: unknown }).default : undefined;
  if (!definition || typeof definition !== 'object') throw new Error('Personal source must default-export a card plugin');
  const candidate = definition as { apiVersion?: unknown; id?: unknown; tools?: unknown; kinds?: unknown; targets?: unknown };
  const kinds = pluginKinds(candidate.kinds);
  if (kinds.length && !pluginTargets(candidate.targets).some(target => target.backend !== 'pi')) throw new Error('Tool kinds require an explicitly targeted non-legacy integration');
  if (candidate.tools === undefined && kinds.length) {
    // Personal sources can select categories without pretending those are tool
    // names. Legacy manifests keep their existing nonempty-tools schema.
    if (candidate.apiVersion !== 2 || !pluginId(candidate.id)) throw new Error('Invalid personal card plugin identity');
    const manifest: ExecutableManifest = { apiVersion: 2, id: candidate.id, tools: [], entry: 'personal.js' };
    return { renderer: executableRenderer(manifest, module), tools: [] };
  }
  const manifest = parseExecutableManifest(JSON.stringify({ apiVersion: candidate.apiVersion, id: candidate.id, tools: candidate.tools, entry: 'personal.js' }));
  return { renderer: executableRenderer(manifest, module), tools: manifest.tools };
}

/** Custom messages are opt-in personal source plugins; manifest selectors stay tool-only. */
export function personalCustomMessageRenderer(module: unknown): CustomMessageCardPlugin | undefined {
  const definition = module && typeof module === 'object' ? (module as { default?: unknown }).default : undefined;
  if (!definition || typeof definition !== 'object' || !('customTypes' in definition)) return undefined;
  if ('tools' in definition || 'kinds' in definition) throw new Error('Custom message plugins cannot declare tools or kinds');
  const { customTypes } = definition;
  if (!Array.isArray(customTypes) || !customTypes.length || customTypes.length > 50
      || customTypes.some(type => typeof type !== 'string' || !/^[^\s\u0000-\u001f\u007f]{1,128}$/.test(type))
      || new Set(customTypes).size !== customTypes.length) throw new Error('Invalid custom message types');
  if (!('id' in definition) || !pluginId(definition.id)) throw new Error('Invalid or reserved card plugin ID');
  return { ...executableRenderer<CustomMessageCardData>({ id: definition.id }, module), customTypes: [...customTypes] };
}

/** Evaluate already-bundled trusted ESM; compilation, when needed, is native. */
export async function importCardModule(source: string): Promise<unknown> {
  if (typeof source !== 'string' || new TextEncoder().encode(source).length > 1024 * 1024) throw new Error('Card module exceeds 1 MiB');
  const url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      import(/* @vite-ignore */ url),
      new Promise<never>((_resolve, reject) => { timer = setTimeout(() => reject(new Error('Card module import timed out')), 5000); }),
    ]);
  } finally { if (timer !== undefined) clearTimeout(timer); URL.revokeObjectURL(url); }
}

export function executableRenderer<Data = ToolCardBlock>(manifest: Pick<ExecutableManifest, 'id'>, module: unknown): DomCardRenderer<Data> {
  const renderer = module && typeof module === 'object' ? (module as { default?: unknown }).default : undefined;
  if (!renderer || typeof renderer !== 'object') throw new Error('Card module must default-export a renderer');
  const candidate = renderer as Partial<DomCardRenderer<Data>>;
  if (candidate.lazyBody !== undefined && candidate.lazyBody !== true) throw new Error('Invalid card lazyBody option');
  if (candidate.apiVersion !== 2 || candidate.id !== manifest.id || typeof candidate.supports !== 'function' || typeof candidate.mount !== 'function' || candidate.matches !== undefined && typeof candidate.matches !== 'function') throw new Error('Card module API/identity does not match manifest');
  return candidate as DomCardRenderer<Data>;
}
