import type { HarnessProject, HarnessSession } from '../harness-contract';
import type { SessionLifecycle } from '../session-lifecycle';
import type { ConversationViewMessage, ConversationView } from '../conversation-view-host';
import type { SessionDrafts } from '../session-drafts';
import type { installApplicationNotices } from '../application-notices';
import type { mountOpenSession } from '../open-session';
import { savedSessionKey, type SessionListEntry } from '../session-list';
import { sessionStatus } from '../session-sidebar';

/** A mounted session, not a saved reference or a reactive copy of the harness. */
export interface Tab {
  readonly project: HarnessProject;
  readonly integration: HarnessSession;
  readonly lifecycle: SessionLifecycle;
  id: string; token?: string; title: string; lastUsed: number; pinned: boolean;
  root: HTMLElement; view: ConversationView; drafts: SessionDrafts; receive?: (message: ConversationViewMessage) => void;
  starting: boolean; closing: boolean; reloading: boolean; deleting: boolean; deletionExecuting: boolean; ended: boolean;
  awaitingSelection: boolean;
  extensionIndicator: HTMLElement;
  inputCount: number; unread: boolean; failed: boolean; focus?: HTMLElement; notice: HTMLElement;
  notices: ReturnType<typeof installApplicationNotices>;
  cancelPreference?: () => void;
  membership?: { unread: boolean; working: boolean; pinned: boolean };
  noticeGuards?: { inactive: boolean; ended: boolean; locked: boolean };
  sidebar: ReturnType<typeof mountOpenSession>;
  row: HTMLButtonElement; rowNode: HTMLElement;
}

/** Read through these getters at the point of use, especially after an await.
 * Selection and presentation can differ while a sidebar filter is applied. */
export interface ProjectWindow {
  readonly workspace: string | undefined;
  readonly ready: boolean;
  readonly unloading: boolean;
  readonly settingsOpen: boolean;
  readonly tabs: readonly Tab[];
  readonly presented: Tab | undefined;
}

export type WindowNotices = Pick<ReturnType<typeof installApplicationNotices>, 'report' | 'resolve'> & {
  nextId(prefix: string): string;
};

export function blocked(tab: Tab): boolean { return tab.project.saved.blocked(tab.lifecycle.key); }
export function locked(tab: Tab): boolean { return tab.project.saved.locked(tab.lifecycle.key); }

export function needsAttention(tab: Tab): boolean { return !!tab.inputCount || tab.unread || tab.failed; }
export function isWorking(tab: Tab): boolean {
  const state = tab.integration.conversation.state;
  return !tab.starting && !tab.closing && !tab.reloading && !tab.deleting && !tab.ended && !tab.inputCount &&
    !!state && !state.sessionUnavailable && tab.integration.presentation.snapshot().working;
}
export function isConnected(tab: Tab): boolean {
  return tab.lifecycle.connection === 'connected' &&
    !tab.closing && !tab.reloading && !tab.deleting && !blocked(tab);
}

function status(tab: Tab) {
  const state = tab.integration.conversation.state, projection = tab.integration.presentation.snapshot();
  // A preview lock is not activity; show Deleting only after confirmation.
  return sessionStatus({ ...tab, deleting: tab.deletionExecuting, blocked: blocked(tab),
    inactive: tab.ended || !state || state.sessionUnavailable, compacting: projection.compacting,
    busy: projection.working, pending: projection.pending });
}
export function sessionRow(tab: Tab): SessionListEntry {
  const reference = tab.lifecycle.identity;
  return {
    key: reference ? savedSessionKey(reference) : tab.id,
    title: tab.title, harnessLabel: tab.integration.presentation.snapshot().harnessLabel,
    timestamp: tab.lastUsed || undefined, open: true, status: status(tab), reference,
  };
}
