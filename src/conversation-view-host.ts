import type { CardPluginContext, ToolCardData, CardSource } from './card-plugin-api';
import type { ComposerKeyboardEvent, KeyboardSubmissionMode } from './pi/composer-dom';
import type { SlashCommand } from './pi/slash-completion';
import type { SteeringStatus } from './pi/steering-transcript';
import type { ParallelToolCluster } from './pi/tool-progress';
import type { StatusAreaSnapshot } from './status-area';
import type { ComposerHints } from './composer-hints';

export interface ConversationViewState {
  configurationOperations?: readonly import('./session-configuration').ConfigurationOperation[];
  deletionLocked?: boolean;
  messages?: RenderMessage[];
  busy?: boolean;
  status?: string;
  sessionUnavailable?: boolean;
  recoveryNotice?: string;
  inputLocked?: boolean;
  statusArea?: StatusAreaSnapshot;
  /** Absent for full snapshots or when no older history remains. */
  olderHistory?: 'available' | 'loading';
  /** Adapter-local revision, advanced only by a structural history prepend. */
  historyPrepend?: number;
  /** Optional queue presentation supplied only by integrations with real queue semantics. */
  queue?: { steering?: string[]; followUp?: string[]; authoritative?: boolean; pendingCount?: number; unavailableLabel?: string };
}
export type PreparedSubmission =
  | { kind: 'reject'; error: string }
  | { kind: 'request'; message: Record<string, unknown>; preview: boolean; navigate: boolean };
export interface AssistantImageReference {
  key: string;
  name: string;
  load(): Promise<Blob>;
}
export interface ConversationInteraction {
  readonly label: string;
  /** Optional resolver for assistant Markdown links in harness-owned artifact storage. */
  assistantImage?(href: string): AssistantImageReference | undefined;
  commands(raw: unknown): SlashCommand[];
  keyboardMode(event: ComposerKeyboardEvent, busy: boolean): KeyboardSubmissionMode | undefined;
  prepare(text: string, state: ConversationViewState): PreparedSubmission;
  /** Structured hints opt into shared modifier feedback; strings are status-only. */
  composer(state: ConversationViewState): { hint: ComposerHints; stopLabel: string };
  /** Optional harness-owned user-content presentation (e.g. Pi skill disclosures). */
  userText?(document: Document, text: string, key: string, expanded: Map<string, boolean>,
    markdown: (text: string) => HTMLElement, previous?: HTMLElement, skillCommand?: string, skillBodyPending?: boolean): HTMLElement | undefined;
}
export interface NativeImageDrop {
  files: readonly { name: string; blob: () => Promise<Blob> }[];
  truncated: boolean;
}
export interface ConversationView {
  preparingImages(): boolean;
  receiveImageDrop(target: Element | null, drop?: NativeImageDrop): void;
  setActive(active: boolean): void; scrollToBottom(): void; dispose(): void;
  /** Originating Composer/session lifetime for staged picker results. */
  readonly userTextLifetime: object;
  /** Stage a slash command before ordinary draft text without submitting. Returns a rejection reason. */
  stageSlashCommand(command: string): string | undefined;
  /** Error presentation ownership only; never used to infer transport/delivery state. */
  hasConnectionOutcome?(): boolean;
}
export interface ConversationViewHost {
  /** Stable owning-project display context, independent of harness-reported tool paths. */
  projectDirectory?: string;
  interaction: ConversationInteraction;
  messageInput: import('./session-message-input').SessionMessageInput;
  /** Always supplied by registered sessions; optional for legacy standalone views. */
  commands?: import('./session-commands').SessionCommands;
  loadOlderHistory?(): Promise<void>;
  /** App-owned authoring context; may reject synchronously if it is unavailable. */
  extensionSkillBrief?(): string;
  performance?: import('./performance-diagnostics').PerformanceProbe;
  /** Owning registration supplies the source for generic items that omit one. Legacy callers default to Pi. */
  readonly cardSource?: Readonly<CardSource>;
  readonly cardRenderers?: import('./card-renderers').TranscriptCardRenderers;
  cardRenderer?: (data: Readonly<import('./card-plugin-api').ToolCardData>) => import('./pi/tool-card').ToolCardRenderer;
  customMessageRenderer?: (data: Readonly<import('./card-plugin-api').CustomMessageCardData>) => import('./card-plugin-api').CustomMessageCardPlugin | undefined;
  cardActions?: Pick<CardPluginContext, 'copy' | 'openLink'> & { popOutCode(text: string, language: string): Promise<void> };
  showFileLinkMenu?(href: string, position: { x: number; y: number }): void;
  attachments?: import('./image-attachments').AttachmentHost;
  reportNotice?(notice: import('./application-notices').ApplicationNotice): void;
  resolveNotice?(id: string): void;
  resolveNoticeCause?(cause: string): void;
  promptSubmitted?(): void;
  transcriptTurns?(): number;
  onTranscriptTurnsChanged?(refresh: () => void): () => void;
  sendAutoFollow?(): import('./pi/transcript-scroll').SendAutoFollow;
  autocompleteAccept?(): import('./autocomplete-settings').AutocompleteAccept;
  postMessage(message: Record<string, unknown>): void;
  onMessage(listener: (message: ConversationViewMessage) => void): void;
  getState(): unknown;
  setState(value: unknown): void;
}

export interface ConversationViewMessage {
  /** First authoritative saved snapshot for retained-history adapters. */
  retainedHistory?: true;
  type?: string;
  key?: string;
  /** For submissionMessage: the harness established exact textual or image input identity. */
  exact?: boolean;
  /** For queuedImageMessage: Pi paired an ordered dequeue with a live user message. */
  queueDequeue?: import('./pi/queued-image-delivery').QueueDequeue;
  build?: string;
  locked?: boolean;
  commands?: unknown;
  state?: ConversationViewState;
  transcript?: { base: number; revision: number; rows?: readonly RenderMessage[] };
  restore?: unknown;
  composerState?: unknown;
  text?: unknown;
  id?: string;
  customInstructions?: unknown;
  title?: unknown;
  prefill?: unknown;
  success?: boolean;
  outcome?: "accepted" | "rejected" | "cancelled" | "unknown";
  error?: unknown;
  noticeCause?: string;
  operation?: string;
  steering?: unknown;
  followUp?: unknown;
}

export interface RenderBlock extends ToolCardData {
  type?: unknown;
  data?: unknown;
  mimeType?: unknown;
  text?: unknown;
  thinking?: unknown;
  thinkingComplete?: boolean;
  uiPhase?: "thinking" | "stopped";
  id?: unknown;
  parentToolCallId?: string;
  nestedCalls?: unknown;
  name?: unknown;
  arguments?: unknown;
  executionOutput?: string;
  hasStreamingOutput?: boolean;
  resultOutput?: string;
  isError?: boolean;
  toolStatus?: "running" | "finished" | "result";
}

export interface RenderMessage {
  /** A saved-history row cannot acknowledge an optimistic live submission. */
  fromHistory?: boolean;
  operation?: import('./operation-card').OperationCard;
  configurationOperation?: import('./session-configuration').ConfigurationOperation;
  steeringStatus?: SteeringStatus;
  steering?: boolean;
  queued?: boolean;
  sticky?: boolean;
  uiPhase?: "thinking" | "stopped";
  key?: string;
  role?: string;
  originLabel?: string;
  skillCommand?: string;
  skillBodyPending?: boolean;
  parallelCluster?: ParallelToolCluster;
  content?: unknown | RenderBlock[];
  toolCallId?: string;
  toolName?: string;
  toolSource?: CardSource;
  customMessage?: import('./card-plugin-api').CustomMessageCardData;
  streaming?: boolean;
  toolTitle?: string;
  toolGroup?: import('./conversation-model').ToolGroup;
  toolKind?: string;
  toolNative?: unknown;
  toolArguments?: unknown;
  parentToolCallId?: string;
  toolNestedCalls?: unknown;
  isError?: boolean;
  output?: string;
  hasStreamingOutput?: boolean;
  resultOutput?: string;
  toolStatus?: "running" | "finished" | "result";
}
