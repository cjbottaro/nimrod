import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { open } from '@tauri-apps/plugin-dialog';
import { installNativePreferences } from './native-preferences';
import { installProjectSidebar, isProjectAction } from './project-sidebar';
import { installCommandPalette } from './command-palette';
import { installKeybindingDispatch } from './keybindings';
import { isApplicationAction, runApplicationAction } from './application-actions';
import { Dialogs } from './dialogs';
import { installModalMotion } from './modal-motion';
import { savedZoom } from './zoom';
import type { PreferencesSnapshot } from './preferences';
import type { Activity, ProjectFrame, ProjectView, Runtime, SidebarState, WorkingSet } from './project-frame';
import './pi/transcript.css';
import './theme.css';
import './workspace.css';
import './utility-button.css';
import './modal.css';
import './project-sidebar.css';
import './window-appearance.css';

const sidebarKey = 'nimrod.project-sidebar.v1';
const loadingDelayMs = 120;
export function sidebarState(value: unknown): SidebarState {
  const saved = value as Partial<SidebarState> | null;
  return { filter: saved?.filter === 'working' || saved?.filter === 'unread' ? saved.filter : 'all',
    width: typeof saved?.width === 'number' && Number.isFinite(saved.width) ? Math.max(160, Math.min(600, saved.width)) : 220,
    collapsed: saved?.collapsed === true };
}
async function bounded(work: Promise<unknown>) {
  let timer: number | undefined;
  try {
    await Promise.race([work, new Promise<never>((_, reject) => {
      timer = window.setTimeout(() => reject(new Error('Timed out waiting for project writes. Retry close.')), 15000);
    })]);
  } finally { clearTimeout(timer); }
}
interface Intent { id: string; quit: boolean }
interface Guest {
  frame: ProjectFrame;
  runtime?: Runtime;
  ready: boolean;
  failure?: string;
  timer?: number;
  activity?: Activity;
  preferences?: (snapshot?: PreferencesSnapshot) => void;
}

/** One window-level navigation, preference, and close coordinator. Only the
 * selected document contributes geometry, theme, and contextual shortcuts. */
export async function mountProjectShell() {
  const root = document.documentElement;
  root.classList.add('project-host');
  const feedback = document.createElement('section'); feedback.id = 'project-feedback'; feedback.setAttribute('role', 'status');
  const spinner = document.createElement('span');
  spinner.className = 'session-indicator'; spinner.dataset.state = 'working'; spinner.setAttribute('aria-hidden', 'true');
  const problem = document.createElement('button'); problem.id = 'project-problem'; problem.hidden = true;
  problem.onclick = () => { problem.hidden = true; };
  const dialog = document.querySelector<HTMLDialogElement>('#host-dialog')!;
  const picker = document.querySelector<HTMLDialogElement>('#command-palette')!;
  document.body.replaceChildren(feedback, problem, dialog, picker);
  installModalMotion(document);
  const dialogs = new Dialogs();
  const [epoch, home] = await Promise.all([
    invoke<string>('project_document'),
    invoke<{ home?: string }>('runtime_defaults').then(defaults => defaults.home, () => undefined),
  ]);
  const request = (kind: string, args = {}) => invoke<WorkingSet>('working_set', { epoch, change: { kind, ...args } });
  function report(error: unknown) { problem.textContent = String(error) + ' · Dismiss'; problem.hidden = false; }
  const guests = new Map<string, Guest>();
  const activity = new Map<string, Activity>();
  let state: WorkingSet = { entries: [], selected: null, revision: -1 };
  let selected = '', navigation = 0, closing = false, pendingSettings: string | undefined;
  let pendingSelection: { id: string } | undefined, mutations = Promise.resolve(), mru: string[] = [];
  const preferences = await installNativePreferences(error => { if (error) report(error); }, snapshot => {
    for (const guest of guests.values()) guest.preferences?.(snapshot);
  });
  let zoom = 0, applyingZoom = Promise.resolve();
  function scale() {
    const value = savedZoom(preferences.zoom());
    if (value === zoom) return;
    zoom = value;
    applyingZoom = applyingZoom.then(() => getCurrentWebview().setZoom(value / 100)).catch(report);
  }
  preferences.subscribe(scale); scale();
  let revisions = new Map<string, number>();
  await listen<string>('nimrod-project-revisions', event => {
    const next = new Map<string, number>(JSON.parse(event.payload));
    for (const entry of state.entries) if (next.get(entry.cwd) !== revisions.get(entry.cwd)) guests.get(entry.id)?.preferences?.();
    revisions = next;
  });
  let sidebar = sidebarState(preferences.readState(sidebarKey));
  const view = (): ProjectView => ({ ...state, selected: selected || null, activity, mru, sidebar });
  const palette = installCommandPalette(window, picker, {
    commands: () => [], sessions: async () => ({ items: [] }), openSessions: () => ({ items: [] }),
    canOpen: () => !closing, shortcuts: false, error: report,
  });
  const projects = installProjectSidebar({ select, move, close: ids => { void close(ids); }, view,
    sidebar(value) {
      sidebar = sidebarState(value); render();
      void preferences.saveStateIfChanged(sidebarKey, sidebar)?.catch(report);
    },
  }, palette, async () => {
    try {
      const cwd = await open({ directory: true, multiple: false, title: 'Open project directory' });
      if (typeof cwd === 'string') await invoke('open_project_directory', { cwd });
    } catch (error) { report(error); }
  }, home);
  installKeybindingDispatch(window, {
    read: () => preferences.keybindings(),
    actions: ['switch-project','previous-project','next-project','project-sidebar','close-project','close-other-projects','close-projects-below','open-project','quit','settings'],
    enabled: id => !closing && (!isProjectAction(id) || projects.enabled(id)),
    run: id => isProjectAction(id) ? projects.run(id) : isApplicationAction(window, id) ? runApplicationAction(id) : invoke('open_global_settings'),
    error: report,
  });
  window.addEventListener('keydown', event => {
    const guest = guests.get(selected);
    if (guest?.ready && !closing && !event.defaultPrevented && !picker.open && !dialog.open && (event.metaKey || event.ctrlKey)) guest.runtime?.shortcut(event);
  });

  // The sidebar stays in this document across every switch. The guest only
  // reserves its width, below its own (possibly customized) Project bar.
  const resize = new ResizeObserver(geometry), attributes = new MutationObserver(records => {
    if (records.some(record => (record.target as Element).localName === 'dialog')) geometry();
  });
  const style = new MutationObserver(syncAppearance);
  function syncAppearance() {
    const doc = guests.get(selected)?.frame.contentDocument;
    if (!doc) return;
    root.style.cssText = doc.documentElement.style.cssText;
    for (const key of ['theme','themeMode','translucency']) {
      const value = doc.documentElement.dataset[key];
      if (value) root.dataset[key] = value; else delete root.dataset[key];
    }
  }
  // Never measure about:blank or the provisional Welcome layout. Keep the
  // last Project bar inset while the new document is preparing its own UI.
  let sidebarTop = 48, sidebarBottom = 0;
  function reserveSidebar(doc: Document) {
    const width = document.body.style.getPropertyValue('--project-width');
    if (doc.body.style.getPropertyValue('--project-width') !== width) doc.body.style.setProperty('--project-width', width);
    doc.body.classList.toggle('with-projects', document.body.classList.contains('with-projects'));
  }
  function geometry() {
    const guest = guests.get(selected);
    const doc = guest?.frame.contentDocument;
    if (doc?.body) reserveSidebar(doc);
    const bounds = guest?.ready && doc?.getElementById('workspace-layout')?.getBoundingClientRect();
    if (bounds && bounds.height > 0) {
      sidebarTop = bounds.top;
      sidebarBottom = innerHeight - bounds.bottom;
    }
    const layer = !guest?.ready ? 'workspace' : doc?.querySelector('#settings-page[open]') ? 'settings'
      : doc?.querySelector('dialog[open], #dialog.open') ? 'modal' : 'workspace';
    projects.geometry(sidebarTop, Math.max(0, innerHeight - sidebarTop - sidebarBottom), layer);
  }
  new MutationObserver(geometry).observe(document.body,{attributes:true,attributeFilter:['style','class']});
  function observe() {
    resize.disconnect(); attributes.disconnect(); style.disconnect();
    const guest = guests.get(selected);
    const doc = guest?.ready ? guest.frame.contentDocument : undefined;
    const group = doc?.getElementById('workspace-layout');
    if (doc && group) {
      resize.observe(group);
      attributes.observe(doc.body, { subtree: true, attributes: true, attributeFilter: ['open'] });
      style.observe(doc.documentElement, { attributes:true, attributeFilter:['style','data-theme','data-theme-mode','data-translucency'] });
      syncAppearance();
    }
    geometry();
  }
  function render() { projects.render(view()); }
  function feedbackButton(label:string, run:()=>void) {
    const button = document.createElement('button'); button.textContent=label; button.onclick=run; feedback.append(button);
  }
  // Selection changes immediately. Keep the previous, inert workspace only
  // for the grace period, never the splash or an outgoing modal.
  let outgoing: Guest | undefined;
  let loadingTimer: number | undefined;
  function park(guest: Guest) {
    guest.runtime?.present(false);
    guest.frame.inert = true;
    guest.frame.hidden = true;
  }
  function releaseOutgoing() {
    if (outgoing) park(outgoing);
    outgoing = undefined;
  }
  function endLoading() {
    clearTimeout(loadingTimer); loadingTimer = undefined;
    releaseOutgoing();
    delete feedback.dataset.loading;
    feedback.removeAttribute('aria-label');
  }
  function status() {
    const entry = state.entries.find(e => e.id === selected), guest = guests.get(selected);
    const message = entry?.failed ? 'This project could not finish closing.' : guest?.failure;
    if (!closing && !message && !guest?.ready) {
      feedback.hidden = false;
      feedback.setAttribute('aria-label', `Opening ${entry?.cwd ?? 'Nimrod'}`);
      // Reconciliations and rapid switches share one bounded wait.
      if (!feedback.dataset.loading) {
        feedback.replaceChildren(spinner);
        feedback.dataset.loading = 'pending';
        loadingTimer = window.setTimeout(() => {
          releaseOutgoing();
          feedback.dataset.loading = 'visible';
        }, loadingDelayMs);
      }
      return;
    }
    endLoading();
    feedback.hidden = !!guest?.ready && !message && !closing;
    feedback.textContent = closing ? 'Closing…' : message ?? '';
    if (closing || feedback.hidden) return;
    if (message && !entry?.failed) feedbackButton('Retry', () => retry(selected));
    if (entry) feedbackButton(entry.failed ? 'Retry close' : 'Close project', () => { void close([entry.id]); });
    const previous = mru.find(id => id !== selected && guests.get(id)?.ready);
    if (previous) feedbackButton('Back', () => select(previous));
  }
  function remove(id: string) {
    const guest = guests.get(id);
    if (!guest) return;
    if (outgoing === guest) outgoing = undefined;
    guests.delete(id); activity.delete(id); clearTimeout(guest.timer);
    if (selected === id) { resize.disconnect(); attributes.disconnect(); style.disconnect(); }
    try { guest.runtime?.dispose(); } catch (error) { report(error); }
    guest.frame.projectPort?.dispose?.(); guest.frame.remove();
  }
  async function mount(id: string) {
    const frame: ProjectFrame = document.createElement('iframe');
    const guest: Guest = { frame, ready: false };
    frame.className = 'project-frame'; frame.title = state.entries.find(e => e.id === id)?.cwd ?? 'Open project';
    frame.hidden = true; frame.inert = true;
    guests.set(id, guest);
    const active = () => selected === id && guests.get(id) === guest;
    function fail(error: unknown) {
      if (guests.get(id) !== guest) return;
      clearTimeout(guest.timer); guest.failure = String(error);
      if (active()) status();
    }
    frame.projectPort = {
      id, active, enabled: projects.enabled, run: projects.run,
      navigation() { const revision = ++navigation; return () => navigation === revision && !closing; },
      revealNotification() {
        if (closing) return false;
        palette.close();
        return select(id, false, true);
      },
      preferences(receive) { guest.preferences = receive; return () => { guest.preferences = undefined; }; },
      attach(runtime) {
        if (guests.get(id) !== guest) { runtime.dispose(); return; }
        guest.runtime = runtime;
        if (frame.contentDocument?.body) reserveSidebar(frame.contentDocument);
      },
      ready() {
        if (guests.get(id) !== guest) return;
        clearTimeout(guest.timer); guest.ready = true; guest.failure = undefined;
        if (active()) reveal(guest);
        else guest.runtime?.present(false);
      },
      fail,
      activity(value) {
        if (guests.get(id) !== guest) return;
        const old = activity.get(id); activity.set(id, value);
        if (!!old?.working !== !!value.working || !!old?.unread !== !!value.unread) render();
      },
    };
    guest.timer = window.setTimeout(() => fail('Project startup is taking longer than expected.'), 15000);
    try {
      await request('mount', { id });
      if (guests.get(id) !== guest) return;
      frame.onerror = () => fail('Could not load the project interface.');
      frame.src = new URL('index.html?project-frame', location.href).href;
      document.body.append(frame);
    } catch (error) { fail(error); }
  }
  function reveal(guest: Guest, targeted = false) {
    if (!guest.ready) { observe(); return; }
    endLoading();
    observe();
    guest.frame.hidden = false; guest.frame.inert = closing;
    if (!closing) {
      guest.frame.contentWindow?.focus();
      guest.runtime?.present(true, targeted);
      if (pendingSettings === selected) { pendingSettings = undefined; guest.runtime?.settings(); }
    }
    status();
  }
  function present(id: string, targeted = false) {
    if (closing) return;
    if (id !== selected) {
      navigation++;
      const old = guests.get(selected);
      if (old?.ready && !guests.get(id)?.ready && selected !== state.welcome &&
          !old.frame.contentDocument?.querySelector('dialog[open], .modal-overlay.open')) {
        old.runtime?.freezePresentation();
        old.frame.inert = true;
        outgoing = old;
      } else if (old) park(old);
      selected = id;
      if (id && id !== state.welcome) mru = [id, ...mru.filter(other => other !== id)];
      const entry = state.entries.find(e => e.id === id);
      if (entry?.failed) remove(id);
      else if (!guests.has(id) && id) void mount(id);
      const guest = guests.get(id);
      if (guest) reveal(guest, targeted); else observe();
    }
    render(); status();
  }
  function reconcile() {
    const valid = (id:string) => id === state.welcome || state.entries.some(e => e.id === id && !e.failed);
    for (const id of guests.keys()) if (!valid(id)) remove(id);
    mru = mru.filter(id => state.entries.some(e => e.id === id));
    if (pendingSettings && !valid(pendingSettings)) pendingSettings = undefined;
    const target = pendingSelection && valid(pendingSelection.id) ? pendingSelection.id : state.selected ?? state.welcome ?? '';
    if (target === selected && state.selected && !mru.includes(target)) mru.unshift(target);
    present(target);
  }
  function accept(next: WorkingSet) {
    if (next.revision <= state.revision) return;
    if (state.launch !== next.launch) { pendingSelection = undefined; pendingSettings = undefined; navigation++; }
    if (state.entries.length < 2 && next.entries.length >= 2 && selected) sidebar = { ...sidebar, collapsed: false };
    state = next;
    if (next.error) report(next.error);
    if (!closing) reconcile();
  }
  function select(id: string, settings = false, targeted = false) {
    const entry = state.entries.find(e => e.id === id);
    if (closing || !entry || entry.closing) return false;
    if (entry.failed) { void close([id]); return false; }
    if (entry.unavailable || guests.get(id)?.failure) { retry(id); return false; }
    pendingSettings = settings && !guests.get(id)?.ready ? id : undefined;
    if (id !== selected) {
      const launch = state.launch ?? 0;
      const intent = { id };
      pendingSelection = intent;
      present(id, targeted);
      mutations = mutations.then(async () => {
        if (pendingSelection !== intent || (state.launch ?? 0) !== launch) return;
        try { accept(await request('select', { id, launch })); }
        catch (error) { report(error); }
        finally { if (pendingSelection === intent) { pendingSelection = undefined; reconcile(); } }
      });
    }
    if (settings && !pendingSettings) guests.get(id)?.runtime?.settings();
    return true;
  }
  function retry(id: string) {
    const guest = guests.get(id);
    if (guest) guest.failure = undefined;
    status();
    if (id === state.welcome) { location.reload(); return; }
    void request('retry', { id }).then(accept, report);
  }
  function move(from: string, before: string | null) {
    if (closing || from === before) return;
    const entries = state.entries.filter(e => e.id !== from), item = state.entries.find(e => e.id === from);
    if (!item) return;
    entries.splice(before ? entries.findIndex(e => e.id === before) : entries.length, 0, item);
    state = { ...state, entries }; render();
    mutations = mutations.then(async () => {
      try { accept(await request('move', { id: from, before })); }
      catch (error) {
        report(error);
        const actual = await request('snapshot');
        if (actual.revision === state.revision && state.entries === entries) { state = actual; render(); }
        else accept(actual);
      }
    }).catch(report);
  }

  function risks(ids: string[]) {
    return ids.flatMap(id => guests.get(id)?.runtime?.risks().map(key => JSON.stringify([id,key])) ?? []);
  }
  async function close(ids: string[], intent?: Intent) {
    if (closing) return;
    closing = true; navigation++;
    let committed = false;
    const windowClose = !!intent;
    const requestedLaunch = state.launch;
    const original = guests.get(selected);
    const focus = original?.frame.contentDocument?.activeElement as HTMLElement | null;
    const affected = ids.map(id => guests.get(id)).filter((g): g is Guest => !!g);
    for (const guest of guests.values()) guest.frame.inert = true;
    try {
      await bounded(mutations);
      if (requestedLaunch !== state.launch || (windowClose && (ids.length !== state.entries.length || state.entries.some(entry => !ids.includes(entry.id))))) {
        throw new Error('Projects changed. Please review again.');
      }
      const revision = state.revision;
      guardClose();
      const initial = new Set(risks(ids));
      const busy = affected.filter(g => g.runtime?.risks().length).length;
      const title = intent?.quit ? 'Quit Nimrod?' : windowClose ? 'Close window?' : `Close ${ids.length === 1 ? 'project' : `${ids.length} projects`}?`;
      const failed = ids.some(id => state.entries.some(e => e.id === id && e.failed));
      if (initial.size || ids.length > 1 && !windowClose || failed) {
        const message = initial.size ? `${initial.size} session${initial.size === 1 ? '' : 's'} across ${busy} project${busy === 1 ? '' : 's'} may have running or pending work. Closing disconnects them.` : failed ? 'Retry shutdown of the remaining project resources.' : 'Saved history and drafts will be kept.';
        if (!await dialogs.confirm(title, message, undefined, intent?.quit ? 'Quit' : 'Close')) return;
      }
      status();
      let discard = false;
      function guardClose() {
        for (const guest of affected) {
          const reason = guest.runtime?.closeBarrier();
          if (reason) throw new Error(guest.frame.title + ': ' + reason);
        }
      }
      guardClose();
      try {
        const saves = [preferences.flush(), ...affected.map(g => g.runtime?.flush())];
        const settled = await Promise.allSettled(saves.map(save => bounded(Promise.resolve(save))));
        const failures = settled.flatMap((result, i) => result.status === 'rejected'
          ? [(i ? affected[i-1].frame.title : 'Settings') + ': ' + String(result.reason)] : []);
        if (failures.length) throw new Error(failures.join('\n'));
      }
      catch (error) {
        if (!intent?.quit) throw error;
        if (!await dialogs.confirm('Quit without saving?', `${error}. Unsaved edits may be lost.`, undefined, 'Quit anyway')) return;
        discard = true;
      }
      function validate() {
        guardClose();
        if (revision !== state.revision || risks(ids).some(key => !initial.has(key))) throw new Error('Projects or work changed. Please review again.');
      }
      validate();
      if (!windowClose) {
        accept(await request('close', { ids, revision }));
        if (state.entries.length) return;
      }
      const finish = () => request('finish', { revision: state.revision, quit: intent?.quit ?? false, intent: intent?.id, discard });
      try { await finish(); }
      catch (error) {
        if (!String(error).includes('Working set was not saved:')) throw error;
        const reviewed = state.revision;
        if (!await dialogs.confirm('Close without saving the project list?', `${error}. The previous list may be restored next time. Cancel to retry later.`, undefined, 'Discard changes')) return;
        if (state.revision !== reviewed || risks(ids).some(key => !initial.has(key))) throw new Error('Projects changed. Please review again.');
        guardClose();
        discard = true; await finish();
      }
      committed = true;
    } catch (error) { report(error); }
    finally {
      if (!committed) {
        closing = false; reconcile();
        const current = guests.get(selected);
        if (current?.ready) {
          current.frame.inert = false;
          // A cold guest may have finished booting under the close review.
          current.runtime?.present(true);
          if (current === original && focus?.isConnected && !focus.closest('[hidden],[inert],:disabled')) focus.focus({ preventScroll: true });
        }
      }
    }
  }
  let responding = false;
  async function review(intent: Intent) {
    if (responding) return;
    responding = true;
    const ack = (done: boolean) => request('ack', { id: intent.id, done });
    const heartbeat = window.setInterval(() => { void ack(false).catch(() => {}); }, 2000);
    try {
      accept(await ack(false));
      if (closing) { report('A close request is already in progress.'); return; }
      await close(state.entries.map(e => e.id), intent);
    } catch (error) { report(error); }
    finally { clearInterval(heartbeat); await ack(true).catch(() => {}); responding = false; }
  }
  // Forwarded opens may arrive while the native Attach command is draining
  // the previous document. Do not request Mount against an unaccepted epoch.
  let attached = false, pendingClose: Intent | undefined, queued: WorkingSet | undefined;
  await listen<WorkingSet>('nimrod-working-set', event => {
    if (attached) accept(event.payload);
    else if (!queued || queued.revision < event.payload.revision) queued = event.payload;
  });
  await listen<Intent>('nimrod-close-projects', event => {
    if (attached) void review(event.payload);
    else pendingClose = event.payload;
  });
  const initial = await request('attach');
  attached = true;
  accept(queued && queued.revision > initial.revision ? queued : initial);
  queued = undefined;
  if (pendingClose) void review(pendingClose);
}
