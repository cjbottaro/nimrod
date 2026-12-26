import type {
  CardPlugin, CardPluginContext, CardSource, CustomMessageCardData, CustomMessageCardPlugin,
  ExtensionCard, ParallelCardData, ParallelCardPlugin, ReasoningCardPlugin, ToolCardData,
} from './card-plugin-api';
import { pluginKinds, pluginTargets, targetSpecificity } from './card-plugin-targets';
import { defaultCardRenderers, type TranscriptCardRenderers } from './card-renderers';
import { immutableSnapshot } from './pi/immutable-snapshot';
import { normalizedToolName } from './pi/card-plugins/tool-input';

export type ExtensionCardGroup = { id: string; scope: string; cards: readonly ExtensionCard[] };

export function validateExtensionCards(cards: unknown): asserts cards is readonly ExtensionCard[] {
  if (!Array.isArray(cards)) throw new Error('Extension cards must be an array');
  const ids = new Set<string>();
  for (const card of cards) {
    if (!card || typeof card !== 'object' || Array.isArray(card) || card.apiVersion !== 2 ||
        typeof card.id !== 'string' || !/^[a-z][a-z0-9_-]*(?:\.[a-z0-9_-]+)+$/.test(card.id) || card.id.startsWith('nimrod.'))
      throw new Error('Invalid or reserved extension card identity (expected card API v2)');
    if (ids.has(card.id)) throw new Error(`Duplicate extension card ID ${card.id}`);
    ids.add(card.id);
    if (card.lazyBody !== undefined && card.lazyBody !== true) throw new Error(`Invalid lazyBody for ${card.id}`);
    if (typeof card.mount !== 'function' || typeof card.supports !== 'function' ||
        card.matches !== undefined && typeof card.matches !== 'function') throw new Error(`Invalid callbacks for ${card.id}`);
    const targets = pluginTargets(card.targets);
    if ('kind' in card) {
      if (!['reasoning', 'parallel'].includes(card.kind) || 'customTypes' in card || 'tools' in card || 'kinds' in card || 'allTools' in card)
        throw new Error(`Invalid card kind or conflicting selectors for ${card.id}`);
    } else if ('customTypes' in card) {
      if ('tools' in card || 'kinds' in card || 'allTools' in card) throw new Error('Custom message cards cannot select tools');
      selectors(card.customTypes, /^[^\s\u0000-\u001f\u007f]{1,128}$/, 'custom message types');
    } else {
      const kinds = pluginKinds(card.kinds);
      if (kinds.length && !targets.some(target => target.backend !== 'pi'))
        throw new Error('Tool kinds require an explicitly targeted non-legacy integration');
      if (card.allTools !== undefined && (card.allTools !== true || !card.targets || card.tools !== undefined || kinds.length))
        throw new Error('All-tools fallback requires explicit targets and no other selectors');
      if ((!kinds.length && !card.allTools) || card.tools !== undefined) selectors(card.tools, /^[a-z0-9_-]+$/, 'tool names');
    }
  }
}

function selectors(value: unknown, pattern: RegExp, label: string): void {
  if (!Array.isArray(value) || !value.length || value.length > 50 || new Set(value).size !== value.length ||
      Array.from(value).some(item => typeof item !== 'string' || !pattern.test(item))) throw new Error(`Invalid card ${label}`);
}

export function matchesData<Data>(renderer: CardPlugin<Data>, snapshot: () => Readonly<Data>): boolean {
  try {
    if (!renderer.matches) return true;
    const result: unknown = renderer.matches(snapshot());
    if (result && typeof (result as { then?: unknown }).then === 'function') {
      void Promise.resolve(result).catch(() => {});
      return false;
    }
    return result === true;
  } catch { return false; }
}

// Retirement deliberately uses the controller's normal compatibility failure
// path. It aborts managed work and switches to the last immutable raw snapshot
// in place, even in a hidden view. This is not a renderer fault to report.
export const retiredCard = new Error('Extension card retired');

type Revoke = () => () => void;

function bind<Data>(plugin: CardPlugin<Data>, scope: string, revoke: Revoke[]): CardPlugin<Data> {
  let current: CardPlugin<Data> | undefined = plugin;
  const contexts = new Set<CardPluginContext>();
  let retiring = false;
  revoke.push(() => {
    current = undefined;
    retiring = true;
    return () => {
      for (const context of contexts) {
        try { context.mutate(() => {}); } catch { /* isolate a broken view */ }
      }
      contexts.clear();
      retiring = false;
    };
  });
  return {
    apiVersion: 2, id: plugin.id, lazyBody: plugin.lazyBody, targets: pluginTargets(plugin.targets),
    matches: plugin.matches ? data => current?.matches?.(data) ?? false : undefined,
    supports(data) {
      if (retiring) throw retiredCard;
      return current?.supports(data) ?? false;
    },
    mount(context) {
      if (!current) throw retiredCard;
      contexts.add(context);
      const { summary, body } = context;
      summary.dataset.extensionScope = body.dataset.extensionScope = scope;
      context.signal.addEventListener('abort', () => {
        contexts.delete(context);
        delete summary.dataset.extensionScope;
        delete body.dataset.extensionScope;
      }, { once: true });
      return current.mount(context);
    },
  };
}

class Activation {
  readonly tools: CardPlugin[] = [];
  readonly custom: CustomMessageCardPlugin[] = [];
  readonly reasoning: ReasoningCardPlugin[] = [];
  readonly parallel: ParallelCardPlugin[] = [];
  readonly revoke: Revoke[] = [];
  constructor(readonly group: ExtensionCardGroup) {
    const { scope, cards } = group;
    for (const card of cards) {
      if ('kind' in card) {
        if (card.kind === 'reasoning') this.reasoning.push({ ...bind<string>(card, scope, this.revoke), kind: card.kind });
        else this.parallel.push({ ...bind<ParallelCardData>(card, scope, this.revoke), kind: card.kind });
      } else if ('customTypes' in card) {
        this.custom.push({ ...bind<CustomMessageCardData>(card, scope, this.revoke), customTypes: [...card.customTypes] });
      } else {
        this.tools.push({ ...bind<ToolCardData>(card, scope, this.revoke), tools: card.tools && [...card.tools], kinds: pluginKinds(card.kinds), allTools: card.allTools });
      }
    }
  }
}

/** One catalog per project window. Group precedence is authoritative; within
 * a group prefer concrete source/agent, then name over category, then order. */
export class ExtensionCardRegistry implements TranscriptCardRenderers {
  private groups: Activation[] = [];

  setExtensions(groups: readonly ExtensionCardGroup[]): void {
    const previous = new Set(this.groups);
    const next: Activation[] = [];
    for (const { id, scope, cards } of groups) {
      try {
        const retained = this.groups.find(({ group }) => group.id === id && group.scope === scope &&
          group.cards.length === cards.length && group.cards.every((card, i) => card === cards[i]));
        if (retained) { previous.delete(retained); next.push(retained); continue; }
        validateExtensionCards(cards);
        next.push(new Activation({ id, scope, cards: [...cards] }));
      } catch { /* activation reports validation errors; skip a subsequently mutated package */ }
    }
    this.groups = next;
    // Revoke every callback before running even the first disposer: cleanup
    // can synchronously dispatch events to other, not-yet-disposed cards.
    const releases = [...previous].flatMap(group => group.revoke.map(revoke => revoke()));
    for (const release of releases) release();
  }

  private selectFor<Data, Plugin extends CardPlugin<Data>>(data: Readonly<Data>, source: Readonly<CardSource> | undefined,
    entries: (group: Activation) => readonly Plugin[], rank: (plugin: Plugin) => number = () => 1): Plugin | undefined {
    let snapshot: Readonly<Data> | undefined;
    for (const group of this.groups) {
      const candidates = [];
      for (const plugin of entries(group)) {
        const selector = rank(plugin);
        if (!selector) continue;
        const target = targetSpecificity(plugin.targets!, { source });
        if (target) candidates.push({ plugin, selector, target });
      }
      candidates.sort((a, b) => b.target - a.target || b.selector - a.selector);
      for (const { plugin } of candidates) {
        if (matchesData<Data>(plugin, () => snapshot ??= immutableSnapshot(data))) return plugin;
      }
    }
  }

  select(data: Readonly<ToolCardData>): CardPlugin | undefined {
    if (!this.groups.length) return;
    const name = normalizedToolName(data.name);
    return this.selectFor<ToolCardData, CardPlugin>(data, data.source, group => group.tools, plugin =>
      plugin.tools?.includes(name) ? 3 :
        data.source && data.source.backend !== 'pi' && plugin.kinds?.includes(data.kind || 'other') ? 2 : plugin.allTools ? 1 : 0);
  }

  selectCustomMessage(data: Readonly<CustomMessageCardData>): CustomMessageCardPlugin | undefined {
    return this.selectFor<CustomMessageCardData, CustomMessageCardPlugin>(data, data.source, group => group.custom,
      plugin => Number(plugin.customTypes.includes(data.customType)));
  }

  selectReasoning(text: string, source?: Readonly<CardSource>): ReasoningCardPlugin {
    return this.selectFor<string, ReasoningCardPlugin>(text, source, group => group.reasoning)
      ?? defaultCardRenderers.selectReasoning(text, source);
  }

  selectParallel(data: ParallelCardData, source?: Readonly<CardSource>): ParallelCardPlugin {
    return this.selectFor<ParallelCardData, ParallelCardPlugin>(data, source, group => group.parallel)
      ?? defaultCardRenderers.selectParallel(data, source);
  }
}
