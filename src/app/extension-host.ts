import { invoke } from '@tauri-apps/api/core';
import type { Dialogs } from '../dialogs';
import type { HarnessRegistry } from '../harness-registry';
import type { SessionRecency } from '../session-recency';
import type { installSettingsSurface } from '../settings-surface';
import { savedSessionKey, type SessionListEntry } from '../session-list';
import type { Discovery, ExtensionHost } from '../extension-activation';
import type { SidebarItem } from '../extension-api';
import type { LinkedSession } from '../extension-tree';
import { disposeExtensionSettings } from '../extension-settings';
import { installExtensionSidebar } from '../extension-sidebar';
import { reviewExtensions } from '../extension-review-dialog';
import { installExtensionItemSurfaces } from '../extension-item-surfaces';
import { extensionSettingsKey, extensionState } from '../extension-state';
import { extensionDirectory, installProjectExtensions, paintExtensionIndicators } from '../project-extensions';
import { actionDefinition } from '../keybindings';
import { locked, sessionRow, type ProjectWindow, type Tab, type WindowNotices } from './project-session';
import type { ProjectState } from './project-state';
import type { ItemLink, SessionOpening } from './session-opening';

interface ExtensionSurface {
  tablist: HTMLElement;
  panel: HTMLElement;
  itemPanel: HTMLElement;
  nativeTab(): HTMLElement;
  settingsRoot: HTMLElement;
  settingsSurface: Pick<ReturnType<typeof installSettingsSurface>, 'settings' | 'settingsNavigation' | 'reloadExtensionKeybindings' | 'openKeybindings'>;
  dialogs: Pick<Dialogs, 'input' | 'cancel' | 'confirm'>;
  presentationChanged?: ExtensionHost['presentationChanged'];
  revokeCards?: ExtensionHost['revokeCards'];
}

interface LinkedNavigation {
  readonly harnesses: Pick<HarnessRegistry, 'projects' | 'forReference'>;
  readonly opening: Pick<SessionOpening, 'openSavedReference' | 'createLinked'>;
  recency(): SessionRecency;
  model(key: string, reference: SessionListEntry['reference']): string | undefined;
  deletionPending(): boolean;
  beginNavigation(): () => boolean;
  collectionPresentationChanged(intent: 'navigation' | 'inventory' | 'details'): void;
  activate(tab: Tab): void;
}

/** The extension index follows runtime event lifetime, not just open-list
 * membership: a closing session must still be addressable during its hook. */
export function extensionHost(scope: ProjectWindow, state: ProjectState, notices: WindowNotices,
  surface: ExtensionSurface, navigation: LinkedNavigation) {
  const { tabs } = scope;
  const { dialogs, settingsSurface, settingsRoot } = surface;
  const { settings } = settingsSurface;
  const extensionTabs = new Map<string, Tab>();
  let startupReview: (() => void) | undefined, startupReviewed = false;
  const metadata = extensionState({ project: () => scope.workspace!, ...state });

  function extensionSession(found: Discovery, tab: Tab) {
    return { id: tab.id, title: tab.title.slice(0, 512), harness: tab.project.id,
      metadata: metadata.read(tab, found.manifest.id) };
  }

  const projectExtensions = installProjectExtensions(window, {
    project: () => scope.workspace!,
    sessions: found => tabs.filter(tab => !tab.closing && !tab.deleting).map(tab => extensionSession(found, tab)),
    session: (found, id, closing) => {
      const tab = extensionTabs.get(id);
      return tab && (closing || !tab.closing && !tab.deleting) ? extensionSession(found, tab) : undefined;
    },
    readSettings: id => {
      const values = state.read(extensionSettingsKey(scope.workspace!, id));
      return values && typeof values === 'object' && !Array.isArray(values) ? values as Record<string, string> : {};
    },
    saveSettings: (id, values) => state.saveConfirmed(extensionSettingsKey(scope.workspace!, id), values),
    metadata: (found, id, value) => {
      const tab = extensionTabs.get(id);
      if (tab) metadata.set(tab, found.manifest.id, value);
      extensionSidebar.linksChanged();
    },
    input: (title, value, owner) => dialogs.input(title, value, owner, 'Save', true),
    cancel: owner => dialogs.cancel(owner),
    confirm: ({ manifest, slot }) => {
      const programs = Object.values(manifest.processes ?? {}).map(item => item?.executable).filter(Boolean);
      const executable = manifest.version === 1 || !!manifest.entry;
      const files = manifest.version === 2 ? 'extension.json and the package’s scripts, stylesheets and themes' : 'extension.json and extension.js';
      return dialogs.confirm('Enable extension?', `${manifest.name} ${executable ? 'runs trusted JavaScript with access to all projects in this window, not just the project approving it' : 'contributes styles or themes without running a script'}.${programs.length ? ' It can run ' + programs.join(', ') + ' with arguments under your user account.' : ''} Review ${files} in ${extensionDirectory(slot)} before enabling it in this project. This also approves future revisions of this installation.`, undefined, 'Enable extension');
    },
    presentationChanged: surface.presentationChanged,
    revokeCards: surface.revokeCards,
    paint: () => { for (const tab of tabs) paintTabExtensionIndicators(tab); },
    collectionsChanged: syncCollections,
    pickCollectionItem: (id, token, title, current) => itemSurfaces.pick(id, token, title, current),
    changed: () => {
      syncCollections();
      for (const tab of tabs) paintTabExtensionIndicators(tab);
      settingsSurface.reloadExtensionKeybindings(projectExtensions.active);
      projectExtensions.render(settingsRoot);
    },
    feedback: (id, operation, owner, message, pending) => {
      if (scope.unloading) return;
      if (message) notices.report({ id, operation, owner, message, severity: pending ? 'info' : 'error', dismissible: !pending });
      else notices.resolve(id);
    },
  });

  function openIndicatorLink(href: string) {
    void invoke('open_card_link', { href }).catch(error => notices.report({
      id: 'extension-link', operation: 'Open link', message: String(error),
    }));
  }

  function paintTabExtensionIndicators(tab: Tab): void {
    paintExtensionIndicators(tab.extensionIndicator, projectExtensions.row(tab.id), openIndicatorLink);
    const count = tab.extensionIndicator.childElementCount;
    tab.rowNode.style.setProperty('--indicator-space', (18 * count + 4) + 'px');
  }

  /** Open rows win over saved metadata. Do not start any harness or history discovery to draw a collection. */
  function extensionLinks(extension: string): LinkedSession[] {
    const links: LinkedSession[] = [], open = new Set<string>();
    for (const tab of tabs) {
      if (tab.lifecycle.key) open.add(tab.lifecycle.key);
      const item = metadata.read(tab, extension);
      if (typeof item !== 'string') continue;
      links.push({ id: tab.id, item, entry: sessionRow(tab), lastUsed: tab.lastUsed, pinned: tab.pinned });
    }
    for (const saved of metadata.saved(extension)) {
      if (open.has(saved.key)) continue;
      const reference = saved.reference ?? navigation.recency().reference(saved.key);
      const project = reference && navigation.harnesses.projects.find(candidate => candidate.saved.accepts(reference));
      const timestamp = (reference && navigation.recency().get(reference)) || saved.reference?.lastUsed || 0;
      const model = navigation.model(saved.key, reference) ?? saved.model;
      const entry: SessionListEntry = {
        key: saved.key, title: saved.reference?.name || 'Saved session', harnessLabel: project?.label ?? 'Unavailable',
        timestamp, reference, model, modelCached: !!model, open: false, status: 'closed',
      };
      links.push({ id: saved.key, item: saved.item, entry, lastUsed: timestamp });
    }
    return links;
  }

  async function openExtensionItem(extension: string, item: SidebarItem, target: LinkedSession | undefined, stillSelected: () => boolean) {
    if (!scope.workspace || !scope.ready || scope.unloading || scope.settingsOpen) return;
    if (navigation.deletionPending()) throw new Error('Wait for session deletion to finish.');
    notices.resolve('extension-item');
    const intent = navigation.beginNavigation();
    const current = () => intent() && stillSelected() && !navigation.deletionPending() && !scope.unloading && !scope.settingsOpen;
    if (!target) return navigation.opening.createLinked({ extension, item: item.id, current }, item);
    if (target.entry.open) {
      const tab = extensionTabs.get(target.id);
      if (!tab || metadata.read(tab, extension) !== item.id) throw new Error('This session is no longer linked.');
      if (tab.closing || tab.deleting || locked(tab)) throw new Error('Linked session is busy. Try again after the operation finishes.');
      navigation.activate(tab); return;
    }
    const { reference, title, key } = target.entry;
    if (!reference) throw new Error('Could not identify the linked session. Resume it from history to check its association.');
    const project = navigation.harnesses.forReference(reference);
    if (!project.availability.available() || project.saved.key(reference) !== key || project.saved.removed(key))
      throw new Error('Linked session unavailable. No replacement was created.');
    const associated = () => metadata.saved(extension, item.id).some(saved => {
      const exact = saved.reference ?? navigation.recency().reference(saved.key);
      return saved.key === key && exact && savedSessionKey(exact) === savedSessionKey(reference);
    });
    return navigation.opening.openSavedReference(reference, title, target.lastUsed, () => current() && associated());
  }

  function syncCollections() {
    const collections = projectExtensions.collections();
    extensionSidebar.sync(collections, projectExtensions.reloading);
    itemSurfaces.sync(collections);
  }
  const itemSurfaces = installExtensionItemSurfaces(surface.itemPanel, {
    allowed: () => !!scope.workspace && scope.ready && !scope.unloading && !scope.settingsOpen,
    beginNavigation: navigation.beginNavigation,
    selectCollection: id => extensionSidebar.show(id),
    changed: () => navigation.collectionPresentationChanged('details'),
    link: openIndicatorLink, links: extensionLinks, openSession: openExtensionItem,
    error: message => notices.report({ id: 'extension-item-view', operation: 'Collection item', message }),
  });

  const extensionSidebar = installExtensionSidebar(surface.tablist, surface.panel, {
    nativeTab: surface.nativeTab,
    links: extensionLinks,
    currentSession: () => scope.presented?.id,
    navigation: navigation.beginNavigation,
    presentationChanged: intent => {
      if (itemSurfaces.active && itemSurfaces.extension !== extensionSidebar.activeId) itemSurfaces.close(false);
      navigation.collectionPresentationChanged(intent);
    },
    inspection: itemSurfaces.inspection, inspect: (id, item) => itemSurfaces.open(id, item),
    linksUpdated: itemSurfaces.linksChanged, sessionUpdated: itemSurfaces.updateSession, timesUpdated: itemSurfaces.refreshTimes,
    link: openIndicatorLink, open: openExtensionItem,
    error: message => notices.report({ id: 'extension-item', operation: 'Open linked session', message }),
  });

  function manageExtension(enable: boolean) {
    const choices = projectExtensions.available(enable);
    if (choices.length === 1) return projectExtensions.toggle(choices[0]);
    settings.open();
    settingsSurface.settingsNavigation.select('extensions');
  }

  function commands(active: Tab | undefined) {
    return [
      ...projectExtensions.actions(active?.id).filter(action => action.enabled),
      ...[true, false].flatMap(enable => {
        const choices = projectExtensions.available(enable);
        if (!choices.length) return [];
        const id = enable ? 'enable-project-extension' : 'disable-project-extension';
        return [{ id, label: actionDefinition(id).label, detail: choices.length === 1 ? choices[0].found.manifest.name : 'Choose in Project settings → Extensions', run: () => manageExtension(enable) }];
      }),
      ...(projectExtensions.active ? [{ id: 'project-extension-keybindings', label: 'Edit project extension keybindings…', detail: 'Customize shortcuts shared by projects using these extensions', run: () => settingsSurface.openKeybindings() }] : []),
    ];
  }

  return {
    projectExtensions, extensionSidebar, manageExtension, commands,
    get itemDetailsOpen() { return itemSurfaces.active; },
    closeItemDetails: () => itemSurfaces.close(false),
    presentInCollection(tab: Tab) {
      const id = extensionSidebar.activeId;
      const item = id && metadata.read(tab, id);
      return typeof item === 'string' && extensionSidebar.includes(item);
    },
    async reviewAtStartup() {
      if (startupReviewed) return;
      startupReviewed = true;
      await projectExtensions.load();
      if (scope.unloading) return;
      startupReview = reviewExtensions(document, projectExtensions.undecided(), projectExtensions.decide);
    },
    legacyModel: (tab: Tab) => metadata.legacyModel(tab),
    has: (tab: Tab) => extensionTabs.get(tab.id) === tab,
    link(tab: Tab, link: ItemLink) { metadata.set(tab, link.extension, link.item); },
    register(tab: Tab) { extensionTabs.set(tab.id, tab); },
    opened(tab: Tab, link?: ItemLink) {
      extensionSidebar.linksChanged(link && { extension: link.extension, item: link.item, session: tab.id });
      projectExtensions.event('opened', tab.id);
    },
    identified(tab: Tab) {
      metadata.identified(tab);
      extensionSidebar.linksChanged();
    },
    closed(tab: Tab, reason: 'deleted' | 'detached') {
      projectExtensions.event('closed', tab.id);
      extensionTabs.delete(tab.id);
      if (reason === 'detached') metadata.rememberClosed(tab);
    },
    removeSessions(keys: string[]) {
      if (scope.workspace) metadata.removeSessions(keys);
      extensionSidebar.linksChanged();
    },
    dispose() {
      startupReview?.();
      itemSurfaces.dispose();
      projectExtensions.dispose();
      extensionSidebar.dispose();
      disposeExtensionSettings(settingsRoot);
    },
  };
}
