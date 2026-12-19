import type { HarnessProject, SessionRequest } from '../harness-contract';
import type { HarnessRegistry } from '../harness-registry';
import type { installCommandPalette } from '../command-palette';
import type { SavedSessionIdentity } from '../session-lifecycle';
import { creationChoices, creationDefault, supportsCreation, type SessionCreationKind } from '../session-creation';
import { savedSessionKey } from '../session-list';
import { actionDefinition } from '../keybindings';
import type { ProjectWindow, Tab, WindowNotices } from './project-session';

export interface ItemLink { extension: string; item: string; current(): boolean }

interface OpeningHost {
  palette(): Pick<ReturnType<typeof installCommandPalette>, 'startSelection' | 'namedSession'>;
  defaultHarness(): string;
  ensureWorkspace(): Promise<boolean>;
  nextRecency(): number;
  createTab(request: SessionRequest, project: HarnessProject, title?: string, used?: number, pinned?: boolean, copyDraft?: string, link?: ItemLink): Tab;
  activate(tab: Tab): void;
}

export const creationActions = [
  { id: 'new', kind: 'saved', picker: false },
  { id: 'new-named', kind: 'named', picker: false },
  { id: 'temporary', kind: 'temporary', picker: false },
  { id: 'new-with-harness', kind: 'saved', picker: true },
  { id: 'temporary-with-harness', kind: 'temporary', picker: true },
] as const;

/** User-initiated session opens. Neither picker acceptance nor a stale
 * association authorizes opening another harness or substituting an identity. */
export function sessionOpening(scope: ProjectWindow, harnesses: HarnessRegistry, notices: WindowNotices, host: OpeningHost) {
  const { tabs } = scope;
  const { activate, createTab, ensureWorkspace } = host;

  function commands() {
    return creationActions.filter(action => creationChoices(harnesses.projects, action.kind).length).map(action => ({
      id: action.id, label: actionDefinition(action.id).label,
      detail: action.picker ? 'Choose a harness for this session only' : `${harnesses.projects.find(project => project.id === host.defaultHarness())?.label ?? host.defaultHarness()} · ${action.kind === 'temporary' ? 'Conversation without saved history' : action.kind === 'named' ? 'Choose a name before starting' : 'Persistent conversation'}`,
      next: action.picker || action.kind === 'named', run: () => requestCreation(action.kind, action.picker),
    }));
  }

  async function requestCreation(kind: SessionCreationKind, pick = false, copyDraft?: string): Promise<void> {
    if (!scope.ready || scope.unloading || scope.settingsOpen) return;
    const choices = creationChoices(harnesses.projects, kind);
    const preferred = host.defaultHarness(), resolved = creationDefault(harnesses.projects, preferred, kind);
    const picker = pick || !resolved.project;
    if (kind === 'named') {
      host.palette().namedSession((name, id) => {
        const project = choices.find(project => project.id === id);
        if (project) return newHarnessSession(project, 'saved', copyDraft, name);
      }, { harnesses: choices, current: preferred, notice: resolved.notice });
      return;
    }
    if (!picker) return newHarnessSession(resolved.project!, kind, copyDraft);
    const request = host.palette().startSelection(kind === 'temporary' ? 'New temporary session with harness' : 'New session with harness', () => {}, undefined, true);
    if (!request) return;
    const id = await request.chooseItems(choices.map(project => ({ id: project.id, label: project.label })), preferred, resolved.notice, 'selection');
    request.finish();
    const project = choices.find(project => project.id === id);
    if (project) return newHarnessSession(project, kind, copyDraft);
  }
  async function newSession(mode: 'saved' | 'temporary' = 'saved', copyDraft?: string): Promise<void> {
    return requestCreation(mode, false, copyDraft);
  }

  async function createLinked(link: ItemLink, item: { title: string; sessionName: string }) {
    const choices = creationChoices(harnesses.projects, 'saved');
    if (!choices.length) throw new Error('No harness is ready to create a saved session.');
    const preferred = host.defaultHarness();
    const { notice } = creationDefault(harnesses.projects, preferred, 'saved');
    const unnamedHarnesses = new Set(choices.filter(project => !project.creation.named).map(project => project.id));
    await host.palette().namedSession((name, id) => {
      const project = choices.find(option => option.id === id);
      if (!project || !link.current()) return;
      return newHarnessSession(project, 'saved', undefined, unnamedHarnesses.has(id) ? undefined : name, link);
    }, {
      harnesses: choices, current: preferred, title: 'New linked session', initialName: item.sessionName,
      notice: [item.title, notice].filter(Boolean).join('\n'), unnamedHarnesses,
    });
  }

  async function newHarnessSession(project: HarnessProject, mode: 'saved' | 'temporary' = project.creation.defaultMode, copyDraft?: string, initialName?: string, link?: ItemLink): Promise<void> {
    if (!scope.ready || scope.settingsOpen) return;
    if (initialName !== undefined) {
      try {
        if (!project.creation.named) throw new Error(`${project.label} does not support named creation.`);
        initialName = project.creation.validateName(initialName);
      } catch (error) {
        notices.report({ id: notices.nextId('create-session'), operation: 'Create session', message: String(error) });
        return;
      }
    }
    if (!await ensureWorkspace()) return;
    if (!scope.ready || scope.unloading || scope.settingsOpen || link && !link.current()) return;
    if (!project.availability.available() || !project.initialization.ready() || !supportsCreation(project, initialName === undefined ? mode : 'named')) {
      notices.report({ id: notices.nextId('create-session'), operation: 'Create session', message: `${project.label} is no longer available for this session type. Choose New session again; nothing was created.` });
      return;
    }
    project.history.associate();
    let tab: Tab;
    try { tab = createTab({ mode, initialName }, project, link ? initialName : undefined, host.nextRecency(), false, copyDraft, link); }
    catch (error) { notices.report({ id: notices.nextId('create-session'), operation: 'Create session', message: String(error) }); return; }
    activate(tab); await tab.lifecycle.connect({ acceptedAction: true });
  }

  async function openSavedReference(reference: SavedSessionIdentity, title = 'Session', timestamp = 0, current = () => true): Promise<void> {
    if (!scope.ready || scope.settingsOpen || !await ensureWorkspace() || scope.unloading || !current()) return;
    const project = harnesses.forReference(reference), key = project.saved.key(reference);
    if (!project.availability.available()) return;
    const existing = () => tabs.find(tab => tab.project === project && tab.lifecycle.key === key);
    const assertIdentity = (tab: Tab) => {
      if (!tab.lifecycle.identity || savedSessionKey(tab.lifecycle.identity) !== savedSessionKey(reference)) throw new Error('This session is open with a different saved session identity. Close it and refresh history before resuming it.');
    };
    project.history.associate();
    const open = existing();
    if (open) assertIdentity(open);
    // Explicit Resume must cross the integration's validation/recovery boundary
    // even when its mounted row can be reused (e.g. Pi quarantine recovery).
    const prepared = await project.saved.prepare(reference, { title, lastUsed: timestamp }, false);
    if (!scope.ready || scope.unloading || scope.settingsOpen || !current()) return;
    const concurrent = existing();
    if (concurrent) { assertIdentity(concurrent); activate(concurrent); return; }
    const tab = createTab(prepared.request, project, prepared.title, prepared.lastUsed);
    tab.receive?.({ type: 'sessionReset', composerState: tab.drafts.read() });
    activate(tab); await tab.lifecycle.connect({ acceptedAction: true });
  }

  return { commands, requestCreation, newSession, createLinked, openSavedReference };
}

export type SessionOpening = ReturnType<typeof sessionOpening>;
