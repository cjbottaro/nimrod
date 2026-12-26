import type { CardSource, ParallelCardData, ParallelCardPlugin, ReasoningCardPlugin, ToolCardData } from './card-plugin-api';
import { reasoningDomRenderer } from './pi/card-plugins/reasoning';
import { parallelDomRenderer } from './pi/card-plugins/parallel';
import type { ToolCardRenderer } from './pi/tool-card';
import type { CardRenderer } from './pi/card-renderer';
import { immutableSnapshot } from './pi/immutable-snapshot';
import { createCardSummary } from './pi/card-shell';
import { defaultToolRenderer } from './pi/card-plugins/tool';

/** View-local selection. The shared defaults never hold installed extension state. */
export interface TranscriptCardRenderers {
  selectReasoning(text: string, source?: Readonly<CardSource>): ReasoningCardPlugin;
  selectParallel(data: ParallelCardData, source?: Readonly<CardSource>): ParallelCardPlugin;
}
export const defaultCardRenderers: TranscriptCardRenderers = {
  selectReasoning: () => reasoningDomRenderer,
  selectParallel: () => parallelDomRenderer,
};

/** Overrides can omit the original content. Keep a lazy, host-owned disclosure
 * outside both mounted slots and independent of renderer failure/retirement. */
export function mountRawCardData(details: HTMLDetailsElement, label: string, lazy = false, dispatch?: (work: () => void, kind: 'raw-disclosure') => void,
  ports?: import('./pi/card-inspection').CardViewports, id = details.dataset.detailKey) {
  const doc = details.ownerDocument;
  const raw = doc.createElement('details');
  raw.className = 'tool-raw-inputs';
  const output = doc.createElement('pre');
  output.tabIndex = 0;
  output.setAttribute('aria-label', label);
  raw.append(createCardSummary(doc, label), output);
  details.append(raw);
  let data: string | ParallelCardData | undefined;
  let release: (() => void) | undefined;
  function refresh() {
    if (!raw.open || lazy && !details.open || data === undefined) {
      release?.(); release = undefined; output.textContent = ''; return;
    }
    const text = typeof data === 'string' ? data : JSON.stringify(data, null, 2);
    if (output.textContent !== text) output.textContent = text;
    release ??= ports?.bind(output, id, 'raw-data', () => false);
  }
  const toggle = () => dispatch ? dispatch(refresh, 'raw-disclosure') : refresh();
  raw.addEventListener('toggle', toggle);
  details.addEventListener('toggle', toggle);
  return {
    update(value: string | ParallelCardData) { data = value; refresh(); },
    dispose() { release?.(); data = undefined; raw.removeEventListener('toggle', toggle); details.removeEventListener('toggle', toggle); },
  };
}

export type HarnessCardRenderer = (data: Readonly<ToolCardData>) => ToolCardRenderer;
const renderers = new Map<string, HarnessCardRenderer>();
const genericToolRenderer: CardRenderer<ToolCardData> = {
  id: 'nimrod.tool', supports: () => true,
  mount() {
    const ordinary = defaultToolRenderer.mount();
    let native: unknown, nativeText = '';
    return { update(data, state) {
      if (state?.summaryOnly) { native = undefined; nativeText = ''; return ordinary.update(data); }
      // The normal DOM boundary already brands snapshots; untrusted mutable
      // callers are detached instead of being memoized by their own identity.
      const snapshot = immutableSnapshot(data.native);
      if (native !== snapshot) {
        native = snapshot;
        try { nativeText = native === undefined ? '' : JSON.stringify(native, null, 2) ?? String(native); }
        catch { nativeText = String(native); }
      }
      const presentation = ordinary.update(data);
      return nativeText ? { ...presentation, sections: [...presentation.sections, { key: 'native', label: 'Native details', text: nativeText }] } : presentation;
    }, dispose: () => ordinary.dispose() };
  },
};
export function registerCardRenderer(id: string, renderer: HarnessCardRenderer): void { renderers.set(id, renderer); }
/** Unknown integrations get literal/raw recovery, never another harness's specialized renderer. */
export function selectHarnessCard(data: Readonly<ToolCardData>): ToolCardRenderer {
  return renderers.get(data.source?.backend ?? 'pi')?.(data) ?? genericToolRenderer;
}
export const genericCards: HarnessCardRenderer = () => genericToolRenderer;
