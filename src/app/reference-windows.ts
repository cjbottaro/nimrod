import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import type { installCommandPalette } from '../command-palette';
import type { Dialogs } from '../dialogs';
import { installSessionPopouts, type SessionNote } from '../session-popouts';
import { blocked, type ProjectWindow, type Tab, type WindowNotices } from './project-session';

interface ReferenceHost {
  palette(): Pick<ReturnType<typeof installCommandPalette>, 'startBrowse'>;
  dialogs: Pick<Dialogs, 'confirm'>;
  canPin(tab: Tab): boolean;
  activate(tab: Tab): void;
}

/** Native reference bindings follow presentation. A notes browser retains
 * its original session even if opening a note requires switching to it. */
export async function referenceWindows(scope: ProjectWindow, notices: WindowNotices, host: ReferenceHost) {
  const { tabs } = scope;
  const { dialogs, canPin, activate } = host;

  function popoutError(message: string): void {
    notices.report({ id: notices.nextId('popout'), operation: 'Reference windows', message });
  }
  const popouts = installSessionPopouts({
    sync: (sessions, active) => invoke('sync_popout_sessions', { sessions, active }),
    open: snapshot => invoke('open_code_popout', { snapshot }),
    error: popoutError,
  });
  const unlistenPopoutErrors = await listen<string>('nimrod-popout-error', event => popoutError(event.payload));
  const unlistenLinkErrors = await listen<string>('nimrod-link-error', event => {
    notices.report({ id: notices.nextId('link'), operation: 'Open link', message: event.payload });
  }, { target: { kind: 'WebviewWindow', label: getCurrentWindow().label } });
  function syncPopouts(): void {
    if (!scope.workspace) return;
    popouts.sync(tabs.map(tab => {
      const identity = tab.lifecycle.identity;
      // Restored identities can also carry sidebar metadata. Send only the native owner fields.
      return identity && 'kind' in identity ? { runtimeId: tab.id, pi: null, named: { kind: identity.kind, sessionId: identity.sessionId } }
        : { runtimeId: tab.id, pi: tab.integration.references.file() ?? null };
    }), scope.presented?.id ?? null);
  }

  function canBrowseNotes(tab: Tab): boolean { return canPin(tab) && !scope.settingsOpen && !blocked(tab); }
  async function showSessionNotes(tab: Tab, refresh = false): Promise<void> {
    if (!canBrowseNotes(tab)) return;
    const project = scope.workspace;
    const valid = () => scope.workspace === project && canBrowseNotes(tab);
    const browser = host.palette().startBrowse(`Session notes — ${tab.title}`, () => { void showSessionNotes(tab, true); }, refresh);
    if (!browser) return;
    const report = (operation: string, error: unknown) => {
      if (!scope.unloading && scope.workspace === project) notices.report({ id: notices.nextId('note'), operation, message: String(error) });
    };
    try {
      await popouts.settled();
      if (!browser.isCurrent()) return;
      if (!valid()) { browser.cancel(); return; }
      const notes = await invoke<SessionNote[]>('list_session_notes', { session: tab.id });
      if (!valid()) { browser.cancel(); return; }
      browser.show({
        notice: notes.length ? undefined : 'No notes yet. Pop out a response or code block to capture one.',
        items: notes.map(note => ({
          id: note.id, label: note.title, detail: note.preview, badge: note.open ? 'Open' : undefined,
          run: async () => {
            if (!valid()) return;
            if (scope.presented !== tab) activate(tab);
            await popouts.settled();
            if (!valid() || scope.presented !== tab) return;
            try { await invoke('open_session_note', { session: tab.id, id: note.id }); }
            catch (error) { report('Open note', error); }
          },
          remove: async () => {
            if (!valid() || !await dialogs.confirm('Delete note?', `Permanently delete “${note.title}”? The source conversation is unchanged.`, tab.id, 'Delete note') || !valid()) return;
            try { await invoke('delete_session_note', { session: tab.id, id: note.id }); }
            catch (error) { report('Delete note', error); }
          },
        })),
      });
    } catch (error) { browser.error(`Could not list notes: ${String(error)}`); }
  }

  function purgeNotes(keys: string[]) {
    if (scope.workspace && keys.length) void invoke('purge_session_notes', { keys }).catch(error => {
      if (!scope.unloading) notices.report({ id: notices.nextId('delete-notes'), operation: 'Remove deleted session notes', message: String(error) });
    });
  }

  return {
    popouts, syncPopouts, canBrowseNotes, showSessionNotes, purgeNotes,
    dispose() { popouts.dispose(); unlistenPopoutErrors(); unlistenLinkErrors(); },
  };
}
