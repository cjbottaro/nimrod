import { toolImagePreview, type ToolImageSource } from '../tool-image-preview';
import type { ToolCardData } from '../card-plugin-api';
import { mountCardPresentation } from './card-presentation-view';
import { definePresentationPlugin, isPresentationPlugin, constrainWebLinks } from '../card-plugin-ui';
import { isSafeLink } from './safe-markdown';
import { renderConsoleOutput, clearConsoleOutput, consoleOutputIsLiteral } from './console-output';
import { renderLiteralOutput, clearLiteralOutput } from './literal-output';
import { immutableSnapshot } from './immutable-snapshot';
import { sectionOutputSource, sameOutputAppend, type OutputSource } from './output-source';
import { validatePresentation, type CardPresentation, type CardRenderer, type CardSection } from './card-renderer';

import type { CardPlugin as DomCardRenderer, CardPluginInstance as DomCardInstance, CardPluginContext, CardUpdateState } from '../card-plugin-api';
export type { CardPlugin as DomCardRenderer, CardPluginInstance as DomCardInstance, CardPluginContext, CardUpdateState } from '../card-plugin-api';
/** View-local inspection memory. Never retain a node or a plugin instance. */
export interface CardInspection {
  parallelOpen?: boolean;
  input?: boolean;
  recovery?: boolean;
  output?: boolean;
  positions?: Map<string, { top: number; left: number; follow: boolean }>;
}
export interface CardDomHost {
  inspection?: (key: string) => CardInspection;
  /** Transcript shells own disclosure; standalone presentation consumers can render eagerly. */
  lazy?: boolean;
  measureDisclosure?: (work: () => void) => void;
  projectDirectory?: string;
  toolImageSource?: (data: Readonly<ToolCardData>) => ToolImageSource | undefined;
  markdown?: (source: string) => HTMLElement;
  code?: (source: string, language?: string) => HTMLElement;
  copy?: (text: string) => Promise<void>;
  openLink?: (href: string) => Promise<void>;
  popOutCode?: (text: string, language: string) => Promise<void>;
  beforeChange?: () => void;
  afterChange?: () => void;
  canInteract?: () => boolean;
  report?: (error: unknown) => void;
  /** Outer card shell may consume validated presentation metadata. */
  onPresentation?: (presentation: CardPresentation) => void;
  /** Core may retain independent raw recovery outside plugin-owned slots. */
  afterUpdate?: () => void;
}

/** Compatibility export; bundled and external pure adapters share the public factory. */
export function presentationPlugin<Data>(renderer: CardRenderer<Data>): DomCardRenderer<Data> {
  return definePresentationPlugin(renderer);
}

type OutputMutation = { observer: MutationObserver; dirty: boolean };

export class DomCardController<Data> {
  private instance?: DomCardInstance<Data>;
  private resources = new AbortController();
  private cleanups = new Set<() => void>();
  private outputs = new Map<string, HTMLElement>();
  private failed = false;
  private disposed = false;
  private data?: Readonly<Data>;
  private state: CardUpdateState = { streaming: false };
  private readonly content = new WeakMap<HTMLElement, { text: string; format: string; source?: OutputSource; webLinks?: boolean; baseUrl?: string }>();
  private outputMutations?: Map<HTMLElement, OutputMutation>;
  private presentation?: ReturnType<typeof mountCardPresentation>;
  private disclosedSections?: CardPresentation['sections'];
  private outputData?: { executionOutput?: string; resultOutput?: string };

  /** Only core-owned presentation output can skip inspection of actual DOM text. */
  coversRawSections(sections: CardPresentation['sections']): boolean | undefined {
    if (!this.failed && !isPresentationPlugin(this.renderer)) return undefined;
    return sections.every(section => {
      const output = this.outputs.get(section.key);
      if (!output && this.disclosedSections?.some(part => part.key === section.key && part.text === section.text
        && (!part.format || part.format === 'text'))) return true;
      const rendered = output && this.content.get(output);
      return !!(output && this.body.contains(output) && rendered && rendered.text === section.text
        && (rendered.format === 'text' || rendered.format === 'console' && consoleOutputIsLiteral(output)));
    });
  }
  readonly context: CardPluginContext;
  private readonly disclosure?: HTMLDetailsElement;
  private readonly inspection?: CardInspection;
  private readonly rememberOutput = (event: Event) => {
    if (!this.inspection || !this.disclosure?.open || !this.body.isConnected) return;
    for (const [key, output] of this.outputs) {
      if (output !== event.target || !output.clientHeight) continue;
      (this.inspection.positions ??= new Map()).set(key, { top: output.scrollTop, left: output.scrollLeft,
        follow: this.state.streaming && output.scrollTop + output.clientHeight >= output.scrollHeight - 2 });
    }
  };
  private restoreRevealed() {
    if (!this.disclosure?.open) return;
    for (const [key, output] of this.outputs) {
      const saved = this.inspection?.positions?.get(key);
      if (!saved && !this.state.streaming) continue;
      const restore = () => {
        if (this.disposed || !output.isConnected || this.outputs.get(key) !== output || !this.disclosure?.open) return;
        if (saved) output.scrollLeft = saved.left;
        if (output.scrollTop === 0) output.scrollTop = !saved || saved.follow ? output.scrollHeight : saved.top;
      };
      if (output.isConnected) restore();
      else queueMicrotask(restore);
    }
  }
  private readonly toggle = () => {
    if (this.host.measureDisclosure) this.host.measureDisclosure(this.refreshDisclosure);
    else this.refreshDisclosure();
  };
  private readonly refreshDisclosure = () => {
    if (this.disposed || !this.disclosure || this.data === undefined) return;
    // No history projection, plugin re-selection or new invocation on reveal.
    if (this.renderer.lazyBody || this.failed) {
      // Initial open attributes also dispatch a deferred event. If a newer
      // snapshot already rendered that state, don't force another layout.
      if (!!this.state.summaryOnly !== this.disclosure.open) return;
      this.update(this.data, { streaming: this.state.streaming });
    } else this.host.afterUpdate?.();
    this.host.afterChange?.();
  };

  constructor(private readonly renderer: DomCardRenderer<Data>, private readonly summary: HTMLElement,
    private readonly body: HTMLElement, private readonly fallback: (data: Readonly<Data>) => CardPresentation,
    private readonly host: CardDomHost = {}) {
    if (host.lazy && body.parentElement?.localName === 'details') {
      this.disclosure = body.parentElement as HTMLDetailsElement;
      this.disclosure.addEventListener('toggle', this.toggle);
      const key = this.disclosure.dataset.detailKey;
      if (key) this.inspection = host.inspection?.(key);
      if (this.inspection) body.addEventListener('scroll', this.rememberOutput, true);
    }
    const owner = this;
    this.context = {
      document: body.ownerDocument, summary, body, projectDirectory: host.projectDirectory,
      get signal() { return owner.resources.signal; },
      capabilities: Object.freeze({ copy: !!host.copy, openLink: !!host.openLink, popOutCode: !!host.popOutCode }),
      copy: text => this.action(() => { this.validateText(text); if (!host.copy) throw new Error('Copy capability unavailable'); return host.copy(text); }),
      openLink: href => this.action(() => { this.validateText(href); if (!isSafeLink(href)) throw new Error('Unsupported card link'); if (!host.openLink) throw new Error('Link capability unavailable'); return host.openLink(href); }),
      popOutCode: (text, language = '') => this.action(() => {
        this.validateText(text); if (typeof language !== 'string' || language.length > 128 || /[\r\n\0]/.test(language)) throw new Error('Invalid code language');
        if (!host.popOutCode) throw new Error('Pop-out capability unavailable'); return host.popOutCode(text, language);
      }),
      code: (source, language = '') => this.host.code?.(source, language) ?? this.literal(source),
      renderPresentation: value => { if (this.alive()) this.renderPresentation(validatePresentation(value)); },
      markdown: source => this.host.markdown?.(source) ?? this.literal(source),
      toolImagePreview: host.toolImageSource && (() => {
        const preview = toolImagePreview(this.context);
        let disposed = false;
        const dispose = () => { disposed = true; this.cleanups.delete(dispose); preview.dispose(); };
        this.cleanups.add(dispose);
        return {
          update: () => !disposed && this.alive() && this.data !== undefined
            ? preview.update(host.toolImageSource!(this.data as Readonly<ToolCardData>)) : undefined,
          dispose,
        };
      }),
      registerOutput: (key, element) => {
        if (!this.alive()) return () => {};
        if (!key || !this.body.contains(element)) throw new Error('Output viewport must belong to the plugin body');
        const existing = this.outputs.get(key);
        if (existing && existing !== element) throw new Error(`Duplicate output viewport ${key}`);
        this.outputs.set(key, element);
        element.classList.add('tool-output');
        this.applyOutputPolicy(element);
        return () => { if (this.outputs.get(key) === element) this.outputs.delete(key); };
      },
      mutate: change => {
        if (!this.alive()) return;
        try { if (!this.supported()) throw new Error('Card plugin is no longer enabled or trusted'); }
        catch (error) { this.fail(error); return; }
        this.host.beforeChange?.();
        const positions = this.captureOutputs();
        try { const result: unknown = change(); this.assertSynchronous(result, 'mutate'); } catch (error) { this.fail(error); }
        finally { this.pruneOutputObservers(); this.restoreOutputs(positions); this.host.afterChange?.(); }
      },
      on: (target, type, handler) => {
        if (!this.alive()) return () => {};
        const listener = (event: Event) => {
          if (!this.alive() || !this.body.isConnected || this.host.canInteract?.() === false) return;
          if (target instanceof this.body.ownerDocument.defaultView!.Node && !target.isConnected) return;
          try {
            if (!this.supported()) throw new Error('Card plugin is no longer enabled or trusted');
            void Promise.resolve(handler(event)).catch(error => this.fail(error));
          } catch (error) { this.fail(error); }
        };
        target.addEventListener(type, listener);
        const remove = () => { target.removeEventListener(type, listener); this.cleanups.delete(remove); };
        this.cleanups.add(remove); return remove;
      },
    };
  }

  update(data: Readonly<Data>, state: CardUpdateState): void {
    if (this.disposed) return;
    this.outputData = data as typeof this.outputData;
    const reveal = this.data === undefined || this.state.summaryOnly;
    const summaryOnly = !!this.disclosure && !this.disclosure.open && !!(this.renderer.lazyBody || this.failed);
    this.body.toggleAttribute('data-deferred', summaryOnly);
    this.data = data; this.state = Object.freeze(summaryOnly ? { ...state, summaryOnly: true } : { ...state });
    try { this.data = immutableSnapshot(data); } catch (error) { this.fail(error); return; }
    const positions = this.captureOutputs();
    if (!this.failed) {
      try {
        if (!this.supported()) throw new Error(`Unsupported card for ${this.renderer.id}`);
        if (!this.instance) {
          const candidate = this.renderer.mount(this.context);
          this.assertSynchronous(candidate, 'mount');
          if (this.failed || this.disposed) {
            try { const result: unknown = candidate?.dispose(); this.assertSynchronous(result, 'dispose'); } catch (error) { this.report(error); }
            return;
          }
          this.instance = candidate;
        }
        if (!this.instance || typeof this.instance.update !== 'function' || typeof this.instance.dispose !== 'function') throw new Error('Invalid DOM renderer instance');
        const result: unknown = this.instance.update(this.data, this.state);
        this.assertSynchronous(result, 'update');
      } catch (error) { this.fail(error); }
    } else this.renderPresentation(this.fallback(this.data));
    for (const [key, output] of this.outputs) {
      if (!this.body.contains(output)) this.outputs.delete(key);
      else this.applyOutputPolicy(output);
    }
    this.pruneOutputObservers();
    this.restoreOutputs(positions);
    if (reveal) this.restoreRevealed();
    this.host.afterUpdate?.();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.disclosure?.removeEventListener('toggle', this.toggle);
    this.body.removeEventListener('scroll', this.rememberOutput, true);
    this.release();
  }

  private validateText(text: string): void {
    if (typeof text !== 'string' || text.length > 8 * 1024 * 1024) throw new Error('Invalid or oversized card action text');
  }
  private async action(run: () => Promise<void>): Promise<void> {
    if (!this.alive() || !this.body.isConnected || this.host.canInteract?.() === false) throw new Error('Card actions are unavailable for an inactive, modal or disposed view');
    try {
      if (!this.supported()) throw new Error('Card plugin is no longer enabled or trusted');
    } catch (error) { this.fail(error); throw error; }
    await run();
  }
  private supported(): boolean {
    if (this.data === undefined) return false;
    const supported: unknown = this.renderer.supports(this.data);
    this.assertSynchronous(supported, 'supports'); return supported === true;
  }
  private alive(): boolean { return !this.disposed && !this.failed; }
  private literal(text: string): HTMLElement { const node = this.body.ownerDocument.createElement('pre'); node.textContent = text; return node; }
  private applyOutputPolicy(output: HTMLElement): void {
    output.classList.add('tool-output');
    output.classList.toggle('tool-output-streaming', this.state.streaming);
    output.classList.toggle('tool-output-final', !this.state.streaming);
  }
  private captureOutputs(): Map<string, { top: number; atBottom: boolean }> {
    return new Map([...this.outputs].map(([key, output]) => [key, { top: output.scrollTop, atBottom: output.clientHeight > 0 && output.scrollTop + output.clientHeight >= output.scrollHeight - 2 }]));
  }
  private restoreOutputs(positions: Map<string, { top: number; atBottom: boolean }>): void {
    for (const [key, output] of this.outputs) {
      const previous = positions.get(key);
      if (!previous) continue;
      if (!previous.atBottom) output.scrollTop = previous.top;
      else if (this.state.streaming) output.scrollTop = output.scrollHeight;
    }
  }
  private release(): void {
    this.resources.abort();
    for (const remove of [...this.cleanups]) remove();
    this.outputs.clear();
    if (this.outputMutations) {
      for (const { observer } of this.outputMutations.values()) observer.disconnect();
      this.outputMutations = undefined;
    }
    this.presentation?.dispose(); this.presentation = undefined; this.disclosedSections = undefined;
    const instance = this.instance; this.instance = undefined;
    try { const result: unknown = instance?.dispose(); this.assertSynchronous(result, 'dispose'); } catch (error) { this.report(error); }
  }
  private fail(error: unknown): void {
    if (this.failed || this.disposed) return;
    this.host.beforeChange?.();
    this.failed = true; this.release();
    if (this.disclosure && !this.disclosure.open) {
      this.state = Object.freeze({ ...this.state, summaryOnly: true });
      this.body.toggleAttribute('data-deferred', true);
    }
    this.summary.replaceChildren(); this.body.replaceChildren();
    this.report(error);
    if (this.data !== undefined) this.renderPresentation(this.fallback(this.data));
    this.host.afterUpdate?.();
    this.host.afterChange?.();
  }
  private assertSynchronous(value: unknown, operation: string): void {
    if (value && typeof (value as { then?: unknown }).then === 'function') {
      void Promise.resolve(value).catch(error => this.report(error));
      throw new Error(`Card plugin ${operation} must be synchronous; use managed callbacks and mutate for later work`);
    }
  }
  private report(error: unknown): void { try { this.host.report?.(error); } catch { /* diagnostics aren't recovery */ } }

  private renderPresentation(value: CardPresentation): void {
    this.host.onPresentation?.(value);
    if (this.disposed) return;
    const shared = !this.failed && !isPresentationPlugin(this.renderer);
    this.presentation ??= mountCardPresentation(this.summary, this.body, shared,
      (part, output) => this.renderOutput(part, output, shared), key => { this.outputs.delete(key); },
      this.disclosure && this.renderer.lazyBody ? open => {
        if (this.inspection) this.inspection.output = open;
        this.pruneOutputObservers(); this.restoreRevealed(); this.host.afterUpdate?.(); this.host.afterChange?.();
      } : undefined, this.inspection?.output);
    this.disclosedSections = !this.state.summaryOnly && value.outputDisclosure !== undefined ? value.sections : undefined;
    this.presentation.update(this.state.summaryOnly
      ? { ...value, sections: [], members: undefined, outputDisclosure: undefined } : value);
  }

  private stopObservingOutput(output: HTMLElement): void {
    this.outputMutations?.get(output)?.observer.disconnect();
    this.outputMutations?.delete(output);
  }

  private pruneOutputObservers(): void {
    if (!this.outputMutations) return;
    for (const output of this.outputMutations.keys()) {
      if (!this.body.contains(output)) this.stopObservingOutput(output);
    }
  }

  private markOutputPainted(output: HTMLElement): void {
    let mutation = this.outputMutations?.get(output);
    if (!mutation) {
      const Observer = output.ownerDocument.defaultView?.MutationObserver;
      if (!Observer) return;
      const observed: OutputMutation = { observer: new Observer(() => { observed.dirty = true; }), dirty: false };
      observed.observer.observe(output, { childList: true, characterData: true, subtree: true });
      (this.outputMutations ??= new Map()).set(output, observed);
      mutation = observed;
    }
    // Host edits are part of the new baseline; only subsequent edits invalidate it.
    mutation.observer.takeRecords();
    mutation.dirty = false;
  }

  /** Timing-sensitive text, console and Markdown renderers remain imperative leaves. */
  private renderOutput(part: CardSection, output: HTMLElement, shared: boolean): void {
    const format = part.format || 'text';
    const previous = this.content.get(output);
    if (previous?.text !== part.text || previous.format !== format || previous.webLinks !== part.webLinks || previous.baseUrl !== part.baseUrl) {
      const doc = output.ownerDocument;
      const source = this.outputData && sectionOutputSource(this.outputData, part.key, part.text);
      this.content.set(output, { text: part.text, format, source, webLinks: part.webLinks, baseUrl: part.baseUrl });
      // Mixed DOM plugins can change the helper's nodes (even in-place). Drain
      // synchronous records too: the next snapshot can arrive in the same batch.
      // Do not read/copy cumulative DOM text or overwrite unchanged plugin output.
      const mutation = this.outputMutations?.get(output);
      const reuse = previous?.format === format
        && (!shared || !!mutation && !mutation.observer.takeRecords().length && !mutation.dirty);
      if (format !== 'console' || !reuse) clearConsoleOutput(output);
      if (format !== 'text' || !reuse) clearLiteralOutput(output);
      if (format === 'console') renderConsoleOutput(output, part.text, reuse && previous?.source && source ? sameOutputAppend(previous.source, source) : undefined);
      else if (format === 'diff') {
        output.replaceChildren();
        for (const line of part.text.split('\n')) {
          const span = doc.createElement('span'); span.className = line.startsWith('+') ? 'hljs-addition' : line.startsWith('-') ? 'hljs-deletion' : '';
          span.textContent = line; output.append(span, doc.createTextNode('\n'));
        }
      } else if (format === 'markdown') {
        const rendered = this.context.markdown(part.text);
        if (part.webLinks) constrainWebLinks(rendered, part.baseUrl);
        output.replaceChildren(rendered);
      } else renderLiteralOutput(output, part.text, source);
      if (shared && (format === 'text' || format === 'console')) this.markOutputPainted(output);
      else this.stopObservingOutput(output);
    }
    this.applyOutputPolicy(output); this.outputs.set(part.key, output);
  }
}
