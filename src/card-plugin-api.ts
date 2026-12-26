/** Standalone type-only SDK for executable card manifest API v2. No runtime imports. */
export interface CardPluginTarget { backend: string; agent?: string; }
/** Concrete harness identity and optional shared protocol family are independent. */
export interface CardSource extends CardPluginTarget { protocol?: 'acp'; }
export interface ToolCardData {
  /** Absence means legacy Pi. Supplied by Nimrod, not inferred from a tool name. */
  source?: CardSource;
  title?: string;
  kind?: string;
  /** Retained native tool metadata, not permission to execute anything. */
  native?: unknown;
  name?: unknown;
  arguments?: unknown;
  uiPhase?: 'thinking' | 'stopped';
  executionOutput?: string;
  resultOutput?: string;
  isError?: boolean;
  toolStatus?: 'running' | 'finished' | 'result';
}
/** A visible custom transcript message supplied by the owning harness. */
export interface CustomMessageCardData {
  source: CardSource;
  customType: string;
  /** Original harness content (e.g. a Pi string or content blocks). */
  content?: unknown;
  details?: unknown;
}
/** Personal source plugin for exact custom message types, independent of tools. */
export interface CustomMessageCardPlugin extends Omit<CardPlugin<CustomMessageCardData>, 'tools' | 'kinds'> {
  readonly customTypes: readonly string[];
}
/** Mounted reasoning receives the exact thinking text; streaming is update state. */
export interface ReasoningCardPlugin extends Omit<CardPlugin<string>, 'tools' | 'kinds'> {
  readonly kind: 'reasoning';
}
/** An overview supplements, never replaces, the individual invocation cards. */
export interface ParallelCardData {
  readonly id: string;
  readonly tools: readonly {
    readonly id: string;
    readonly name: string;
    readonly arguments?: unknown;
    /** Host-formatted input preview when available. */
    readonly preview?: string;
    readonly parentToolCallId?: string;
    readonly status: 'running' | 'done' | 'failed' | 'stopped';
  }[];
}
export interface ParallelCardPlugin extends Omit<CardPlugin<ParallelCardData>, 'tools' | 'kinds'> {
  readonly kind: 'parallel';
}
export type ExtensionCard = CardPlugin | CustomMessageCardPlugin | ReasoningCardPlugin | ParallelCardPlugin;
export interface CardSection {
  key: string; label: string; text: string; format?: 'text' | 'markdown' | 'diff' | 'console';
  /** Keep the accessible label without displaying a redundant heading. */
  hideLabel?: boolean;
  /** Soft-wrap literal/console output within its existing viewport. */
  wrap?: boolean;
  /** Markdown-only: keep HTTP(S) links, resolving relative URLs only against a supplied web base. */
  webLinks?: boolean;
  baseUrl?: string;
}
export interface CardPresentation {
  title: string;
  preview?: string;
  /** Custom-message summary indicator and accessible outcome. Tool status stays harness-owned. */
  status?: { kind: 'succeeded' | 'failed' | 'stopped' | 'neutral'; label: string };
  /** Display-only line counts; adapters distinguish requested from confirmed changes. */
  diffStats?: { added: number; removed: number };
  /** Read-only question/reply summary; title is the question. No decision controls. */
  questionAnswer?: { answer: string };
  /** Core-owned raw inputs default before the body; renderers may request them below it. */
  rawInputsPlacement?: 'before' | 'after';
  /** Keep exact raw output disclosed even when the primary body is still literal. */
  rawOutputDisclosure?: boolean;
  /** Compact display of a sole string input field; other shapes retain Raw inputs. */
  inputDisclosure?: { label: string; field: string };
  /** Optional retained disclosure around output sections. */
  outputDisclosure?: string;
  sections: readonly CardSection[];
  members?: readonly { key: string; title: string; preview?: string }[];
}
export interface CardUpdateState {
  streaming: boolean;
  /** Only for lazyBody renderers. Drop body resources and render the summary alone. */
  summaryOnly?: boolean;
}
/** Supported API for explicitly trusted in-process code; not a sandbox or permission boundary. */
export interface CardPluginContext {
  /** Owning project's canonical directory; display context only, not file-access authority. */
  readonly projectDirectory?: string;
  readonly document: Document;
  readonly summary: HTMLElement;
  readonly body: HTMLElement;
  readonly signal: AbortSignal;
  readonly capabilities: Readonly<{ copy: boolean; openLink: boolean; popOutCode: boolean }>;
  copy(text: string): Promise<void>;
  openLink(href: string): Promise<void>;
  popOutCode(text: string, language?: string): Promise<void>;
  code(source: string, language?: string): HTMLElement;
  markdown(source: string): HTMLElement;
  renderPresentation(presentation: CardPresentation): void;
  registerOutput(key: string, element: HTMLElement): () => void;
  /** Mount the current harness-reported image, backed by a local file or inline bytes. Takes no source argument. */
  toolImagePreview?(): { update(): CardPresentation | undefined; dispose(): void };
  /** Synchronous mutation wrapper; captures scroll intent before later layout changes. */
  mutate(change: () => void): void;
  /** Managed handlers may be async; their rejected promises are contained by the host. */
  on(target: EventTarget, type: string, handler: (event: Event) => void | Promise<void>): () => void;
}
export interface CardPluginInstance<Data = ToolCardData> {
  /** Synchronous; use managed callbacks/mutate for later work. */
  update(data: Readonly<Data>, state: Readonly<CardUpdateState>): void;
  dispose(): void;
}
export interface CardPlugin<Data = ToolCardData> {
  readonly apiVersion: 2;
  /** Opt into disclosure-driven updates. A closed Activity group can unmount the entire card regardless. */
  readonly lazyBody?: true;
  readonly id: string;
  /** Normalized tool names, not ACP categories. Personal tool plugins need tools and/or kinds. */
  readonly tools?: readonly string[];
  /** Explicit fallback for the named targets, below name/kind matches. */
  readonly allTools?: true;
  /** Categories (execute, edit, etc.), independent of the optional native tool name. */
  readonly kinds?: readonly string[];
  /** Omitted targets preserve legacy Pi-only matching. An ACP target may name an exact negotiated agent. */
  readonly targets?: readonly CardPluginTarget[];
  /** Optional mount-time applicability, after metadata matching. False tries another candidate.
   * Runs on an immutable snapshot; never use input completeness to select a streaming renderer. */
  matches?(data: Readonly<Data>): boolean;
  /** Compatibility, not input completeness: false latches the mounted card to raw fallback. */
  supports(data: Readonly<Data>): boolean;
  mount(context: CardPluginContext): CardPluginInstance<Data>;
}
