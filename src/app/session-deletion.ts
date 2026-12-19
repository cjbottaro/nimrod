import { invoke } from '@tauri-apps/api/core';
import type { installDeletionReview } from '../deletion-review';
import { SessionDeletionCoordinator } from '../session-deletion-coordinator';
import type { SessionDeletionOperation, SessionDeletionTarget } from '../session-deletion-operation';
import type { SavedSessionIdentity } from '../session-lifecycle';
import { checkSessionRetention, type SessionRetentionState } from '../session-retention';
import { savedSessionKey } from '../session-list';
import type { ProjectWindow, Tab, WindowNotices } from './project-session';

interface DeletionHost {
  deletionReview: ReturnType<typeof installDeletionReview>;
  cancelDialogs(token: string): void;
  updateTab(tab: Tab): void;
  closeTab(tab: Tab, deletingUnsaved: boolean): Promise<void>;
  deleted(targets: readonly SessionDeletionTarget[]): void;
  detachLocalEntry(target: SessionDeletionTarget): Promise<void>;
  changed(): void;
}

type SessionDeleteAction = Pick<SessionDeletionOperation, 'label' | 'detail' | 'unavailableReason' | 'available' | 'run'>;

/** Bind the shared coordinator to mounted sessions. The integration still owns
 * deletion scope and outcome; only confirmed targets enter window cleanup. */
export function sessionDeletion(scope: ProjectWindow, notices: WindowNotices, host: DeletionHost) {
  const { tabs } = scope;
  const { deletionReview, closeTab, updateTab } = host;
  const deletions = new SessionDeletionCoordinator({
    canRun: (reference, target) => {
      if (!scope.ready || scope.unloading || scope.settingsOpen) return false;
      const tab = tabs.find(tab => tab.lifecycle.key === target.key);
      return !tab || !!tab.lifecycle.identity && savedSessionKey(tab.lifecycle.identity) === savedSessionKey(reference)
        && !tab.deleting && !tab.starting && !tab.closing && !tab.reloading;
    },
    participants: key => tabs.filter(tab => tab.lifecycle.key === key).map(tab => ({
      lock: (locked, executing) => {
        if (!tabs.includes(tab)) return;
        tab.deleting = locked; tab.deletionExecuting = executing;
        tab.receive?.({ type: 'deletionLock', locked }); updateTab(tab);
      },
      stop: async () => {
        tab.awaitingSelection = true;
        tab.cancelPreference?.();
        if (tab.token) host.cancelDialogs(tab.token);
        await tab.lifecycle.stop();
        tab.ended = true;
        tab.lifecycle.disconnect('Session stopped for deletion');
        tab.receive?.({ type: 'sessionDisconnected' });
      },
    })),
    review: { loadingReview: deletionReview.loading, review: async data => {
      if (data.kind === 'local-entry') return deletionReview.review(data);
      const noteCount = data.noteCount ?? await invoke<number>('count_session_notes', { keys: data.sessions.map(session => session.key) }).catch(() => null);
      return deletionReview.review({ ...data, noteCount });
    }, progress: deletionReview.progress, closeReview: deletionReview.cancel },
    deleted: host.deleted, detachLocalEntry: host.detachLocalEntry, changed: host.changed,
    error: message => { notices.report({ id: notices.nextId('delete'), operation: 'Delete session', message }); },
  });

  function tabDeletion(tab: Tab | undefined): SessionDeleteAction | undefined {
    if (!tab || !tab.project.availability.available()) return;
    const intent = tab.integration.deletion.current();
    if (!intent) return;
    if (intent.kind === 'saved') {
      const operation = deletions.operation(intent.reference, tab.title);
      if (!operation) return;
      return {
        label: operation.label, detail: operation.detail, unavailableReason: operation.unavailableReason,
        available: () => operation.available(),
        async run() {
          if (!operation.available()) return;
          // Serialize the read-only classification with this row's other lifecycle actions.
          tab.closing = true; updateTab(tab);
          let retention: SessionRetentionState;
          try { retention = await checkSessionRetention(tab.integration.retention); }
          finally { tab.closing = false; if (tabs.includes(tab)) updateTab(tab); }
          if (!tabs.includes(tab) || !operation.available()) return;
          if (retention === 'absent') await closeTab(tab, true);
          else await operation.run();
        },
      };
    }
    return {
      label: 'Delete session…', detail: 'Close this session; it has no saved history to delete',
      available: () => scope.ready && !scope.unloading && !scope.settingsOpen && !deletions.pending && tabs.includes(tab)
        && !tab.deleting && !tab.starting && !tab.closing && !tab.reloading
        && tab.integration.deletion.current()?.kind === 'close',
      run: () => closeTab(tab, true),
    };
  }

  function deletable(tab: Tab | undefined): boolean {
    return scope.ready && !deletions.pending && !!tab && tabs.includes(tab) && !!tabDeletion(tab)?.available() &&
      !tab.deleting && !tab.starting && !tab.closing && !tab.reloading;
  }

  async function deleteSavedSession(saved: SavedSessionIdentity, title: string): Promise<void> {
    if (scope.unloading || scope.settingsOpen || !scope.ready || deletions.pending) throw new Error('Session deletion is currently unavailable.');
    const operation = deletions.operation(saved, title);
    if (!operation?.available()) throw new Error(operation?.unavailableReason || 'Deletion is unavailable for this session. Refresh history or finish its pending lifecycle operation.');
    await operation.run();
  }

  async function deleteSession(tab: Tab): Promise<void> {
    if (scope.settingsOpen || !deletable(tab)) return;
    await tabDeletion(tab)!.run();
  }

  return { deletions, tabDeletion, deletable, deleteSession, deleteSavedSession };
}
