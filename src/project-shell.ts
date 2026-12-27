import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { installNativePreferences } from './native-preferences';
import type { Activity, ProjectFrame, ProjectView, Runtime, SidebarState, WorkingSet } from './project-frame';

const sidebarKey = 'nimrod.project-sidebar.v1';
export function sidebarState(value: unknown): SidebarState {
  const saved = value as Partial<SidebarState> | null;
  return { filter: saved?.filter === 'working' || saved?.filter === 'unread' ? saved.filter : 'all',
    width: typeof saved?.width === 'number' && Number.isFinite(saved.width) ? Math.max(160, Math.min(600, saved.width)) : 220,
    collapsed: saved?.collapsed === true };
}
const request = (kind: string, args = {}) => invoke<WorkingSet>('working_set', { change: { kind, ...args } });

export async function mountProjectShell() {
  document.documentElement.classList.add('project-host');
  const feedback = document.createElement('div'); feedback.id = 'project-feedback'; feedback.setAttribute('role', 'status');
  const problem = document.createElement('button'); problem.id = 'project-problem'; problem.hidden = true;
  problem.onclick = () => { problem.hidden = true; };
  document.body.replaceChildren(feedback, problem);
  function report(error: unknown) { problem.textContent = String(error) + ' · Dismiss'; problem.hidden = false; }
  const preferences = await installNativePreferences(error => { if (error) report(error); });
  const frames = new Map<string, ProjectFrame>(), runtimes = new Map<string, Runtime>();
  const activity = new Map<string, Activity>();
  let state: WorkingSet = { entries: [], selected: null, revision: -1 };
  let navigationRevision = 0;
  let selectionWork = Promise.resolve();
  let pendingSelection: string | undefined;
  let selected: string | undefined, pendingSettings: string | undefined, closing = false;
  let sidebar = sidebarState(preferences.readState(sidebarKey)), mru: string[] = [];
  const view = (): ProjectView => ({ ...state, selected: selected || null, activity, mru, sidebar });
  const render = () => runtimes.get(selected ?? '')?.render(view());
  const current = () => state.entries.find(e => e.id === selected);
  const updateFeedback = () => {
    feedback.textContent = closing ? 'Closing…' : runtimes.has(selected ?? '') ? '' : `Opening ${current()?.cwd ?? 'Nimrod'}…`;
    feedback.hidden = !feedback.textContent;
  };
  function updateSidebar(value: SidebarState) {
    sidebar = sidebarState(value); render();
    void preferences.saveStateIfChanged(sidebarKey, sidebar)?.catch(report);
  }
  function remove(id: string) {
    const frame = frames.get(id);
    frames.delete(id); runtimes.delete(id); activity.delete(id);
    frame?.remove(); frame?.projectPort?.dispose?.();
    mru = mru.filter(item => item !== id);
  }
  function attach(id: string, frame: ProjectFrame, runtime: Runtime) {
    if (frames.get(id) !== frame) return;
    runtimes.set(id, runtime);
    const active = selected === id;
    if (active) { frame.contentWindow?.focus(); runtime.render(view()); }
    runtime.present(active);
    if (active && pendingSettings === id) { pendingSettings = undefined; runtime.settings(); }
    updateFeedback();
  }
  async function mount(id: string) {
    const frame: ProjectFrame = document.createElement('iframe');
    frame.className = 'project-frame'; frame.title = current()?.cwd ?? 'Open project';
    frames.set(id, frame);
    frame.projectPort = {
      id, active: () => selected === id, view, select, sidebar: updateSidebar,
      navigation() {
        const revision = ++navigationRevision;
        return () => navigationRevision === revision;
      },
      attach: runtime => attach(id, frame, runtime),
      activity(value) {
        if (frames.get(id) !== frame) return;
        const old = activity.get(id); activity.set(id, value);
        if (!!old?.working !== !!value.working || !!old?.unread !== !!value.unread) render();
      },
      move(from, before) {
        if (from === before) return;
        const previous = state.entries;
        const item = previous.find(entry => entry.id === from);
        if (!item) return;
        const next = previous.filter(entry => entry !== item);
        next.splice(before ? next.findIndex(entry => entry.id === before) : next.length, 0, item);
        state = { ...state, entries: next }; render();
        void request('move', { id: from, before }).then(accept, error => {
          if (state.entries === next) { state = { ...state, entries: previous }; render(); }
          report(error);
        });
      },
      close: ids => { void close(ids); },
    };
    try {
      if (id && id !== state.welcome) await request('mount', { id });
      if (frames.get(id) !== frame) return;
      frame.src = new URL('index.html?project-frame', location.href).href;
      frame.hidden = selected !== id;
      document.body.append(frame);
    } catch (error) { if (frames.get(id) === frame) { remove(id); report(error); } }
  }
  function present(id: string) {
    if (selected !== id) {
      navigationRevision++;
      if (selected !== undefined) {
        runtimes.get(selected)?.present(false);
        const old = frames.get(selected); if (old) old.hidden = true;
      }
      selected = id;
      if (id && id !== state.welcome) mru = [id, ...mru.filter(other => other !== id)];
      const frame = frames.get(id);
      if (frame) {
        frame.hidden = false; render(); frame.contentWindow?.focus(); runtimes.get(id)?.present(true);
      } else void mount(id);
    }
    render(); updateFeedback();
  }
  function accept(next: WorkingSet) {
    if (next.revision <= state.revision) return;
    const first = state.entries.length < 2 && next.entries.length >= 2;
    state = next;
    if (next.error) report(next.error);
    if (first && selected !== undefined) sidebar = { ...sidebar, collapsed: false };
    const optimistic = next.entries.find(entry => entry.id === pendingSelection && !entry.closing);
    // Don't start a new welcome runtime between closing the last project
    // and destroying its native window.
    if (!closing || next.entries.length) present(optimistic?.id ?? next.selected ?? next.welcome ?? '');
    if (next.selected && !mru.includes(next.selected)) mru.unshift(next.selected);
    for (const id of frames.keys()) if (id !== next.welcome && !state.entries.some(e => e.id === id)) remove(id);
  }
  function select(id: string, settings = false) {
    const entry = state.entries.find(e => e.id === id);
    if (closing || !entry || entry.closing) return;
    if (entry.unavailable) {
      void invoke('open_project_directory', { cwd: entry.cwd }).catch(report); return;
    }
    pendingSettings = settings && !runtimes.has(id) ? id : undefined;
    if (id !== selected) {
      pendingSelection = id;
      present(id);
      // Native commands are asynchronous. Coalesce superseded local switches
      // and never let an earlier reply bring back the previous document.
      selectionWork = selectionWork.then(async () => {
        if (pendingSelection !== id) return;
        try { accept(await request('select', { id })); }
        catch (error) { report(error); }
        finally {
          if (pendingSelection === id) {
            pendingSelection = undefined;
            present(state.selected ?? state.welcome ?? '');
          }
        }
      });
    }
    if (settings) runtimes.get(id)?.settings();
  }
  async function close(ids: string[], windowQuit?: boolean) {
    if (closing) return;
    closing = true;
    const targets = new Set(ids), initial = state.revision;
    const working = ids.map(id => activity.get(id)?.working ?? 0);
    const busy = ids.filter((_, i) => working[i]);
    const count = busy.reduce((n, id) => n + (activity.get(id)?.working ?? 0), 0);
    try {
      if (count || ids.length > 1 && windowQuit === undefined) {
        const title = windowQuit !== undefined ? (windowQuit ? 'Quit Nimrod?' : 'Close window?') : `Close ${ids.length === 1 ? 'project' : `${ids.length} projects`}?`;
        const message = count ? `${count} working session${count === 1 ? '' : 's'} across ${busy.length} project${busy.length === 1 ? '' : 's'}. Closing disconnects these sessions.` : 'Saved history and drafts will be kept.';
        if (!await runtimes.get(selected ?? '')?.confirm(title, message, windowQuit ? 'Quit' : 'Close')) return;
      }
      if (initial !== state.revision || ids.some((id,i) => (activity.get(id)?.working ?? 0) > working[i])) throw new Error('Projects changed. Please try closing again.');
      updateFeedback();
      await selectionWork;
      const affected = [...frames].filter(([id]) => targets.has(id));
      for (const [, frame] of affected) frame.inert = true;
      await Promise.all([preferences.flush(), ...affected.map(([id]) => runtimes.get(id)?.flush())]);
      if (windowQuit === undefined) {
        // Keep the selected document until last, avoiding hydration of a
        // replacement project that is itself in the same bulk-close set.
        const order = ids.filter(id => id !== selected);
        if (selected && targets.has(selected)) order.push(selected);
        for (const id of order) accept(await request('close', { id }));
        if (state.entries.length) return;
      }
      await request('finish', { revision: windowQuit === undefined ? state.revision : initial, quit: windowQuit ?? false });
    } catch (error) {
      report(error);
      if (!frames.size && state.welcome) present(state.welcome);
    } finally {
      closing = false;
      for (const frame of frames.values()) frame.inert = false;
      updateFeedback();
    }
  }
  await listen<WorkingSet>('nimrod-working-set', event => accept(event.payload));
  await listen<boolean>('nimrod-close-projects', event => { void close(state.entries.map(e => e.id), event.payload); });
  accept(await request('snapshot'));
}
