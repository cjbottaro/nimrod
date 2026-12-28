import type { ConversationInteraction, ConversationViewState } from './conversation-view-host';
import type { SessionLifecycle, SavedSessionIdentity, LaunchMode } from './session-lifecycle';
import type { SessionMessageInput } from './session-message-input';
import type { SessionConfiguration } from './session-configuration';
import type { SessionReload } from './session-reload';
import type { SessionNaming } from './session-naming';
import type { SessionHistory } from './session-history';
import type { SessionDeletionContext, SessionDeletionSource, SessionDeletionIntent } from './session-deletion-operation';
import type { ActionId } from './keybindings';
import type { HarnessProjectHost, HarnessSessionHost } from './harness-host';

export type SessionRequest =
  | { mode: 'saved' | 'temporary'; initialName?: string }
  | { mode: 'resume'; reference: SavedSessionIdentity };
export interface SessionMetadata { title: string; lastUsed: number; pinned?: boolean; }
export interface PreparedSession extends SessionMetadata { request: Extract<SessionRequest, { mode: 'resume' }>; }
export interface HarnessActionMetadata { id: ActionId; label: string; detail: string; keywords?: string; }
/** Private presentation metadata becomes executable only inside a concrete adapter. */
export interface HarnessActionContribution extends HarnessActionMetadata { run?: () => Promise<void>; }
/** An advertised action must have an executable implementation or a concrete configuration target. */
export type HarnessAction = HarnessActionMetadata & (
  | { run(): Promise<void>; configurationSetting?: never }
  | { configurationSetting: string; run?: never }
);
/** Project operations have no selected-session dependency and must be explicitly executable. */
export interface HarnessProjectAction extends Omit<HarnessActionMetadata, 'id'> {
  id: `harness-${string}`;
  available(): boolean;
  run(): Promise<void>;
}
export interface SessionPresentation {
  harnessLabel: string; badge: string; badgeTitle: string;
  /** Effective model reported by the harness, not a local intent or provisional default. */
  modelLabel?: string;
  busy: boolean; working: boolean; pending: boolean; compacting: boolean;
  queuePending: boolean; destructiveBusy: boolean;
}
/** Transcript demand, not an adapter wire cursor or a session lifecycle operation. */
export interface SessionTranscriptHistory {
  present(message: import('./conversation-view-host').ConversationViewMessage): import('./conversation-view-host').ConversationViewMessage;
  loadOlder(): Promise<void>;
}
export interface SessionConversation {
  readonly history: SessionTranscriptHistory;
  readonly interaction: ConversationInteraction;
  readonly messageInput: SessionMessageInput;
  readonly state: ConversationViewState | undefined;
  handle(message: Record<string, unknown>): Promise<void>;
}
export interface SessionClosePolicy {
  readonly alwaysConfirm: boolean;
  readonly label: string;
  readonly message: string;
}
export interface SessionInteractions { setActive(active: boolean): void; dispose(): void; }

/** Required application ports. No concrete controller, protocol, shell Tab or backend union.
 * Optional features still occupy an explicit slot: use a named honest default.
 */
export interface HarnessSession {
  readonly lifecycle: SessionLifecycle;
  /** Native recoverability for Close and mounted Delete, independent of connectivity. */
  readonly retention: import('./session-retention').SessionRetention;
  readonly conversation: SessionConversation;
  readonly presentation: { snapshot(): SessionPresentation };
  readonly configuration: { current(): SessionConfiguration | undefined };
  readonly actions: { current(): readonly HarnessAction[]; control(id: string): Promise<void> };
  /** Required behavior, not an optional capability or an unsupported default. */
  readonly reload: SessionReload;
  readonly naming: SessionNaming;
  readonly commands: import('./session-commands').SessionCommands;
  /** Read-only MCP inspection; integrations without a catalog explicitly return undefined. */
  readonly mcp: import('./mcp-inspector').SessionMcpInspector | undefined;
  /** Live integration-owned removal candidate, independent of conversation connection
   * or a local saved-history flag. The catalog/source validates native scope.
   * Undefined explicitly means unsupported, not merely disconnected.
   */
  readonly deletion: { current(): SessionDeletionIntent | undefined };
  /** Presentation policy for local Close; lifecycle.stop owns teardown even while
   * disconnected. Remove membership only after success, without requiring history.
   */
  readonly close: SessionClosePolicy;
  readonly drafts: { readonly durability: 'persistent' | 'memory' };
  readonly interactions: SessionInteractions;
  /** Compatibility binding for native file-backed reference windows, not conversation identity. */
  readonly references: { file(): { path: string; sessionId: string } | undefined };
}

export interface HarnessSavedSessions {
  accepts(reference: SavedSessionIdentity): boolean;
  key(reference: SavedSessionIdentity): string;
  draftScope(reference: SavedSessionIdentity): string;
  prepare(reference: SavedSessionIdentity, metadata: SessionMetadata, restoring: boolean): Promise<PreparedSession>;
  blocked(key?: string): boolean;
  locked(key?: string): boolean;
  removed(key?: string): boolean;
  last(): { project: string; reference: SavedSessionIdentity } | undefined;
}
export interface HarnessHistory {
  /** Explicit history pickers discover even without prior Nimrod project association. */
  source(options?: { discover?: boolean }): SessionHistory | undefined;
  /** Mark project association on explicit use/restored membership, never start a conversation. */
  associate(): void;
  dispose(): Promise<void>;
}
export type HarnessCreation = {
  readonly title: string;
  readonly defaultMode: Exclude<LaunchMode, 'resume'>;
  /** Temporary means unsaved history, never saved-then-delete emulation. */
  readonly modes: readonly Exclude<LaunchMode, 'resume'>[];
} & (
  | { readonly named: false }
  | {
    /** Native initial naming or adapter-owned create-then-rename. Never inferred from the rename port. */
    readonly named: true;
    /** Normalize/reject before constructing a session or starting native work. */
    validateName(name: string): string;
  }
);
export interface HarnessProject {
  readonly id: string;
  readonly label: string;
  readonly creation: HarnessCreation;
  /** Model-facing instructions at connection, never a user-turn prefix. */
  readonly displayGuidance: 'new-session-instructions' | 'new-and-resumed-session-instructions' | 'unsupported';
  readonly actions: { current(): readonly HarnessProjectAction[] };
  /** Startup executable discovery, independent of native-owner readiness. */
  readonly availability: { discover(): Promise<void>; available(): boolean };
  readonly initialization: { readonly blocking: boolean; run(): Promise<void>; ready(): boolean };
  readonly saved: HarnessSavedSessions;
  readonly history: HarnessHistory;
  deletion(context: SessionDeletionContext): SessionDeletionSource;
  create(host: HarnessSessionHost, request: SessionRequest, displayInstructions?: string): HarnessSession;
  dispose(): void;
}
export interface HarnessRegistration {
  readonly id: string;
  readonly label: string;
  readonly creation: HarnessCreation;
  readonly cards: import('./card-renderers').HarnessCardRenderer;
  readonly actions: readonly (
    | (HarnessActionMetadata & { context: 'session' })
    | (Omit<HarnessActionMetadata, 'id'> & { id: HarnessProjectAction['id']; context: 'project' })
  )[];
  create(host: HarnessProjectHost): HarnessProject;
}
