import type { PaletteOptions, PalettePage } from '../command-palette';
import type { HarnessProject } from '../harness-contract';
import type { SessionDeletionCoordinator } from '../session-deletion-coordinator';
import { loadSessionHistory, type SessionHistorySnapshot } from '../session-history';
import { resolveSessionListEntry, type SessionListEntry } from '../session-list';
import { lastUsed, sortByRecency, type SessionRecency } from '../session-recency';
import { sessionListLabel } from '../session-sidebar';
import type { SavedSessionIdentity } from '../session-lifecycle';
import { sessionRow, type ProjectWindow, type Tab, type WindowNotices } from './project-session';

interface HistoryHost {
  readonly projects: readonly HarnessProject[];
  readonly deletions: Pick<SessionDeletionCoordinator, 'operation' | 'removed'>;
  recency(): SessionRecency;
  model(reference: SavedSessionIdentity): string | undefined;
  ordered(): readonly Tab[];
  activate(tab: Tab): void;
  changed(): void;
  openSavedReference(reference: SavedSessionIdentity, title: string, timestamp: number): Promise<void>;
  deleteSavedSession(reference: SavedSessionIdentity, title: string): Promise<void>;
}

/** Switch uses navigation order. Resume/Delete merge progressive history with
 * live rows and revalidate the captured saved target when invoked. */
export function sessionPages(scope: ProjectWindow, notices: WindowNotices, host: HistoryHost):
  Pick<PaletteOptions, 'sessions' | 'deleteSessions' | 'sessionDeleted' | 'openSessions'> {
  const { tabs } = scope;
  const { deletions, activate, openSavedReference, deleteSavedSession } = host;

  function openSessionPicker(): PalettePage {
    return {
      notice: tabs.length ? undefined : 'No open sessions.',
      items: host.ordered().map(tab => ({
        ...sessionListItem(sessionRow(tab)),
        id: tab.id,
        keywords: tab === scope.presented ? 'Current' : undefined,
        run: () => activate(tab),
      })),
    };
  }

  function historyError(source: string, label: string, message: string): void {
    if (!scope.unloading) notices.report({ id: `history:${source}`, operation: `Read ${label} history`, message });
  }

  function sessionListItem(entry: SessionListEntry) {
    return {
      id: entry.reference ? deletions.operation(entry.reference, entry.title)?.target.key || entry.key : entry.key,
      label: sessionListLabel(entry), detail: entry.harnessLabel, keywords: entry.keywords,
      sessionRow: entry,
    };
  }

  async function paletteSessions(signal: AbortSignal, publish: (page: PalettePage) => void, kind: 'resume' | 'delete' = 'resume'): Promise<PalettePage> {
    if (!scope.workspace) return { items: [], notice: 'Open a project first.' };
    const sources = host.projects.filter(project => project.availability.available()).flatMap(project => { const source = project.history.source({ discover: true }); return source ? [source] : []; });
    const project = scope.workspace;
    const page = (snapshot: SessionHistorySnapshot): PalettePage => {
      const open = tabs.map(sessionRow);
      const entries = snapshot.entries.map(entry => {
        const model = entry.reference ? host.model(entry.reference) : undefined;
        return resolveSessionListEntry({ ...entry, model, modelCached: !!model,
          timestamp: Math.max(lastUsed(entry.timestamp), entry.reference ? host.recency().get(entry.reference) : 0) || undefined }, open);
      })
        .filter(entry => !deletions.removed(sessionListItem(entry).id))
        .filter(entry => kind !== 'delete' || !!entry.reference && !!deletions.operation(entry.reference, entry.title)?.supported);
      return {
        notice: snapshot.pending.length ? `Loading ${snapshot.pending.join(' and ')} history…` : undefined,
        items: sortByRecency(entries, entry => entry.timestamp).map(entry => ({
          ...sessionListItem(entry),
          run: () => {
            if (scope.workspace !== project || scope.unloading) throw new Error('The history project is no longer open');
            const reference = entry.reference;
            if (!reference) throw new Error('This session has no saved identity');
            if (kind === 'delete') {
              return deleteSavedSession(reference, entry.title);
            }
            return openSavedSession(entry);
          },
        })),
      };
    };
    const update = (snapshot: SessionHistorySnapshot) => {
      if (signal.aborted || scope.unloading || scope.workspace !== project) return;
      host.changed();
      for (const source of sources) {
        const issue = snapshot.issues.find(issue => issue.source === source.id);
        if (issue) historyError(source.id, source.label, `${issue.message}\nUse Refresh to retry. Other history sources remain available.`);
        else if (!snapshot.pending.includes(source.label)) notices.resolve(`history:${source.id}`);
      }
      publish(page(snapshot));
    };
    const snapshot = await loadSessionHistory(sources, signal, update);
    return page(snapshot);
  }

  async function openSavedSession(entry: SessionListEntry): Promise<void> {
    if (!entry.reference) throw new Error('This session has no saved identity');
    if (deletions.removed(sessionListItem(entry).id)) throw new Error('The selected session was deleted. Refresh history and choose another session.');
    await openSavedReference(entry.reference, entry.title, lastUsed(entry.timestamp));
  }

  return {
    sessions: (signal, publish) => paletteSessions(signal, publish),
    deleteSessions: (signal, publish) => paletteSessions(signal, publish, 'delete'),
    sessionDeleted: id => deletions.removed(id),
    openSessions: openSessionPicker,
  };
}
