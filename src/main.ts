import { projectPort, restoreAppearance } from './project-frame';
import { projectActions as projectCommands, isProjectAction } from './project-sidebar';
import './project-sidebar.css';
import { customizationBrief, type CustomizationAuthoringContext } from './customization-brief';
import { NIMROD_EXTENSION_COMMAND, nimrodExtensionAvailable } from './nimrod-extension-skill';
import type { CustomizationReloadResult, CliCustomizationRequest } from './customization-reload';
import { installUiTemplates, type UiTemplateFiles } from './ui-templates';
import type { ExtensionPresentation } from './extension-activation';
import { setExtensionThemes } from './themes/extension-themes';
import { creationChoices } from './session-creation';
import { createBundledHarnessRegistry, bundledHarnesses } from './bundled-harnesses';
import type { HarnessProject, HarnessSession, SessionRequest } from './harness-contract';
import type { HarnessSessionHost, HarnessDeletionParticipant } from './harness-host';
import { sessionDeletion } from './app/session-deletion';
import type { SessionDeletionTarget } from './session-deletion-operation';
import { mcpAction } from './mcp-inspector';
import { savedSessionKey } from './session-list';
import { blocked, locked, isConnected, isWorking, needsAttention, openEntry, rowPresentation, sessionRow, type ProjectWindow, type Tab, type WindowNotices } from './app/project-session';
import { projectState, sessionBookkeeping } from './app/project-state';
import { extensionHost } from './app/extension-host';
import { hasTranscriptSelection, installComposerFocus } from './app/composer-focus';
import { projectPicker } from './app/project-picker';
import { sessionPages } from './app/session-pages';
import { creationActions, sessionOpening, type ItemLink } from './app/session-opening';
import { sessionActionDispatch } from './app/session-actions';
import { projectNotifications } from './app/session-notifications';
import { checkSessionRetention } from './session-retention';
import { readSavedSidebarSession, type SessionLifecycleOwner } from './session-lifecycle';
import { mountConversationView } from './conversation-view';
import { imageBlob } from './tool-image-preview';
import { installApplicationNotices } from './application-notices';
import { invoke } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { mountWorkspaceShell } from './workspace-shell';
import { mountOpenSession } from './open-session';
import { SessionNavigation, type SessionView, type SelectionIntent, type NavigationSnapshot } from './session-navigation';
import { SessionConnection } from './session-connection';
import { SessionPresenter } from './session-presenter';
import { sessionName } from './session-naming';
import { installSessionContextMenu } from './session-context-menu';
import { installTranscriptLinkMenu } from './transcript-link-menu';
import { installSidebarResize, sidebarWidthKey } from './sidebar-resize';
import { lastUsed, revealSidebarRow } from './session-recency';
import { installSessionTimeRefresh } from './session-sidebar';
import { installDeletionReview } from './deletion-review';
import { listen } from '@tauri-apps/api/event';
import { CardPluginCatalog, type PersonalBundles } from './pi/card-plugins/catalog';
import { installCardPluginLoading } from './card-plugin-loading';
import { installNativePreferences } from './native-preferences';
import { installSettingsSurface } from './settings-surface';
import { AttachmentStore, temporaryAttachmentStore } from './attachment-store';
import { readClipboardImage } from './clipboard-image';
import { writeText } from '@tauri-apps/plugin-clipboard-manager';
import { createThemeSelection } from './themes/selection';
import { settingsChoicePage } from './settings-choice-controls';
import { measureWork } from './performance-diagnostics';
import { SessionDrafts } from './session-drafts';
import { NativeDrafts } from './native-drafts';
import { restoreComposerState } from './pi/webview-state';
import { Dialogs } from './dialogs';
import { COMMAND_USAGE_KEY, readCommandUsage } from './command-ranking';
import { abbreviateHome, projectPathParts } from './project-path';
import { installCommandPalette } from './command-palette';
import { applicationCommands, isApplicationAction, runApplicationAction, type ApplicationActionId } from './application-actions';
import { ACTIONS, actionContextAvailable, actionDefinition, bindingsFor, installKeybindingDispatch, isMac, shortcutLabel, type ActionId } from './keybindings';
import { referenceWindows } from './app/reference-windows';
import transcript from './pi/transcript.html?raw';
import './pi/transcript.css';
import './acp/session.css';
import './copilot/permission-interaction.css';
import './theme.css';
import './typography.css';
import './range-input.css';
import './workspace.css';
import './keybindings.css';
import './modal.css';
import './application-notices.css';
import './utility-button.css';
import './customize-nimrod.css';

const required = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
let applicationNotices: ReturnType<typeof installApplicationNotices> | undefined;
async function main(): Promise<void> {
  // The conversation area accepts browser File drops; elsewhere they must not navigate.
  for (const type of ['dragover', 'drop'] as const) document.addEventListener(type, event => {
    if (event.defaultPrevented || !event.dataTransfer?.types.includes('Files')) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'none';
  });
const notices = applicationNotices = installApplicationNotices(window);
let templateFiles: UiTemplateFiles = {};
try { templateFiles = await invoke<UiTemplateFiles>('read_ui_templates') ?? {}; }
catch (error) { notices.report({ id: 'ui-template-files', operation: 'Read UI templates', message: `${String(error)}. Using bundled defaults.` }); }
const uiTemplates = installUiTemplates(document, templateFiles, message => notices.report({ id: 'ui-templates', operation: 'Load UI templates', message }));
const projectActions = uiTemplates.actions;
let noticeSequence = 0;
const windowNotices: WindowNotices = {
  report: notices.report, resolve: notices.resolve, nextId: prefix => `${prefix}:${++noticeSequence}`,
};
let projectErrorText = '';
// Transitional producer channel: legacy writers no longer own a visible node.
const projectErrors = {
  get textContent() { return projectErrorText; },
  set textContent(text: string | null) {
    projectErrorText = text ?? '';
    if (projectErrorText) notices.report({ id: `project-operation:${++noticeSequence}`, operation: 'Project action', message: projectErrorText });
  },
};
const preferences = await installNativePreferences(message => {
  required('preferences-error').hidden = true;
  if (message) notices.report({ id: 'preferences', operation: 'Read settings', message });
  else notices.resolve('preferences');
  const button = projectActions.settings;
  button.classList.toggle('error', !!message);
  if (message) {
    button.title = 'Settings file error — open Settings for details';
    button.setAttribute('aria-label', 'Settings — settings file error');
  }
});
required('settings-file-path').textContent = preferences.paths.settings;
required('state-file-path').textContent = preferences.paths.state;
const cardPlugins = new CardPluginCatalog();
const extensionStyles = document.createElement('style');
extensionStyles.dataset.extensionWorkspaceStyles = '';
document.head.append(extensionStyles);
let presentationExtensions: readonly ExtensionPresentation[] = [];
let appliedLayout: string | undefined, appliedProjectBar: string | undefined;
function applyExtensionPresentation(entries: readonly ExtensionPresentation[]) {
  presentationExtensions = entries;
  cardPlugins.setExtensions(entries.flatMap(item => item.cards ?? []));
  setExtensionThemes(entries.flatMap(item => item.themes ?? []));
  const css = [...entries].reverse().map(item => item.css ?? '').join('\n');
  if (css !== extensionStyles.textContent) extensionStyles.textContent = css;
  if (!customizationReload) {
    const settingsPage = required<HTMLDialogElement>('settings-page');
    if (settingsPage.open) settingsPage.addEventListener('close', applyManagedLayout, { once: true });
    else applyManagedLayout();
  }
}
const pluginLoading = installCardPluginLoading(cardPlugins, {
  config: () => preferences.cardPlugins(),
  read: name => invoke<string>('read_card_plugin', { name }),
  executable: {
    readModule: (name, expectedManifest) => invoke<string>('read_card_plugin_module', { name, expectedManifest }),
    loadPersonal: () => invoke<PersonalBundles>('load_personal_card_plugins'),
  },
  loading: () => { required('card-plugin-status').textContent = 'Loading card plugins…'; },
  complete: (report, errors) => {
    required('card-plugin-status').textContent = `Card plugins: ${report.personalLoaded} personal (${report.cacheHits} cached), ${report.manifestLoaded} manifest packages. Reload affects new cards.`;
    required('card-plugin-error').hidden = true;
    if (errors) notices.report({ id: `card-plugins:${++noticeSequence}`, cause: 'card-plugins', operation: 'Load card plugins', message: errors }); else notices.store.resolveCause('card-plugins');
  },
});
function reloadCardPlugins(force = false) { return pluginLoading.reload(force); }
// Compiler/module loading must not gate project/session boot or input restoration.
void reloadCardPlugins();
const shell = mountWorkspaceShell({
  create: () => { void newSession(); },
  temporary: () => { void newSession('temporary'); },
  browse: () => { void pickWorkspace(); },
  open: path => { void openWorkspace(path); },
  resume: () => { if (ready && !settings.isOpen) void palette.sessions(); },
  last: () => { void resumeLast().catch(failure => { error.textContent = String(failure); }); },
  recover: () => { void recoverDraft(); },
  filter: selectSidebarView,
}, projectActions);
const conversation = required('conversation');
const error = projectErrors, cwd = required<HTMLInputElement>('cwd');
const dialogs = new Dialogs();
const deletionReview = installDeletionReview(required<HTMLDialogElement>('deletion-review'), {
  canCover: other => other.id === 'command-palette' && palette.isDeleting,
});
const settingsSurface = installSettingsSurface(preferences, notices, false, bundledHarnesses, projectActions.settings, () => presentation.domSnapshot());
const { settings, themes, zoom, runtime, notificationError, notificationProgress, capturePerformance } = settingsSurface;
const settingsKey = 'nimrod.poc.launch';
const state = projectState(preferences, persistenceError);
const { read: stored, save } = state;
const attachmentStore = new AttachmentStore();
const temporaryImages = new Map<string, Blob>();
let ready = false;
let unloading = false;
let customizationReload: Promise<CustomizationReloadResult> | undefined;
function reloadCustomizations(): Promise<CustomizationReloadResult> {
  if (!ready || unloading) return Promise.resolve({ uiTemplates: { applied: false, error: 'Window is not ready' }, cardPlugins: { error: 'Window is not ready' }, projectExtensions: { active: 0, discovered: 0, error: 'Window is not ready' } });
  if (customizationReload) return customizationReload;
  // Activation is part of completion; initial background refresh is not.
  customizationReload = Promise.all([reloadCardPlugins(true),
    workspace ? projectExtensions.load() : { active: 0, discovered: 0 }])
    .then(async ([cardPlugins, projectExtensions]) => ({ uiTemplates: await reloadUiTemplates(), cardPlugins, projectExtensions }))
    .finally(() => { customizationReload = undefined; });
  return customizationReload;
}
async function reloadUiTemplates(): Promise<CustomizationReloadResult['uiTemplates']> {
  try {
    const files = await invoke<UiTemplateFiles>('read_ui_templates');
    if (unloading) return { applied: false, error: 'Window closed during reload' };
    return applyUiTemplates(files ?? {}, true);
  } catch (error) { return reportUiTemplateFailure(error); }
}
function reportUiTemplateFailure(error: unknown): CustomizationReloadResult['uiTemplates'] {
  if (!unloading) notices.report({ id: 'ui-template-reload', operation: 'Reload customizations', message: `Workspace layout: ${String(error)}. The current layout was kept.` });
  return { applied: false, error: String(error) };
}
function applyManagedLayout() { if (!customizationReload) applyUiTemplates(); }
function applyUiTemplates(files = templateFiles, force = false): CustomizationReloadResult['uiTemplates'] {
  if (unloading) return { applied: false, error: 'Window closed during reload' };
  const layout = presentationExtensions.find(item => item.layout !== undefined)?.layout;
  const projectBar = presentationExtensions.find(item => item.projectBar !== undefined)?.projectBar;
  if (!force && layout === appliedLayout && projectBar === appliedProjectBar) return { applied: true };
  try {
    uiTemplates.reload({
      layout: layout ?? files.layout, layoutCss: layout === undefined ? files.layoutCss : undefined,
      projectBar: projectBar ?? files.projectBar, projectBarCss: projectBar === undefined ? files.projectBarCss : undefined,
    });
    templateFiles = files; appliedLayout = layout; appliedProjectBar = projectBar;
    sidebarResize.reload(); refreshShortcutHints(); controls();
    notices.resolve('ui-template-files'); notices.resolve('ui-templates'); notices.resolve('ui-template-reload');
    return { applied: true };
  } catch (error) { return reportUiTemplateFailure(error); }
}
let workspace: string | undefined;
let extensionContext: { project: string; value?: CustomizationAuthoringContext; error?: string } | undefined;
let homeDirectory: string | undefined;
let sidebarVisible = stored('nimrod.sidebar.visible') !== false;
let active: Tab | undefined;
let parked: Tab | undefined;
let foreground = projectPort?.active() ?? true;
const activity = { working: 0, unread: 0 };
function projectActivity(previous?: Tab['membership'], next?: Tab['membership']) {
  if (!projectPort) return;
  activity.working += Number(!!next?.working) - Number(!!previous?.working);
  activity.unread += Number(!!next?.unread) - Number(!!previous?.unread);
  projectPort.activity({ ...activity });
}
// Navigation selection remains independent from the conversation shown by the filter.
const navigation = new SessionNavigation<Tab>({ needsAttention, isWorking, isConnected });
const sessionContextMenu = installSessionContextMenu();
const transcriptLinkMenu = installTranscriptLinkMenu(writeText);
// Read-only lifecycle/storage membership; UI order comes only from navigation projections.
const tabs = navigation.open();
const scope: ProjectWindow = {
  tabs,
  get workspace() { return workspace; },
  get ready() { return ready; },
  get unloading() { return unloading; },
  get settingsOpen() { return settings.isOpen; },
  get presented() { return presentation.current; },
};
const bookkeeping = sessionBookkeeping(state, () => workspace);
const projects = projectPicker(scope, state, {
  enterWorkspace, render: paths => shell.setRecent(paths), showProjects: () => palette.projects(),
  error: message => { error.textContent = message; },
});
const { pickWorkspace, openWorkspace } = projects;

// Sidebar choices, linked navigation and notification clicks supersede one
// another, even while a picker or a native focus request is still pending.
let navigationRevision = 0;
function beginNavigation(): () => boolean {
  const revision = ++navigationRevision;
  const inWindow = projectPort?.navigation();
  return () => revision === navigationRevision && (!inWindow || inWindow());
}
let sidebarView: SessionView = 'all';
const presentation = new SessionPresenter<Tab>({
  sessions: () => tabs, conversation, alternateVisible: () => extensions.itemDetailsOpen,
  identityChanged: identity => uiTemplates.update({ 'session.present': identity.present, 'session.title': identity.title,
    'session.badge': identity.badge, 'session.badgeTitle': identity.badgeTitle, 'session.harness': identity.harness }),
  emptyFocus: () => extensionSidebar.activeTab ?? required(`sidebar-${sidebarView}`),
  switched: () => { extensionSidebar.mark(); syncPopouts(); }, controlsChanged: reloadControl,
});
installComposerFocus(window, () => presentation.current?.root);
const extensions = extensionHost(scope, state, windowNotices, {
  dialogs, settingsSurface, settingsRoot: required('project-extension-settings'),
  presentationChanged: applyExtensionPresentation, revokeCards: groups => cardPlugins.setExtensions(groups),
  tablist: required('sidebar-views'), panel: required('sidebar-session-panel'), itemPanel: required('extension-item-panel'),
  nativeTab: () => required(`sidebar-${sidebarView}`),
}, {
  get harnesses() { return harnesses; },
  get opening() { return opening; },
  recency: bookkeeping.recency, model: bookkeeping.model, deletionPending: () => deletions.pending, beginNavigation, activate, collectionPresentationChanged,
});
const { projectExtensions, extensionSidebar, manageExtension } = extensions;

const references = await referenceWindows(scope, windowNotices, {
  palette: () => palette, dialogs, canPin, activate,
});
const { popouts, syncPopouts, canBrowseNotes, showSessionNotes } = references;

function persistenceError(e: unknown): void {
  notices.report({ id: `storage:${++noticeSequence}`, operation: 'Save local data', message: String(e) });
}
function draftPersistenceError(e: unknown): void {
  notices.report({ id: 'draft-storage', cause: 'draft-storage', operation: 'Save drafts', message: String(e) });
}
let nativeDrafts: NativeDrafts | undefined;
function makeDrafts(values: Record<string, unknown> = {}): SessionDrafts {
  return new SessionDrafts({ drafts: values }, undefined, () => {}, (key, value) => nativeDrafts?.change(key, value));
}
const sidebarResize = installSidebarResize(window, {
  layout: required('workspace-layout'), sidebar: required('session-sidebar'),
  handle: required('sidebar-resizer'), toggle: projectActions.sidebar,
}, {
  read: () => workspace ? stored(sidebarWidthKey(workspace)) : undefined,
  save: width => { if (workspace) save(sidebarWidthKey(workspace), width); },
}, { side: uiTemplates.sidebarSide });
let drafts = makeDrafts();
function lastSession() { return harnesses.get(harnesses.primaryId).saved.last(); }
const notifications = projectNotifications(scope, {
  enabled: () => preferences.notificationsEnabled(), error: notificationError, progress: notificationProgress,
  updateTab, beginNavigation,
  show: tab => {
    // Dismiss shell navigation, never resolve/cancel pending harness input.
    if (projectPort && !projectPort.revealNotification()) return;
    palette.close(); settings.close();
    activate(tab, 'notification');
  },
});
const selectedConnection = new SessionConnection<Tab>({
  selected: () => projectPort && !projectPort.active() ? undefined : presentation.current,
  eligibility: tab => {
    if (!ready || unloading || !workspace || !tabs.includes(tab) || !tab.project.availability.available() || tab.closing || tab.reloading || tab.awaitingSelection) return 'unavailable';
    return tab.lifecycle.eligibility();
  },
  connect: async tab => {
    const timing = tab.lifecycle.identity ? settingsSurface.performanceProbe.start?.() : undefined;
    try { await tab.lifecycle.connect({ acceptedAction: true }); }
    finally { timing?.('saved-session-connect', undefined, presentation.current === tab && (!projectPort || projectPort.active())); }
  },
  failed: (tab, error) => { if (tabs.includes(tab)) showNotice(tab, `Could not connect ${tab.lifecycle.label}: ${error}`, true); },
});
let registryConstructed = false, deletionCoordinatorReady = false;
const harnesses = createBundledHarnessRegistry({
  project: () => workspace, current: () => !unloading, applicationReady: () => ready, deletionPending: () => deletionCoordinatorReady && deletions.pending,
  runtime: () => ({ ...runtime.current() }), store: { read: stored, save }, recency: bookkeeping.recency,
  open: () => tabs.map(sessionRow), drafts: () => drafts, transcriptLog: settingsSurface.transcriptLog,
  participants: () => tabs.map<HarnessDeletionParticipant>(tab => {
    const composer = restoreComposerState(tab.drafts.read());
    return { reference: tab.lifecycle.identity, token: tab.token, title: tab.title, busy: deletionBusy(tab),
      hasDraft: !!(composer.draft.trim() || composer.attachments?.length || composer.recovered.length),
      lock: (locked, executing) => { tab.deleting = locked; if (executing !== undefined) tab.deletionExecuting = executing; else if (!locked) tab.deletionExecuting = false; tab.receive?.({ type: 'deletionLock', locked }); updateTab(tab); },
      failed: message => { tab.ended = true; tab.lifecycle.disconnect('Session deletion did not complete'); showNotice(tab, message); } };
  }),
  changed: () => { if (!registryConstructed || unloading) return; publishAllRows(); controls(); selectedConnection.barriersChanged(); },
  notice: notice => { if (!unloading) notices.report(notice); }, resolve: id => notices.resolve(id),
});
registryConstructed = true;
const { deletions, tabDeletion, deletable, deleteSession, deleteSavedSession } =
  sessionDeletion(scope, windowNotices, {
    deletionReview, cancelDialogs: token => dialogs.cancel(token), updateTab, closeTab,
    deleted: removeDeletedSessions, detachLocalEntry,
    changed: () => { publishAllRows(); controls(); selectedConnection.barriersChanged(); },
  });
deletionCoordinatorReady = true;
for (const project of harnesses.projects) deletions.register(context => project.deletion(context));
const unlistenNotificationClicks = await notifications.listenForClicks();
let creationDefaultId = preferences.defaultHarness();
preferences.subscribe(() => {
  void reloadCardPlugins(); refreshShortcutHints();
  if (creationDefaultId !== preferences.defaultHarness()) { creationDefaultId = preferences.defaultHarness(); controls(); }
});
const unlistenDraftErrors = await listen<string>('nimrod-draft-error', event => draftPersistenceError(event.payload));
const unlistenDraftClose = projectPort ? () => {} : await getCurrentWindow().onCloseRequested(() => {
  // Rust owns child shutdown/window destruction and flushes staged drafts.
  void nativeDrafts?.flush().catch(draftPersistenceError);
});
window.addEventListener('pagehide', () => { void nativeDrafts?.flush().catch(draftPersistenceError); });
const disposeTimeRefresh = installSessionTimeRefresh(window, () => {
  for (const tab of tabs) refreshTime(tab);
  extensionSidebar.refreshTimes();
});
function disposeProject() {
  if (unloading) return;
  unloading = true;
  harnesses.dispose();
  notices.dispose();
  settingsSurface.dispose();
  disposeTimeRefresh(); unlistenDraftErrors(); unlistenDraftClose();
  pluginLoading.dispose(); uiTemplates.dispose(); dialogs.dispose();
  extensions.dispose(); extensionStyles.remove(); setExtensionThemes([]); sessionContextMenu.dispose(); transcriptLinkMenu.dispose(); sidebarResize.dispose(); preferences.dispose();
  references.dispose(); deletions.dispose(); deletionReview.dispose(); unlistenNotificationClicks();
  for (const tab of tabs) { tab.sidebar.dispose(); tab.integration.interactions.dispose(); tab.notices.dispose(); tab.receive?.({ type: 'sessionDisconnected' }); tab.view.dispose(); tab.lifecycle.disconnect('Window closed'); }
  shell.dispose();
  keybindingDispatch.dispose(); unlistenProjectSettings(); unlistenImageDrop();
  unlistenProjectPicker(); unlistenCliAction(); palette.dispose();
}
window.addEventListener('unload', disposeProject, { once: true });

function recoverableDrafts(): { key: string; label: string }[] {
  return drafts.recoverable().filter(o => !tabs.some(t => o.key === t.lifecycle.draftScope || o.key === `unassigned:${t.id}` || o.key === `temporary:${workspace}:${t.id}`));
}
function canRecoverDraft(): boolean {
  return !!workspace && !!creationChoices(harnesses.projects, 'saved').length && !!recoverableDrafts().length;
}
function supportsRename(tab: Tab): boolean {
  return tab.project.availability.available() && tab.integration.naming.supported();
}
function controls(): void {
  const primary = harnesses.get(harnesses.primaryId);
  const preferred = preferences.defaultHarness();
  shell.setState({
    ready, project: !!workspace, empty: !!workspace && !tabs.length && sidebarView === 'all' && !extensionSidebar.active && !extensions.itemDetailsOpen,
    sidebar: !!workspace && sidebarVisible, saved: !!creationChoices(harnesses.projects, 'saved').length,
    temporary: !!creationChoices(harnesses.projects, 'temporary').length,
    newTitle: 'New session · ' + (harnesses.projects.find(project => project.id === preferred)?.label ?? preferred),
    resume: primary.availability.available() && !!lastSession(), recover: canRecoverDraft(),
  });
  sidebarResize.refresh();
  renderSidebar(); reloadControl();
}
function navigationSnapshot(): NavigationSnapshot<Tab> { return navigation.snapshot(sidebarView, foreground ? presentation.current : parked, active); }
function sidebarTabs(): readonly Tab[] { return navigationSnapshot().visible; }
function touchTab(tab: Tab): void {
  tab.lastUsed = navigation.nextRecency();
  extensionSidebar.linksChanged();
  refreshTime(tab);
  renderSidebar(tab.rowNode);
  // Recency moves only within its pin group; Unread retains inbox arrival.
  if (presentation.current === tab && sidebarView !== 'unread') {
    shell.scrollSidebar(panel => {
      if (presentation.current !== tab || sidebarView === 'unread') return;
      if (tab.pinned || !tabs.some(item => item.pinned)) panel.scrollTop = 0;
      else revealSidebarRow(panel, tab.rowNode);
    });
  }
  persistTabs();
}
function canPin(tab: Tab, lock = locked(tab)): boolean {
  return ready && !unloading && extensions.has(tab) && !tab.closing && !tab.reloading && !tab.deleting && !lock;
}
function canClose(tab: Tab): boolean {
  return canPin(tab) && !tab.starting;
}
async function runSessionRowAction(tab: Tab, action: 'pin' | 'close' | 'delete' | 'rename', pinned = !tab.pinned): Promise<void> {
  if (!ready || unloading || !tabs.includes(tab) || settings.isOpen) return;
  if (action === 'pin') {
    if (!canPin(tab) || tab.pinned === pinned) return;
    tab.pinned = pinned;
    extensionSidebar.linksChanged();
    // Presentation-only: no activation, connection, transcript reset or recency change.
    updateTab(tab);
    if (pinned) shell.scrollSidebar(panel => {
      if (tab.pinned && tab.rowNode.isConnected) revealSidebarRow(panel, tab.rowNode, 'prefer-top');
    });
    persistTabs();
  } else if (action === 'close') {
    if (canClose(tab)) await closeTab(tab);
  } else if (action === 'rename') await renameSession(tab);
  else await deleteSession(tab);
}
async function showSessionContextMenu(tab: Tab, position: { x: number; y: number }): Promise<void> {
  if (!ready || unloading || settings.isOpen || document.querySelector('dialog[open]') || !tabs.includes(tab)) return;
  const pinned = !tab.pinned;
  await sessionContextMenu.show({
    valid: () => !unloading && tabs.includes(tab) && !settings.isOpen && !document.querySelector('dialog[open]'),
    pin: { label: pinned ? 'Pin session' : 'Unpin session', enabled: canPin(tab), run: () => runSessionRowAction(tab, 'pin', pinned) },
    rename: { label: 'Rename session…', visible: supportsRename(tab), enabled: canClose(tab) && !blocked(tab), run: () => runSessionRowAction(tab, 'rename') },
    close: { label: 'Close session', enabled: canClose(tab), run: () => runSessionRowAction(tab, 'close') },
    notes: { label: 'Session notes…', enabled: canBrowseNotes(tab), run: () => showSessionNotes(tab) },
    extensions: projectExtensions.actions(tab.id, true),
    delete: { label: tabDeletion(tab)?.label || 'Delete session…', visible: tab.project.availability.available(), enabled: deletable(tab), run: () => runSessionRowAction(tab, 'delete') },
    error: error => notices.report({ id: `session-menu:${++noticeSequence}`, owner: tab.id, operation: 'Session menu', message: String(error) }),
  }, { x: position.x * window.devicePixelRatio, y: position.y * window.devicePixelRatio });
}
function renderSidebar(moved?: HTMLElement): void {
  measureWork(settingsSurface.performanceProbe, 'sidebar-reconcile', () => reconcileSidebar(moved));
}
function reconcileSidebar(moved?: HTMLElement): void {
  settingsSurface.performanceProbe.count?.('sidebar-rows', tabs.length);
  const visible = sidebarTabs();
  const membership = new Set(visible);
  const current = presentation.current;
  if (current && !(extensionSidebar.active ? extensions.presentInCollection(current) : membership.has(current)))
    presentation.show(undefined);
  shell.setSidebar({
    view: sidebarView, counts: navigation.counts(), collection: extensionSidebar.active,
    rows: [...visible, ...tabs.filter(tab => !membership.has(tab))].map(tab => tab.rowNode),
    visibleCount: visible.length,
    pinBoundary: visible[0]?.pinned ? visible.find(tab => !tab.pinned)?.rowNode : undefined,
  }, moved);
}
function collectionPresentationChanged(intent: 'navigation' | 'inventory' | 'details'): void {
  if (!ready || unloading) return;
  const target = extensions.itemDetailsOpen ? undefined : extensionSidebar.active
    ? active && extensions.presentInCollection(active) ? active : undefined
    : navigation.presented(navigationSnapshot());
  if (!foreground) { parked = target; return; }
  const changed = target !== presentation.current;
  if (changed || intent !== 'inventory') presentation.show(target);
  if (changed && (intent === 'navigation' || !target)) selectedConnection.request();
  if (changed || intent !== 'inventory' || !extensionSidebar.active) controls();
}
function selectSidebarView(view: SessionView): void {
  extensions.closeItemDetails();
  extensionSidebar.leave();
  navigationRevision++;
  const returningToAll = view === 'all' && sidebarView !== 'all';
  sidebarView = view;
  if (workspace) save(`nimrod.sidebar.view:${workspace}`, view);
  const target = navigation.presented(navigationSnapshot());
  if (target) activate(target, 'restore');
  else presentation.show(undefined);
  controls();
  if (returningToAll && target) revealSelection(target);
}
function promptPending(tab: Tab): boolean { return tab.integration.presentation.snapshot().pending; }
function deletionBusy(tab: Tab): boolean {
  return tab.starting || tab.closing || tab.reloading || !!tab.inputCount || tab.integration.presentation.snapshot().destructiveBusy;
}
function reloadable(tab: Tab): boolean { return tab.project.availability.available() && tab.integration.reload.available(); }
function reloadControl(): void {
  const active = presentation.current;
  const operation = tabDeletion(active);
  const unavailable = !active ? 'no open session' : deletions.pending ? 'deletion pending'
    : !operation?.available() ? operation?.unavailableReason || 'requires saved history and harness deletion support'
    : active.starting || active.closing || active.reloading ? 'session lifecycle operation pending' : undefined;
  shell.setCommands({
    hidden: !!active && !active.project.availability.available(),
    reloadDisabled: !ready || !active || !reloadable(active) || active.deleting || locked(active) || blocked(active) || active.starting || active.closing || active.reloading,
    deleteDisabled: !deletable(active),
    deleteLabel: operation?.label.replace('…', '') || 'Delete session',
    deleteTitle: `${operation?.label || 'Delete session…'}${unavailable ? ` — ${unavailable}` : ''}`,
    reloadTitle: active?.integration.reload.reason() ?? 'Reload session — no open session',
  });
}
function persistTabs(): void {
  measureWork(settingsSurface.performanceProbe, 'bookkeeping-prepare', () => bookkeeping.persist(tabs, active));
}

async function enterWorkspace(path: string): Promise<void> {
  workspace = path; cwd.value = path;
  loadExtensionContext(path);
  await preferences.refresh();
  refreshShortcutHints();
  bookkeeping.loadRecency(key => harnesses.projects.some(project => project.saved.removed(key)));
  ready = false; controls();
  sidebarResize.reload();
  const savedView = stored(`nimrod.sidebar.view:${path}`);
  sidebarView = savedView === 'attention' || savedView === 'unread' ? 'unread' : savedView === 'working' ? 'working' : 'all';
  nativeDrafts = new NativeDrafts(path, draftPersistenceError);
  try { drafts = makeDrafts(await nativeDrafts.load()); }
  catch (failure) { persistenceError(failure); throw failure; }
  const { name, parent } = projectPathParts(path);
  uiTemplates.update({ 'project.name': name, 'project.parent': abbreviateHome(parent, homeDirectory), 'project.path': path });
  save(settingsKey, { cwd: path });
  projects.remember(path);
  const layout = bookkeeping.layout();
  for (const value of Array.isArray(layout?.tabs) ? layout.tabs : []) {
    const entry = readSavedSidebarSession(value);
    if (!entry) continue;
    let project: HarnessProject;
    try { project = harnesses.forReference(entry); } catch { continue; }
    const key = project.saved.key(entry);
    if (project.saved.removed(key) || tabs.some(tab => tab.lifecycle.key === key)) continue;
    try {
      const prepared = await project.saved.prepare(entry, { title: entry.name, lastUsed: entry.lastUsed, pinned: entry.pinned }, true);
      if (unloading) return;
      const tab = createTab(prepared.request, project, prepared.title, prepared.lastUsed, prepared.pinned);
      tab.receive?.({ type: 'sessionReset', composerState: tab.drafts.read() });
    } catch (failure) { if (!project.saved.removed(key)) persistenceError(failure); }
  }
  ready = true;
  for (const project of harnesses.projects) {
    if (tabs.some(tab => tab.project === project)) project.history.associate();
    else project.history.source();
  }
  // Restore membership and drafts, not the previously selected conversation.
  presentation.show(undefined);
  publishAllRows();
  void extensions.reviewAtStartup();
  controls(); syncPopouts();
  // Apply after the restored rows and their ordinary scroll anchor have committed.
  shell.scrollSidebar(panel => { panel.scrollTop = 0; });
  if (!unloading) await invoke('cli_action_window_ready').catch(error => notices.report({ id: 'cli-actions', operation: 'Enable CLI actions', message: String(error) }));
}
async function ensureWorkspace(): Promise<boolean> { return !!workspace || await openWorkspace(cwd.value.trim()); }
const opening = sessionOpening(scope, harnesses, windowNotices, {
  palette: () => palette, defaultHarness: () => preferences.defaultHarness(), ensureWorkspace,
  nextRecency: () => navigation.nextRecency(), createTab, activate,
});
const { newSession, requestCreation, openSavedReference } = opening;
const palette: ReturnType<typeof installCommandPalette> = installCommandPalette(window, required<HTMLDialogElement>('command-palette'), {
  canOpen: () => ready,
  error: (message, operation) => notices.report({ id: `palette:${operation}:${++noticeSequence}`, operation, message }),
  shortcuts: false,
  ranking: {
    usage: () => readCommandUsage(preferences.readState(COMMAND_USAGE_KEY)),
    record: id => {
      // Native read-modify-write serializes acceptance across project windows.
      // Failure reports independently; never blocks or replays the command.
      void preferences.recordCommandUsage(id).catch(error => {
        notices.report({ id: `command-history:${++noticeSequence}`, operation: 'Save command history', message: String(error) });
      });
    },
  },
  ...sessionPages(scope, windowNotices, {
    projects: harnesses.projects, deletions, recency: bookkeeping.recency,
    model: reference => bookkeeping.model(harnesses.forReference(reference).saved.key(reference), reference),
    ordered: () => navigation.all(), activate, openSavedReference, deleteSavedSession,
    changed: () => { publishAllRows(); controls(); },
  }),
  projects: projects.paletteProjects,
  commands: () => {
    const active = presentation.current;
    return [
    ...applicationCommands(window, runApplication),
    ...(projectPort ? projectCommands.filter(id => projectPort?.enabled(id)).map(id => ({
      id, label: actionDefinition(id).label, detail: 'Open projects', next: id === 'switch-project',
      run: () => { palette.close(); return projectPort?.run(id); },
    })) : []),
    { id: 'open-recent-project', label: 'Open recent project…', detail: 'Open or focus a previously opened project', next: true, run: () => palette.projects() },
    { id: 'capture-performance', label: 'Capture performance report', detail: settingsSurface.performancePath ? `Last report: ${settingsSurface.performancePath}` : 'Save recent timing data and copy its path; enable in global Settings → Diagnostics first.', run: () => capturePerformance(true) },
    { id: 'reload-customizations', label: 'Reload customizations', detail: 'Reload layout, Project bar, card plugins and project extensions without restarting agents', keywords: actionDefinition('reload-customizations').keywords, run: async () => { await reloadCustomizations(); } },
    { id: 'select-theme', label: 'Select theme…', detail: 'Preview bundled VS Code themes and saved imports', next: true, run: () => pickTheme() },
    ...(canRecoverDraft() ? [{ id: 'recover-draft', label: 'Recover draft…', detail: 'Copy a retained draft into a new session without sending it', run: recoverDraft }] : []),
    { id: 'resume', label: 'Resume session…', detail: 'Open a saved conversation in this project', next: true, run: () => palette.sessions() },
    { id: 'delete-sessions', label: 'Delete sessions…', detail: 'Repeatedly review and delete supported saved sessions in this project', next: true, run: () => palette.deleteSessions() },
    ...opening.commands(),
    ...harnesses.projectActions().filter(action => action.available()).map(action => ({ ...action, run: () => runProjectAction(action.id) })),
    ...(tabs.length ? [{ id: 'switch-session', label: 'Switch session…', detail: 'All open sessions, regardless of sidebar view', next: true, run: () => palette.openSessions() }] : []),
    ...(active ? sessionCommands(active) : []),
    ...(active && canBrowseNotes(active) ? [{ id: 'session-notes', label: 'Session notes…', detail: 'Find, open or delete captures from this session', next: true, run: () => showSessionNotes(active) }] : []),
    ...(active && !customizationAvailability(active) ? [{ id: 'customize-nimrod', label: 'Customize Nimrod…', detail: 'Insert /nimrod-extension into the Composer without sending', run: () => requestCustomization(active) }] : []),
    ...(active && reloadable(active) ? [
      { id: 'reload', label: 'Reload session', detail: active.integration.reload.detail, run: () => reloadSession(active!) },
    ] : []),
    ...(active && tabDeletion(active)?.available() ? [{
      id: 'delete', label: tabDeletion(active)!.label, detail: tabDeletion(active)!.detail, run: () => runSessionRowAction(active, 'delete'),
    }] : []),
    ...extensions.commands(active),
    ...(active && supportsRename(active) ? [{ id: 'rename', label: 'Rename session…', detail: 'Change this conversation’s harness-owned name', run: () => runSessionRowAction(active, 'rename') }] : []),
    ...(active ? [
      { id: 'pin', label: active.pinned ? 'Unpin session' : 'Pin session', detail: 'Keep this session above unpinned sessions in the sidebar', run: () => runSessionRowAction(active, 'pin') },
      { id: 'close', label: 'Close session', detail: 'Stop its agent and remove it from the sidebar; saved history stays', run: () => runSessionRowAction(active, 'close') },
    ] : []),
    { id: 'sidebar', label: sidebarVisible ? 'Hide sidebar' : 'Show sidebar', detail: 'Toggle the open-session navigation pane', run: () => projectActions.sidebar.click() },
    { id: 'settings', label: 'Global Settings…', detail: 'Defaults for all projects, notifications and keybindings', run: () => invoke('open_global_settings') },
    ...(workspace ? [{ id: 'project-settings', label: 'Project settings…', detail: 'Override global defaults for this project', run: () => settings.open() }] : []),
    { id: 'keybindings', label: 'Edit keybindings…', detail: 'Customize shortcuts for Nimrod commands', run: openKeybindings },
    ].map(item => ({ ...item, shortcut: ACTIONS.some(action => action.id === item.id) ? shortcutHint(item.id as ActionId) : undefined }));
  },
});
const { sessionCommands, sessionActions, runSessionAction, cancelConfiguration } =
  sessionActionDispatch(scope, windowNotices, palette);

const pickTheme = createThemeSelection(palette, preferences, themes);
settingsSurface.onSelectTheme(pickTheme);
settingsSurface.onChooseSetting(settingsChoicePage(palette, required<HTMLDialogElement>('settings-page')));
const unlistenProjectPicker = await projects.listenForRequests();

function sessionHost(tab: Tab, owner: SessionLifecycleOwner): HarnessSessionHost {
  const project = workspace ?? '';
  const current = () => !unloading && workspace === project && tabs.includes(tab);
  const selected = () => presentation.current === tab && (!projectPort || projectPort.active());
  let noticeResetToken: string | undefined;
  const focusComposer = () => {
    if (current() && selected() && !settings.isOpen && !tab.closing && !tab.reloading && !document.querySelector('dialog[open]') &&
      !tab.root.querySelector('.modal-overlay.open') && !hasTranscriptSelection(tab.root))
      tab.root.querySelector<HTMLTextAreaElement>('[data-pi-id="prompt"]')?.focus({ preventScroll: true });
  };
  return {
    id: tab.id, project, ownership: owner, drafts: tab.drafts,
    performance: settingsSurface.performanceProbe, transcriptLog: settingsSurface.transcriptLog, diagnosticLog: settingsSurface.diagnosticLog,
    lifetime: {
      current, selected, settingsOpen: () => settings.isOpen,
      closing: () => tab.closing, reloading: () => tab.reloading, deleting: () => tab.deleting,
      available: options => ready && !!project && current() && !tab.deleting && !tab.closing && !blocked(tab) && !locked(tab) && (!!options.acceptedAction || !settings.isOpen),
      conflicts: reference => tabs.some(other => other !== tab && other.lifecycle.identity && savedSessionKey(other.lifecycle.identity) === savedSessionKey(reference)),
    },
    effects: {
      publish: message => {
        if (current() && message.type === 'sessionReset' && tab.token !== noticeResetToken) {
          noticeResetToken = tab.token;
          // Reload retires old-runtime notices only once replacement starts.
          // Pi can reset again during identity validation; retain new notices.
          if (tab.reloading) notices.store.resolveOwner(tab.id);
        }
        tab.receive?.(message);
      }, title: () => tab.title,
      changed: change => {
        if (!current()) return;
        if (change?.title !== undefined) tab.title = change.title;
        if (change?.clearFailed) tab.failed = false;
        if (tab.starting) tab.awaitingSelection = false;
        updateTab(tab); if (change?.persist) persistTabs();
      },
      identified: () => {
        if (!current()) return;
        harnesses.assertIdentity(tab.project, tab.integration);
        extensions.identified(tab);
        persistTabs(); syncPopouts();
      },
      retire: () => { tab.cancelPreference?.(); if (tab.token) dialogs.cancel(tab.token); },
      input: delta => { tab.inputCount += delta; if (current()) updateTab(tab); },
      settled: token => {
        if (current() && tab.token === token && isConnected(tab) && !tab.ended && !tab.inputCount)
          projectExtensions.event('settled', tab.id);
      },
      attention: notifications.attention(tab, current, selected),
      notice: notice => { if (current() && !tab.closing) notices.report({ ...notice, id: `${tab.id}:${notice.id}`, owner: tab.id }); },
      resolve: id => notices.resolve(`${tab.id}:${id}`),
      connection: (message, retry, details) => { if (current() && !tab.closing && !tab.deleting) showNotice(tab, message, retry, details); },
      hasConnectionOutcome: () => !!tab.view.hasConnectionOutcome?.(),
      storageFailure: persistenceError,
      flushDrafts: async () => { await nativeDrafts?.flush(); },
    },
    ui: { document, root: tab.root, palette, dialogs, focusComposer,
      canPresent: () => current() && selected() && !tab.closing && !tab.reloading && !tab.deleting && !tab.ended
        && !settings.isOpen && !document.querySelector('dialog[open]:not(#command-palette)'),
      withDialog: (action, title) => withTabDialog(tab, action, title),
    },
  };
}
function createTab(request: SessionRequest, project: HarnessProject, title = request.mode === 'temporary' ? 'Temporary session' : project.creation.title, used = 0, pinned = false, copyDraft?: string, link?: ItemLink): Tab {
  const id = crypto.randomUUID();
  const root = document.createElement('section'); root.className = 'session-view'; root.id = `panel-${id}`; root.setAttribute('role', 'region'); root.hidden = true;
  root.innerHTML = transcript;
  // Retain stable semantic hooks for CSS and root-scoped lookup, with unique DOM/ARIA IDs.
  for (const node of root.querySelectorAll<HTMLElement>('[id]')) { node.dataset.piId = node.id; node.id = `${id}-${node.id}`; }
  const notice = document.createElement('div'); notice.className = 'tab-notice'; notice.hidden = true; root.append(notice);
  conversation.append(root);
  const sessionNotices = installApplicationNotices(window, notices.store, { owner: id, container: root });
  const sidebar = mountOpenSession(id, root, mcpAction.label, {
    mac: isMac(window),
    select: () => activate(tab, 'row'),
    pin: () => { void runSessionRowAction(tab, 'pin'); },
    close: () => { void runSessionRowAction(tab, 'close'); },
    menu: position => { void showSessionContextMenu(tab, position); },
    inspect: () => { if (presentation.current === tab) void runSessionAction(tab, 'mcp'); },
  });
  const { row, rowNode, extensionIndicator } = sidebar;
  const owner: SessionLifecycleOwner = { starting: false, ended: false };
  let integration!: HarnessSession;
  const tab: Tab = { id, title, pinned, project, get integration() { return integration; }, get lifecycle() { return integration.lifecycle; },
    get token() { return owner.token; }, set token(value) { owner.token = value; },
    get starting() { return owner.starting; }, set starting(value) { owner.starting = value; },
    get ended() { return owner.ended; }, set ended(value) { owner.ended = value; },
    lastUsed: lastUsed(used), root, notice, notices: sessionNotices, sidebar, row, rowNode, extensionIndicator,
    drafts: drafts.fork(), closing: false, reloading: false, deleting: false, deletionExecuting: false,
    awaitingSelection: false, inputCount: 0, unread: false, failed: false,
    view: { userTextLifetime: {}, stageSlashCommand: () => 'Session view is not ready', receiveImageDrop() {}, preparingImages: () => false, setActive() {}, scrollToBottom() {}, dispose() {} } };
  try { integration = harnesses.create(project, sessionHost(tab, owner), request); }
  catch (error) { sidebar.dispose(); sessionNotices.dispose(); root.remove(); throw error; }
  const savedKey = tab.lifecycle.key;
  tab.lastModel = bookkeeping.model(savedKey, tab.lifecycle.identity);
  if (tab.lastModel) tab.modelCacheKey = savedKey;
  else tab.lastModel = extensions.legacyModel(tab);
  tab.failed = blocked(tab);
  root.addEventListener('focusin', event => { if (event.target instanceof HTMLElement) tab.focus = event.target; });
  tab.drafts.select(integration.lifecycle.draftScope ?? (integration.drafts.durability === 'memory' ? `temporary:${workspace}:${id}` : `unassigned:${id}`), copyDraft);
  const temporary = integration.drafts.durability === 'memory' ? temporaryAttachmentStore(temporaryImages) : undefined;
  const images = temporary ?? attachmentStore;
  function guardCardAction(): void {
    if (!ready || !workspace || presentation.current !== tab || !tabs.includes(tab) || tab.closing || tab.reloading || tab.deleting || document.querySelector('dialog[open]')) throw new Error('Card action is no longer available');
  }
  tab.view = mountConversationView({
    projectDirectory: workspace,
    interaction: integration.conversation.interaction,
    messageInput: integration.conversation.messageInput,
    loadOlderHistory: () => integration.conversation.history.loadOlder(),
    commands: integration.commands,
    extensionSkillBrief: () => {
      const context = extensionContext;
      if (context?.project === workspace && context?.value)
        return customizationBrief(context.value, { id: project.id, label: project.label });
      if (workspace && (!context || context.project !== workspace || context.error)) loadExtensionContext(workspace);
      throw new Error(context?.error ?? 'Nimrod extension guidance is loading. Try Send again; your draft was kept.');
    },
    transcriptTurns: () => preferences.transcriptTurns(),
    onTranscriptTurnsChanged: refresh => {
      let limit = preferences.transcriptTurns();
      return preferences.subscribe(() => {
        const next = preferences.transcriptTurns();
        if (limit !== next) { limit = next; refresh(); }
      });
    },
    sendAutoFollow: () => preferences.sendAutoFollow(),
    autocompleteAccept: () => preferences.autocompleteAccept(),
    performance: settingsSurface.performanceProbe,
    reportNotice: notice => {
      if (unloading || tab.closing || !tabs.includes(tab)) return;
      notices.report({ ...notice, id: `${tab.id}:${notice.id}`, owner: tab.id });
    },
    resolveNotice: id => notices.resolve(`${tab.id}:${id}`),
    resolveNoticeCause: cause => notices.store.resolveCause(cause, tab.id),
    cardSource: { backend: project.id },
    cardRenderers: cardPlugins,
    cardRenderer: data => cardPlugins.select(data),
    customMessageRenderer: data => cardPlugins.selectCustomMessage(data),
    showFileLinkMenu: (href, position) => {
      void transcriptLinkMenu.show({
        href,
        valid: () => {
          if (unloading || settings.isOpen) return false;
          try { guardCardAction(); return true; } catch { return false; }
        },
        error: (operation, error) => {
          if (unloading || tab.closing || !tabs.includes(tab)) return;
          notices.report({ id: `transcript-link:${++noticeSequence}`, owner: tab.id, operation, message: String(error) });
        },
      }, position);
    },
    cardActions: {
      copy: async text => { guardCardAction(); await writeText(text); },
      openLink: async href => { guardCardAction(); await invoke('open_card_link', { href }); },
      popOutCode: async (text, language) => {
        guardCardAction();
        popouts.open({ session: tab.id, title: tab.title, text, language }, () => {
          try { guardCardAction(); return true; } catch { return false; }
        });
        await popouts.settled();
      },
    },
    attachments: {
      readClipboard: readClipboardImage,
      put: (blob, name) => images.put(blob, name),
      get: image => images.get(image),
      dispose: temporary?.dispose,
    },
    getState: () => tab.drafts.read(),
    setState: value => {
      const previous = tab.drafts.read() as { draft?: string; recovered?: unknown; attachments?: unknown } | undefined;
      try { tab.drafts.writeComposer(value); } catch (e) { persistenceError(e); }
      const next = value as typeof previous;
      temporary?.retainDraft(tab.drafts.read());
      // Best-effort durability of cleared drafts, not a gate on prompt dispatch.
      if (tab.integration.drafts.durability !== 'memory' && (previous?.recovered !== next?.recovered || previous?.attachments !== next?.attachments || (previous?.draft && !next?.draft))) void nativeDrafts?.flush().catch(draftPersistenceError);
    },
    onMessage: receive => { tab.receive = message => receive(integration.conversation.history.present(message)); },
    promptSubmitted: () => {
      if (!unloading && tabs.includes(tab) && tab.integration.conversation.state && !tab.ended && !tab.closing && !tab.reloading && !tab.deleting) touchTab(tab);
    },
    postMessage: message => {
      // Mount readiness is local view bookkeeping, not a harness operation.
      // The shell supplies its initial snapshot before any controller exists.
      if (message.type === 'ready' || message.type === 'deletionState') return;
      if (tab.deleting) return;
      if (message.type === 'popOutResponse' || message.type === 'popOutCode') {
        const response = message.type === 'popOutResponse';
        const language = response ? 'markdown' : message.language;
        if (typeof message.text === 'string' && typeof language === 'string') {
          popouts.open({ session: tab.id, title: tab.title, text: message.text, language, ...(response ? { response } : {}) },
            () => presentation.current === tab && !tab.closing && !tab.deleting && tabs.includes(tab));
        }
        return;
      }
      if (tab.closing || tab.reloading) return;
      if (message.type === 'cancelOperation') {
        if (typeof message.id === 'string') cancelConfiguration(tab, message.id);
        return;
      }
      if (message.type === 'selectControl') {
        const action = sessionActions(tab).find(candidate => candidate.id === message.id);
        if (action) void runSessionAction(tab, action.id);
        else if (typeof message.id === 'string') void integration.actions.control(message.id).catch(error => { if (tabs.includes(tab)) notices.report({ id: `${tab.id}:control:${++noticeSequence}`, owner: tab.id, operation: 'Session control', message: String(error) }); });
        return;
      }
      void integration.conversation.handle(message).catch(error => showNotice(tab, String(error)));
    },
  }, root);
  tab.receive?.({ type: 'snapshot', state: { sessionUnavailable: true } });
  presentation.park(tab);
  if (link) extensions.link(tab, link);
  navigation.add(tab); extensions.register(tab); updateTab(tab);
  extensions.opened(tab, link);
  return tab;
}
function revealSelection(tab: Tab): void {
  shell.scrollSidebar(panel => {
    if (presentation.current === tab) revealSidebarRow(panel, tab.rowNode);
  });
}
function activate(tab: Tab, intent: SelectionIntent = 'explicit'): void {
  if (!ready) return;
  const plan = navigation.selection(tab, navigationSnapshot(), intent);
  if (!plan) return;
  extensions.closeItemDetails();
  // Selection policy belongs to the application, not individual harnesses.
  // Only a new selection, not project restoration, releases deletion teardown's guard.
  tab.awaitingSelection = false;
  if (foreground) projectPort?.navigation();
  navigationRevision++;
  const inCollection = extensions.presentInCollection(tab);
  if (extensionSidebar.active && !inCollection) extensionSidebar.leave();
  if (!inCollection && plan.view !== sidebarView) {
    sidebarView = plan.view;
    if (workspace) save(`nimrod.sidebar.view:${workspace}`, sidebarView);
  }
  active = plan.target;
  const target = inCollection ? tab : navigation.presented(navigationSnapshot());
  if (foreground) presentation.show(target, plan.focus); else parked = target;
  if (presentation.current === tab) tab.unread = false;
  // Effects live at this one boundary; the model never touches Pi or drafts.
  publishAllRows();
  persistTabs(); controls(); syncPopouts();
  if (!inCollection && plan.reveal && presentation.current === tab) revealSelection(tab);
  selectedConnection.request();
}
function refreshTime(tab: Tab): void {
  tab.sidebar.time(tab.lastUsed);
}
// A shared transition publishes each affected row, then controls() reconciles
// the list once. Streaming events only invalidate the list on membership changes.
function publishAllRows(): void {
  for (const tab of tabs) updateTab(tab, false);
}
function updateTab(tab: Tab, reconcile = true): void {
  measureWork(settingsSurface.performanceProbe, 'sidebar-row-update', () => {
    const { working } = updateTabPresentation(tab);
    const previous = tab.membership;
    const unread = needsAttention(tab);
    if (previous && previous.unread === unread && previous.working === working && previous.pinned === tab.pinned) return;
    tab.membership = { unread, working, pinned: tab.pinned };
    projectActivity(previous, tab.membership);
    if (reconcile) renderSidebar();
  }, presentation.current === tab);
}
function updateTabPresentation(tab: Tab) {
  const row = rowPresentation(tab);
  const key = tab.lifecycle.key;
  if (row.reportedModel && (row.reportedModel !== tab.lastModel || tab.modelCacheKey !== key)) {
    tab.lastModel = row.reportedModel;
    const reference = tab.lifecycle.identity;
    if (key && reference) {
      bookkeeping.recordModel(key, reference, row.reportedModel);
      tab.modelCacheKey = key;
    }
  }
  const mcp = row.connected ? tab.integration.mcp : undefined;
  const count = mcp?.count, preventMcp = locked(tab);
  const inactive = tab.closing || tab.reloading || tab.deleting;
  const guards = tab.noticeGuards;
  if (!guards || guards.inactive !== inactive || guards.ended !== tab.ended || guards.locked !== preventMcp) {
    tab.noticeGuards = { inactive, ended: tab.ended, locked: preventMcp };
    tab.notices.refreshActionEligibility();
  }
  const preventPin = !canPin(tab, preventMcp);
  tab.sidebar.patch({
    title: tab.title, harnessLabel: row.projection.harnessLabel, model: row.model, modelCached: row.modelCached,
    status: row.status, timestamp: tab.lastUsed || undefined,
    busy: row.projection.busy, disabled: !ready,
    preventPin, preventClose: preventPin || tab.starting, pinned: tab.pinned, preventMcp,
    mcpLabel: count ? `${count} MCP ${count === 1 ? 'server' : 'servers'}` : '',
  });
  if (extensionSidebar.active) extensionSidebar.update(tab.id, openEntry(tab, row));
  // Lifecycle controls, MCP ownership and filter membership are independent
  // of the visible row. A no-op patch cannot suppress their invalidation.
  if (presentation.current === tab && !preventMcp) mcp?.prime();
  presentation.refresh(tab, row.projection);
  return row;
}
function showNotice(tab: Tab, text: string, retry = false, details?: string): void {
  tab.notice.hidden = true; tab.notice.replaceChildren();
  notices.report({ id: `${tab.id}:connection`, owner: tab.id, cause: 'connection', priority: 10, operation: 'Session connection', message: text, ...(details === undefined ? {} : { details }),
    actions: retry && !blocked(tab) ? [{ label: 'Retry connection', enabled: () => tabs.includes(tab) && !tab.closing && !tab.reloading && !tab.deleting && !locked(tab), run: () => tab.lifecycle.connect() }] : undefined,
  });
  updateTab(tab);
}
async function withTabDialog<T>(tab: Tab, action: (title: string) => Promise<T>, title: string): Promise<T> {
  tab.inputCount++; updateTab(tab);
  try { return await action(`${tab.title} — ${title}`); }
  finally { tab.inputCount--; if (tabs.includes(tab)) updateTab(tab); }
}
function loadExtensionContext(project: string): void {
  const request: NonNullable<typeof extensionContext> = { project };
  extensionContext = request;
  void invoke<CustomizationAuthoringContext>('customization_authoring_context').then(context => {
    if (context.projectDirectory !== project) throw new Error('Nimrod extension guidance belongs to a different project.');
    request.value = context;
  }).catch(error => { request.error = `Cannot load Nimrod extension guidance: ${String(error)}. Your draft was kept.`; });
}
function customizationAvailability(tab: Tab): string | undefined {
  if (!ready || unloading || !workspace || presentation.current !== tab || !tabs.includes(tab) || !isConnected(tab) || locked(tab))
    return 'This Composer is not available. Your draft was kept.';
  if (!nimrodExtensionAvailable(tab.integration.commands.catalog()))
    return 'This session already has a harness command named /nimrod-extension.';
}
function requestCustomization(tab: Tab): void {
  const error = customizationAvailability(tab) ?? tab.view.stageSlashCommand(`/${NIMROD_EXTENSION_COMMAND}`);
  if (error && !unloading && tabs.includes(tab) && !tab.closing) notices.report({
    id: `${tab.id}:customize:${++noticeSequence}`, owner: tab.id, operation: 'Customize Nimrod', message: error,
  });
}
async function runProjectAction(id: `harness-${string}`): Promise<void> {
  if (!ready || unloading || !workspace || settings.isOpen) return;
  const action = harnesses.projectActions().find(action => action.id === id);
  if (!action?.available()) throw new Error('This project action is no longer available');
  await action.run();
}
function cycleTab(direction: 1 | -1): void {
  if (!active || !tabs.length || (tabs.length < 2 && presentation.current)) return;
  const next = navigation.adjacent(active, direction);
  if (next) activate(next);
}
const renamingSessions = new WeakSet<Tab>();
async function renameSession(tab: Tab): Promise<void> {
  if (!supportsRename(tab)) return;
  if (!canClose(tab) || blocked(tab) || renamingSessions.has(tab)) return;
  renamingSessions.add(tab);
  const token = tab.token;
  try {
    if (!isConnected(tab)) throw new Error('Resume this session before renaming it.');
    const value = await dialogs.input('Rename session', tab.title, token, 'Rename session', true);
    if (value === undefined) return;
    if (!canClose(tab) || blocked(tab) || settings.isOpen) return;
    if (tab.token !== token || !isConnected(tab)) throw new Error('The session connection changed. Open Rename session again; nothing was retried.');
    const name = sessionName(value);
    await tab.integration.naming.rename(name);
    notices.resolve(`${tab.id}:rename`);
  } catch (error) {
    if (tabs.includes(tab) && !tab.closing) notices.report({ id: `${tab.id}:rename`, owner: tab.id, operation: 'Rename session', message: String(error) });
  } finally { renamingSessions.delete(tab); }
}
async function reloadSession(tab: Tab): Promise<void> {
  if (!ready || tab.deleting || locked(tab) || blocked(tab) || !tabs.includes(tab) || !reloadable(tab) || tab.starting || tab.closing || tab.reloading || settings.isOpen) return;
  const reload = tab.integration.reload;
  const needsConfirmation = reload.needsConfirmation(!!tab.inputCount);
  tab.reloading = true; updateTab(tab);
  let resumed = false;
  try {
    if (needsConfirmation && !await dialogs.confirm(`Reload ${tab.title}?`, reload.confirmation, undefined, 'Reload session')) return;
    if (!ready || !tabs.includes(tab) || !reloadable(tab) || tab.deleting || tab.closing || locked(tab) || blocked(tab)) return;
    resumed = true; await reload.run();
  } catch (error) { showNotice(tab, `Could not reload ${tab.lifecycle.label}: ${error}`); }
  finally {
    tab.reloading = false; if (tabs.includes(tab)) updateTab(tab); controls();
    if (resumed && presentation.current === tab && tab.lifecycle.connection === 'connected' && !document.querySelector('dialog[open]')) tab.root.querySelector<HTMLTextAreaElement>('[data-pi-id="prompt"]')?.focus({ preventScroll: true });
  }
}
function removeDeletedSessions(targets: readonly SessionDeletionTarget[]): void {
  const keys = targets.map(target => target.key);
  references.purgeNotes(keys);
  extensions.removeSessions(keys);
  const deleted = new Set(keys), before = navigationSnapshot(), selected = active;
  bookkeeping.remove(keys);
  const removed = tabs.filter(tab => tab.lifecycle.key !== undefined && deleted.has(tab.lifecycle.key));
  // Dispose the entire subtree before selecting or persisting a replacement.
  for (const tab of removed) { disposeTab(tab); tab.drafts.discard(); }
  for (const target of targets) {
    try { drafts.deleteScope(target.draftScope); } catch (e) { persistenceError(e); }
  }
  void nativeDrafts?.flush().catch(draftPersistenceError);
  if (selected && removed.includes(selected)) selectCleanupReplacement(before);
  controls(); persistTabs(); syncPopouts();
}
/** Forget local membership and extension associations, not any saved content. */
async function detachLocalEntry(target: SessionDeletionTarget): Promise<void> {
  const tab = tabs.find(tab => tab.lifecycle.key === target.key && tab.lifecycle.draftScope === target.draftScope);
  if (!tab?.deletionExecuting) throw new Error('The local session entry is no longer available.');
  await nativeDrafts?.flush();
  if (unloading || !tabs.includes(tab) || !tab.deletionExecuting) return;
  const before = navigationSnapshot(), selected = active === tab;
  extensions.removeSessions([target.key]);
  disposeTab(tab);
  extensionSidebar.linksChanged();
  if (selected) selectCleanupReplacement(before);
  publishAllRows(); controls(); persistTabs(); syncPopouts();
}
function selectCleanupReplacement(before: NavigationSnapshot<Tab>): void {
  const replacement = navigation.replacement(before, navigationSnapshot());
  if (replacement.view !== sidebarView) selectSidebarView(replacement.view);
  if (replacement.target) activate(replacement.target, 'cleanup');
  else presentation.show(undefined);
}
// Deletion removes membership before teardown for the entire batch. Ordinary
// close keeps it through the close hook and remembers the saved association.
function deactivateTab(tab: Tab): void {
  if (parked === tab) parked = undefined;
  projectActivity(tab.membership);
  tab.membership = undefined;
  // Deactivate while its interaction/notices/view ports are still alive.
  presentation.remove(tab);
  tab.integration.interactions.dispose();
  tab.notices.dispose(); notices.store.resolveOwner(tab.id);
  if (tab.token) dialogs.cancel(tab.token);
  tab.cancelPreference?.(); tab.receive?.({ type: 'sessionDisconnected' }); tab.lifecycle.disconnect('Session closed');
  dialogs.cancel(tab.id);
}
function releaseTabView(tab: Tab): void {
  tab.view.dispose();
  try { tab.drafts.discardTemporary(); } catch (e) { persistenceError(e); }
  tab.root.remove(); tab.sidebar.dispose();
}
function disposeTab(tab: Tab): void {
  if (!tabs.includes(tab)) return;
  tab.closing = true;
  extensions.closed(tab, 'deleted');
  navigation.remove(tab);
  if (active === tab) active = undefined;
  deactivateTab(tab);
  releaseTabView(tab);
}
function detachTab(tab: Tab): void {
  if (!tabs.includes(tab)) return;
  tab.closing = true;
  const before = navigationSnapshot();
  deactivateTab(tab);
  extensions.closed(tab, 'detached');
  navigation.remove(tab); extensionSidebar.linksChanged();
  releaseTabView(tab);
  if (active === tab) {
    active = undefined;
    selectCleanupReplacement(before);
  }
  publishAllRows();
  controls(); persistTabs(); syncPopouts();
}
async function closeTab(tab: Tab, deletingUnsaved = false): Promise<void> {
  if (tab.deleting || locked(tab) || tab.closing || tab.starting || tab.reloading || settings.isOpen) return;
  const snapshot = tab.integration.presentation.snapshot(), policy = tab.integration.close;
  const running = !!tab.integration.conversation.state && !tab.ended;
  if ((policy.alwaysConfirm || running && (snapshot.busy || snapshot.pending || tab.inputCount || snapshot.queuePending))
    && !await dialogs.confirm(`Close ${tab.title}?`, policy.message, undefined, policy.label)) return;
  if (tab.closing || !tabs.includes(tab)) return;
  tab.closing = true; updateTab(tab);
  try {
    // A save during confirmation can already require the native review; do not
    // stop that saved conversation outside its deletion transaction.
    if (deletingUnsaved && tab.integration.deletion.current()?.kind === 'saved'
      && await checkSessionRetention(tab.integration.retention) === 'saved') {
      const intent = tab.integration.deletion.current();
      tab.closing = false; updateTab(tab);
      if (intent?.kind === 'saved' && tabs.includes(tab)) return deleteSavedSession(intent.reference, tab.title);
      return;
    }
    await nativeDrafts?.flush();
    await tab.lifecycle.stop();
    tab.receive?.({ type: 'sessionDisconnected' }); tab.lifecycle.disconnect('Disconnected');
    // Only the harness can establish native absence. Errors/connection failures
    // preserve drafts without trapping a disconnected row in the sidebar.
    const retention = await checkSessionRetention(tab.integration.retention);
    if (!tabs.includes(tab)) return;
    // Shutdown can finish a first save. Explicit Delete must not leave it behind.
    if (deletingUnsaved && retention !== 'absent' && tab.integration.deletion.current()?.kind === 'saved') {
      tab.closing = false; updateTab(tab);
      const intent = tab.integration.deletion.current();
      if (intent?.kind === 'saved') return deleteSavedSession(intent.reference, tab.title);
    }
    await nativeDrafts?.flush();
    if (tab.token) dialogs.cancel(tab.token);
    if (retention === 'absent') {
      const { key, draftScope } = tab.lifecycle;
      if (key !== undefined && draftScope !== undefined) removeDeletedSessions([{ key, draftScope }]);
      else { detachTab(tab); tab.drafts.discard(); }
      try { tab.integration.retention.forget(); } catch (error) { persistenceError(error); }
      await nativeDrafts?.flush();
    } else {
      tab.drafts.setRecoveryAfterClose(retention === 'unknown');
      await nativeDrafts?.flush();
      detachTab(tab);
    }
  } catch (e) { tab.closing = false; showNotice(tab, `Could not stop ${tab.lifecycle.label}: ${e}`); updateTab(tab); }
}
async function resumeLast(): Promise<void> {
  const last = lastSession();
  if (!last || workspace !== last.project && !await openWorkspace(last.project)) return;
  await openSavedReference(last.reference);
}
async function recoverDraft(): Promise<void> {
  if (!canRecoverDraft()) return;
  const options = recoverableDrafts();
  await dialogs.choose('Recover draft into a new session (never sent automatically)', options.map((o, i) => `${i + 1}. ${o.label}`)).then(choice => {
    const index = choice ? Number.parseInt(choice, 10) - 1 : -1; if (options[index] && recoverableDrafts().some(entry => entry.key === options[index].key)) return newSession('saved', options[index].key);
  });
}
projectActions.reload.addEventListener('click', () => { if (presentation.current) void reloadSession(presentation.current); });
projectActions.delete.addEventListener('click', () => { if (presentation.current) void runSessionRowAction(presentation.current, 'delete'); });
projectActions.sidebar.addEventListener('click', () => { sidebarVisible = !sidebarVisible; save('nimrod.sidebar.visible', sidebarVisible); controls(); });
required('sidebar-views').addEventListener('keydown', event => {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.isComposing || event.repeat) return;
  const controls = [...required('sidebar-views').querySelectorAll<HTMLButtonElement>('[role=tab]')];
  const index = controls.findIndex(tab => tab.getAttribute('aria-selected') === 'true');
  const next = event.key === 'Home' ? controls[0] : event.key === 'End' ? controls.at(-1) :
    event.key === 'ArrowLeft' ? controls[(index + controls.length - 1) % controls.length] :
    event.key === 'ArrowRight' ? controls[(index + 1) % controls.length] : undefined;
  if (!next) return;
  event.preventDefault(); next.click(); next.focus({ preventScroll: true });
});
required('open-sessions').addEventListener('keydown', event => {
  const visible = sidebarTabs();
  const index = visible.findIndex(t => t.row === event.target);
  if (index < 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.isComposing) return;
  const next = event.key === 'Home' ? visible[0] : event.key === 'End' ? visible[visible.length - 1] : event.key === 'ArrowDown' ? navigation.adjacent(visible[index], 1, visible) : event.key === 'ArrowUp' ? navigation.adjacent(visible[index], -1, visible) : undefined;
  if (next) { event.preventDefault(); next.row.focus(); }
});
function shortcutHint(id: ActionId): string {
  return bindingsFor(id, preferences.keybindings()).map(binding => shortcutLabel(binding, isMac(window))).join(' / ');
}
function refreshShortcutHints(): void {
  const settingsButton = projectActions.settings;
  if (!settingsButton.classList.contains('error')) {
    const label = preferences.projectPath ? 'Project settings' : 'Global Settings';
    settingsButton.title = [label, shortcutHint(preferences.projectPath ? 'project-settings' : 'settings')].filter(Boolean).join(' · ');
    settingsButton.setAttribute('aria-label', label);
  }
  settingsButton.setAttribute('aria-haspopup', preferences.projectPath ? 'dialog' : 'false');
  if (preferences.projectPath) settingsButton.setAttribute('aria-controls', 'settings-page');
  else settingsButton.removeAttribute('aria-controls');
  projectActions.sidebar.title = ['Toggle sidebar', shortcutHint('sidebar')].filter(Boolean).join(' · ');
  required('zoom-level').title = ['App zoom', shortcutHint('zoom-in'), shortcutHint('zoom-out'), shortcutHint('zoom-reset')].filter(Boolean).join(' · ');
  const zoomHint = required('zoom-shortcut-hint');
  if (zoomHint) zoomHint.textContent = `Zoom in: ${shortcutHint('zoom-in') || 'unbound'} · Zoom out: ${shortcutHint('zoom-out') || 'unbound'} · Reset to 100%: ${shortcutHint('zoom-reset') || 'unbound'}. Shortcuts pause in other dialogs.`;
}
function openKeybindings(): Promise<void> { return invoke('open_global_settings', { category: 'keybindings' }); }
async function runApplication(id: ApplicationActionId): Promise<void> {
  const cause = 'application-action:' + id;
  try { await runApplicationAction(id); notices.resolve(cause); }
  catch (error) { notices.report({ id: cause, operation: actionDefinition(id).label, message: String(error) }); }
}
async function takeProjectSettingsRequest() {
  const requested = await invoke<boolean>('take_project_settings_request');
  if (requested && workspace) settings.open();
}
const unlistenCliAction = await listen<CliCustomizationRequest>('nimrod-cli-action', event => {
  void reloadCustomizations().then(result => invoke('complete_cli_action', { requestId: event.payload.requestId, result }))
    .catch(error => console.error('CLI customization result could not be delivered:', error));
}, { target: { kind: 'WebviewWindow', label: getCurrentWindow().label } });
const unlistenImageDrop = await listen<{
  position?: { x: number; y: number };
  batch?: { token: string; names: string[]; truncated: boolean };
}>('nimrod-image-drop', ({ payload: { position, batch } }) => {
  const tab = presentation.current;
  if (!tab) return;
  const available = ready && !unloading && !settings.isOpen && !tab.closing && !tab.deleting && !tab.reloading;
  const target = available && position ? document.elementFromPoint(position.x / zoom.scale, position.y / zoom.scale) : null;
  tab.view.receiveImageDrop(target, batch && {
    truncated: batch.truncated,
    files: batch.names.map((name, index) => ({
      name, blob: async () => imageBlob(await invoke<ArrayBuffer>('read_dropped_image', { token: batch.token, index })),
    })),
  });
}, { target: { kind: 'WebviewWindow', label: getCurrentWindow().label } });
const unlistenProjectSettings = await listen('nimrod-project-settings', () => { if (ready) void takeProjectSettingsRequest().catch(persistenceError); }, { target: { kind: 'WebviewWindow', label: getCurrentWindow().label } });
const keybindingDispatch = installKeybindingDispatch(window, {
  read: () => preferences.keybindings(),
  enabled: id => {
    if (unloading || !foreground) return false;
    if (isProjectAction(id)) return ready && !!projectPort?.enabled(id);
    const contributed = new Set<string>(projectExtensions.actions(presentation.current?.id).filter(action => action.enabled).map(action => action.id));
    if (presentation.current) {
      for (const action of sessionActions(presentation.current)) contributed.add(action.id);
      contributed.add('close');
      if (canPin(presentation.current)) contributed.add('pin');
      if (canBrowseNotes(presentation.current)) contributed.add('session-notes');
      if (!customizationAvailability(presentation.current)) contributed.add('customize-nimrod');
      if (supportsRename(presentation.current) && canClose(presentation.current) && !blocked(presentation.current)) contributed.add('rename');
      if (reloadable(presentation.current)) contributed.add('reload');
      if (tabDeletion(presentation.current)?.available()) contributed.add('delete');
    }
    if (!actionContextAvailable(id, { project: !!workspace, sessionActions: contributed })) return false;
    if (id === 'customize-nimrod') return !!presentation.current && !customizationAvailability(presentation.current);
    if (id.startsWith('extension-')) return contributed.has(id);
    if (id === 'enable-project-extension') return !!projectExtensions.available(true).length;
    if (id === 'disable-project-extension') return !!projectExtensions.available(false).length;
    if (id === 'project-extension-keybindings') return projectExtensions.active;
    if (id === 'reload-customizations') return ready;
    if (actionDefinition(id).context === 'application') return true;
    if (!ready) return false;
    const creation = creationActions.find(action => action.id === id);
    if (creation) return !!creationChoices(harnesses.projects, creation.kind).length;
    const projectAction = harnesses.projectActions().find(action => action.id === id);
    if (projectAction) return projectAction.available();
    // Static integration metadata is bindable before capabilities are ready,
    // but an absent live contribution is unavailable, not an enabled no-op.
    if (id.startsWith('harness-') && actionDefinition(id).context === 'project') return false;
    if (id === 'recover-draft') return canRecoverDraft();
    if (id === 'capture-performance') return preferences.performanceEnabled() && !settingsSurface.capturingPerformance;
    if (actionDefinition(id).context === 'session' && !['pin', 'close', 'delete', 'reload', 'rename', 'session-notes'].includes(id)) return !!presentation.current && sessionActions(presentation.current).some(action => action.id === id);
    return true;
  },
  run: (id: ActionId) => {
    if (isProjectAction(id)) return projectPort?.run(id);
    if (isApplicationAction(window, id)) return runApplication(id);
    const creation = creationActions.find(action => action.id === id);
    if (creation) return requestCreation(creation.kind, creation.picker);
    const projectAction = harnesses.projectActions().find(action => action.id === id);
    if (projectAction) return runProjectAction(projectAction.id);
    if (presentation.current && sessionActions(presentation.current).some(action => action.id === id)) return runSessionAction(presentation.current, id);
    if (id.startsWith('extension-')) return projectExtensions.actions(presentation.current?.id).find(action => action.id === id)?.run();
    switch (id) {
      case 'enable-project-extension': return manageExtension(true);
      case 'disable-project-extension': return manageExtension(false);
      case 'project-extension-keybindings': return settingsSurface.openKeybindings();
      case 'open-recent-project': return palette.projects();
      case 'new': return newSession();
      case 'recover-draft': return recoverDraft();
      case 'temporary': return newSession('temporary');
      case 'delete': return presentation.current ? runSessionRowAction(presentation.current, 'delete') : undefined;
      case 'rename': return presentation.current ? runSessionRowAction(presentation.current, 'rename') : undefined;
      case 'session-notes': return presentation.current ? showSessionNotes(presentation.current) : undefined;
      case 'pin': return presentation.current ? runSessionRowAction(presentation.current, 'pin') : undefined;
      case 'delete-sessions': return palette.deleteSessions();
      case 'capture-performance': return capturePerformance(true);
      case 'customize-nimrod': if (presentation.current) requestCustomization(presentation.current); return;
      case 'reload-customizations': return reloadCustomizations().then(() => {});
      case 'select-theme': return pickTheme();
      case 'palette': palette.open(); return;
      case 'close': return presentation.current ? runSessionRowAction(presentation.current, 'close') : undefined;
      case 'sidebar': projectActions.sidebar.click(); return;
      case 'previous': cycleTab(-1); return;
      case 'next': cycleTab(1); return;
      case 'settings': return invoke('open_global_settings');
      case 'project-settings': settings.open(); return;
      case 'keybindings': return openKeybindings();
      case 'zoom-in': zoom.run('in'); return;
      case 'zoom-out': zoom.run('out'); return;
      case 'zoom-reset': zoom.run('reset'); return;
      case 'resume': return palette.sessions();
      case 'switch-session': return palette.openSessions();
      case 'reload': return presentation.current ? reloadSession(presentation.current) : undefined;
    }
  },
  error: message => { error.textContent = String(message); },
});
refreshShortcutHints();
async function boot(): Promise<void> {
  controls(); projects.renderRecents();
  try {
    await zoom.ready;
    const defaults = await invoke<{ pi: string; node: string; cwd: string; home?: string }>('runtime_defaults');
    homeDirectory = defaults.home;
    const saved = stored(settingsKey) as Partial<typeof defaults> | null;
    cwd.value = typeof saved?.cwd === 'string' ? saved.cwd : defaults.cwd;
    settingsSurface.initializeRuntime(defaults);
    await harnesses.initialize();
    const path = await invoke<string | null>('window_workspace');
    ready = true;
    if (path) { await enterWorkspace(path); syncPopouts(); }
    controls();
    await takeProjectSettingsRequest();
    await projects.takeProjectPickerRequest();
  } catch (e) {
    if (projectPort) throw e;
    error.textContent = `Could not initialize the native host: ${e}`;
  }
}
// Register close/drain before boot enables any editing, including while
// cli_action_window_ready is still in flight.
let returnFocus: HTMLElement | undefined;
projectPort?.attach({
  settings: () => settings.open(),
  dispose: disposeProject,
  shortcut: event => {
    const key = new KeyboardEvent('keydown', { key: event.key, code: event.code, altKey: event.altKey,
      ctrlKey: event.ctrlKey, shiftKey: event.shiftKey, metaKey: event.metaKey, cancelable: true });
    if (!window.dispatchEvent(key)) event.preventDefault();
  },
  risks() {
    return tabs.flatMap(tab => {
      const state = tab.integration.presentation.snapshot();
      const running = !!tab.integration.conversation.state && !tab.ended;
      return tab.integration.close.alwaysConfirm || tab.starting || tab.reloading || tab.inputCount ||
        (running && (state.busy || state.pending || state.working || state.queuePending))
        ? [JSON.stringify([tab.id,tab.token,tab.inputCount,tab.starting,tab.reloading,state.pending,state.queuePending])] : [];
    });
  },
  closeBarrier: () => deletions.pending ? 'Finish the pending session deletion before closing.'
    : tabs.some(tab => tab.view.preparingImages()) ? 'An image is still being prepared. Try closing after it finishes.' : undefined,
  flush: async () => {
    await Promise.all([nativeDrafts?.flush(), preferences.flush()]);
  },
  freezePresentation() { presentation.current?.view.setActive(false); },
  present(visible, targeted) {
    if (foreground === visible) return;
    foreground = visible;
    ++navigationRevision;
    if (!visible) {
      parked = presentation.current;
      const focus = document.activeElement;
      returnFocus = focus instanceof HTMLElement && focus !== document.body && !parked?.root.contains(focus) ? focus : undefined;
      presentation.show(undefined);
      selectedConnection.request();
    } else {
      restoreAppearance?.();
      sidebarResize.refresh();
      const target = parked && tabs.includes(parked) ? parked : undefined;
      parked = undefined;
      if (targeted) return; // The validated notification target is activated next.
      const focus = returnFocus?.isConnected && !returnFocus.closest('[hidden],[inert],:disabled') ? returnFocus : undefined;
      presentation.show(target, !focus);
      if (!settings.isOpen && !document.querySelector('dialog[open]')) {
        focus?.focus({ preventScroll: true });
        if (target) { target.unread = false; updateTab(target); }
      }
      controls();
      void takeProjectSettingsRequest().catch(persistenceError);
      void projects.takeProjectPickerRequest().catch(persistenceError);
    }
  },
});
void boot().then(() => projectPort?.ready(), failure => projectPort?.fail(failure));
}
if (new URLSearchParams(location.search).has('popout')) {
  document.body.replaceChildren();
  void import('./popout').then(module => module.mountPopout());
} else if (new URLSearchParams(location.search).has('settings')) {
  void import('./global-settings').then(module => module.mountGlobalSettings());
} else {
  void main().catch(e => {
    projectPort?.fail(e);
    applicationNotices?.report({ id: 'startup', operation: 'Start Nimrod', message: `Could not initialize preferences: ${e}` });
    required('welcome').hidden = false;
  });
}
