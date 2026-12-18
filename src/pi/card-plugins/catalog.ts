import { ExtensionCardRegistry, matchesData, type ExtensionCardGroup } from '../../extension-card-registry';
import { selectHarnessCard } from '../../card-renderers';
import { pluginTargets, matchesTarget, pluginKinds, targetSpecificity } from '../../card-plugin-targets';
import { immutableSnapshot } from '../immutable-snapshot';
import type { CardPluginTarget, CardSource, CustomMessageCardPlugin, CustomMessageCardData, ParallelCardData } from '../../card-plugin-api';
import type { CardRenderer } from '../card-renderer';
import { presentationPlugin, type DomCardRenderer } from '../dom-card-renderer';
import type { ToolCardRenderer, ToolCardBlock } from '../tool-card';
import { defaultToolRenderer, rawToolPresentation } from './tool';
import { normalizedToolName } from './tool-input';
import { declarativeRenderer, parsePluginPackage, type PluginSettings } from './declarative';
import { parseExecutableManifest, importCardModule, executableRenderer, personalRenderer, personalCustomMessageRenderer } from './executable';

export interface PersonalBundles {
  entries: string[];
  plugins: { entry: string; source: string; cacheHit: boolean }[];
  warnings: string[];
}
export interface CatalogReport { personalLoaded: number; cacheHits: number; manifestLoaded: number; }
export interface ExecutablePluginHost {
  loadPersonal?(): Promise<PersonalBundles>;
  readModule(name: string, expectedManifest: string): Promise<string>;
  importModule?(source: string): Promise<unknown>;
}
interface PackageEntry { file: string; executable: boolean; personal?: boolean; targets?: readonly CardPluginTarget[]; }
interface ToolEntry extends PackageEntry { kind: 'tool'; tools: string[]; kinds?: readonly string[]; renderer: DomCardRenderer<ToolCardBlock>; }
interface CustomEntry extends PackageEntry { kind: 'custom'; renderer: CustomMessageCardPlugin; }
type Entry = ToolEntry | CustomEntry;

function targetMetadata(renderer: DomCardRenderer<ToolCardBlock>) {
  const targets = pluginTargets(renderer.targets), kinds = pluginKinds(renderer.kinds);
  if (kinds.length && !targets.some(target => target.backend !== 'pi')) throw new Error('Tool kinds require an explicitly targeted non-legacy integration');
  return { targets, kinds };
}
export class CardPluginCatalog {
  private readonly extensions = new ExtensionCardRegistry();
  setExtensions(groups: readonly ExtensionCardGroup[]): void { this.extensions.setExtensions(groups); }
  selectReasoning(text: string, source?: Readonly<CardSource>) { return this.extensions.selectReasoning(text, source); }
  selectParallel(data: ParallelCardData, source?: Readonly<CardSource>) { return this.extensions.selectParallel(data, source); }

  private generation = 0;
  private enabled = new Set<string>();
  private trusted = new Set<string>();
  private personal = new Set<string>();
  private autoLoad = true;
  private config: PluginSettings = { files: [], overrides: {}, trusted: [] };
  private packages = new Map<string, Entry>();

  async reload(config: PluginSettings, read: (name: string) => Promise<string>, report: (message: string) => void, host?: ExecutablePluginHost): Promise<CatalogReport | undefined> {
    const generation = ++this.generation;
    this.autoLoad = config.autoLoad !== false;
    this.enabled = new Set(config.files); this.trusted = new Set(config.trusted ?? []);
    const packages = new Map<string, Entry>();
    const errors: string[] = [];
    for (const file of config.files) {
      try {
        const text = await read(file);
        if (generation !== this.generation) return;
        if (new TextEncoder().encode(text).length > 256 * 1024) throw new Error('Card manifest exceeds 256 KiB');
        if (JSON.parse(text)?.apiVersion === 2) {
          const manifest = parseExecutableManifest(text);
          if (packages.has(manifest.id)) throw new Error(`Duplicate renderer ID ${manifest.id}`);
          if (!config.trusted?.includes(file)) throw new Error('Executable plugin requires explicit cards.trustedPlugins opt-in');
          if (!host) throw new Error('Executable module host unavailable');
          const source = await host.readModule(file, text);
          if (generation !== this.generation) return;
          const module = await (host.importModule ?? importCardModule)(source);
          if (generation !== this.generation) return;
          const renderer = executableRenderer(manifest, module);
          packages.set(manifest.id, { kind: 'tool', tools: manifest.tools, renderer, file, executable: true, ...targetMetadata(renderer) });
        } else {
          const pkg = parsePluginPackage(text);
          if (packages.has(pkg.id)) throw new Error(`Duplicate renderer ID ${pkg.id}`);
          const declaration = declarativeRenderer(pkg);
          const withRaw: CardRenderer<ToolCardBlock> = { ...declaration, mount() {
            const instance = declaration.mount();
            return { update(value) { const presentation = instance.update(value); return { ...presentation, sections: [...presentation.sections, ...rawToolPresentation(value).sections] }; }, dispose: () => instance.dispose() };
          } };
          packages.set(pkg.id, { kind: 'tool', tools: pkg.tools, renderer: presentationPlugin(withRaw), file, executable: false });
        }
      } catch (error) { errors.push(`${file}: ${String(error)}`); }
    }
    let personalLoaded = 0; let cacheHits = 0;
    const manifestLoaded = packages.size;
    if (this.autoLoad && host?.loadPersonal) {
      try {
        const result = await host.loadPersonal();
        if (generation !== this.generation) return;
        this.personal = new Set(result.entries);
        errors.push(...result.warnings);
        for (const item of result.plugins) {
          try {
            if (generation !== this.generation) return;
            const module = await (host.importModule ?? importCardModule)(item.source);
            if (generation !== this.generation) return;
            const custom = personalCustomMessageRenderer(module);
            const origin = { file: item.entry, executable: true, personal: true };
            let entry: Entry;
            if (custom) entry = { ...origin, kind: 'custom', renderer: custom, targets: pluginTargets(custom.targets) };
            else {
              const { renderer, tools } = personalRenderer(module);
              entry = { ...origin, kind: 'tool', renderer, tools, ...targetMetadata(renderer) };
            }
            const { id } = entry.renderer;
            if (packages.has(id)) throw new Error(`Duplicate renderer ID ${id}`);
            packages.set(id, entry);
            personalLoaded++; if (item.cacheHit) cacheHits++;
          } catch (error) { errors.push(`${item.entry}: ${String(error)}`); }
        }
      } catch (error) {
        if (generation !== this.generation) return;
        this.personal.clear(); errors.push(`Personal plugins: ${String(error)}`);
      }
    } else if (!this.autoLoad) this.personal.clear();
    if (generation !== this.generation) return;
    this.config = config; this.packages = packages;
    report(errors.join('\n'));
    return { personalLoaded, cacheHits, manifestLoaded };
  }

  dispose(): void { this.setExtensions([]); this.generation++; this.enabled.clear(); this.trusted.clear(); this.personal.clear(); this.packages.clear(); }

  /** Reload updates permissions before publishing replacement entries. Retained
   * entries must use current permissions for every managed callback. */
  private callbacksAllowed(entry: Entry): boolean {
    return !entry.executable || (entry.personal
      ? this.autoLoad && this.personal.has(entry.file)
      : this.enabled.has(entry.file) && this.trusted.has(entry.file));
  }

  select(data: Readonly<ToolCardBlock>): ToolCardRenderer {
    const extension = this.extensions.select(data);
    if (extension) return extension;
    const name = normalizedToolName(data.name);
    // Existing tool-only overrides belong to Pi. ACP never inherits a Pi match.
    const override = data.source && data.source.backend !== 'pi' ? undefined : Object.hasOwn(this.config.overrides, name) ? this.config.overrides[name] : undefined;
    if (override === 'nimrod.raw') return presentationPlugin({ id: 'nimrod.raw', supports: () => true, mount: () => ({ update: rawToolPresentation, dispose() {} }) });
    const bundled = selectHarnessCard(data);
    if (override === bundled.id || override === 'nimrod.tool') return override === 'nimrod.tool' ? presentationPlugin(defaultToolRenderer) : bundled;
    // ACP categories are intentionally broad. Select applicable candidates in a
    // deterministic order, then latch the chosen instance for its whole lifetime.
    // Pi's legacy first-name/explicit-override behavior is unchanged.
    const targeted = !!data.source && data.source.backend !== 'pi';
    const matchesMetadata = (entry: Entry): entry is ToolEntry => entry.kind === 'tool' && matchesTarget(entry.targets ?? [{ backend: 'pi' }], data)
      && (entry.tools.includes(name) || targeted && !!entry.kinds?.includes(data.kind || 'other'));
    const candidates = [...this.packages.values()].filter(matchesMetadata);
    if (targeted) candidates.sort((a, b) => targetSpecificity(b.targets ?? [], data) - targetSpecificity(a.targets ?? [], data)
      || Number(b.tools.includes(name)) - Number(a.tools.includes(name)));
    let snapshot: Readonly<ToolCardBlock> | undefined;
    const applicable = (entry: ToolEntry) => this.callbacksAllowed(entry)
      && matchesData(entry.renderer, () => snapshot ??= immutableSnapshot(data));
    const entry = override ? this.packages.get(override) : candidates.find(applicable);
    if (entry && matchesMetadata(entry)) {
      if (!entry.executable) return entry.renderer;
      // Fixed renderer selection, but managed work must still honor current package trust.
      return { ...entry.renderer, supports: value => this.callbacksAllowed(entry) && entry.renderer.supports(value) };
    }
    if (override) return { apiVersion: 2, id: override, supports: () => false, mount() { throw new Error('Missing or incompatible renderer'); } };
    return bundled;
  }

  selectCustomMessage(data: Readonly<CustomMessageCardData>): CustomMessageCardPlugin | undefined {
    const extension = this.extensions.selectCustomMessage(data);
    if (extension) return extension;
    const candidates = [...this.packages.values()].filter((entry): entry is CustomEntry => entry.kind === 'custom'
      && entry.renderer.customTypes.includes(data.customType) && matchesTarget(entry.targets ?? [], data));
    candidates.sort((a, b) => targetSpecificity(b.targets ?? [], data) - targetSpecificity(a.targets ?? [], data));
    let snapshot: Readonly<CustomMessageCardData> | undefined;
    const entry = candidates.find(entry => this.callbacksAllowed(entry)
      && matchesData(entry.renderer, () => snapshot ??= immutableSnapshot(data)));
    if (entry) return { ...entry.renderer, supports: value => this.callbacksAllowed(entry) && entry.renderer.supports(value) };
  }
}
