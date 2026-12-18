import { batch, createEffect, createMemo, createRenderEffect, createRoot, createSignal, For, on, onCleanup } from 'solid-js';
import { createStore } from 'solid-js/store';
import { render } from 'solid-js/web';
import { captureSidebarScroll } from './session-recency';
import type { ProjectBarAction } from './ui-templates';
import { SESSION_VIEWS, type SessionView } from './session-navigation';

interface WorkspaceState {
  ready: boolean;
  project: boolean;
  empty: boolean;
  sidebar: boolean;
  saved: boolean;
  temporary: boolean;
  resume: boolean;
  recover: boolean;
  newTitle: string;
}

interface SidebarState {
  view: SessionView;
  counts: Record<SessionView, number>;
  empty: boolean;
  collection: boolean;
}

interface SidebarLayout {
  rows: readonly HTMLElement[];
  visibleCount: number;
  pinBoundary?: HTMLElement;
}

interface WorkspaceActions {
  open(path: string): void;
  browse(): void;
  create(): void;
  temporary(): void;
  resume(): void;
  last(): void;
  recover(): void;
  filter(view: SessionView): void;
}

const names = { all: 'All', unread: 'Unread', working: 'Working' };
const emptyLabels = { all: 'No open sessions.', unread: 'No unread sessions.', working: 'No sessions working.' };

function Sidebar(props: { state: WorkspaceState; sidebar: SidebarState; actions: WorkspaceActions; rows: readonly HTMLElement[] }) {
  const working = createMemo(() => props.sidebar.empty && props.sidebar.view === 'unread' ? props.sidebar.counts.working : 0);
  const label = createMemo(() => working() ? `${working()} ${working() === 1 ? 'session' : 'sessions'} working` : emptyLabels[props.sidebar.view]);
  return <>
    <button id="sidebar-new" type="button" disabled={!props.state.ready} hidden={!props.state.saved}
      title={props.state.newTitle} onClick={props.actions.create}>+ New session</button>
    <div id="sidebar-views" role="tablist" aria-label="Session sidebar view">
      <For each={SESSION_VIEWS}>{view => {
        const selected = () => !props.sidebar.collection && props.sidebar.view === view;
        return <button id={`sidebar-${view}`} type="button" role="tab" aria-selected={selected()}
          tabIndex={selected() ? 0 : -1} aria-controls="sidebar-session-panel" onClick={() => props.actions.filter(view)}>
          {names[view]} <span class="sidebar-view-count">(<span id={`sidebar-${view}-count`}>{props.sidebar.counts[view]}</span>)</span>
        </button>;
      }}</For>
    </div>
    <div id="sidebar-session-panel" role="tabpanel" aria-labelledby={`sidebar-${props.sidebar.view}`}>
      <div id="open-sessions" aria-label="Open sessions">
        <For each={props.rows}>{row => row}</For>
      </div>
      <p id="sidebar-empty" role="status" aria-atomic="true" hidden={!props.sidebar.empty}>
        <span id="sidebar-empty-text">{label()}</span><span id="sidebar-empty-dots" aria-hidden="true" hidden={!working()}>{working() ? '…' : ''}</span>
      </p>
    </div>
  </>;
}

function Welcome(props: { state: WorkspaceState; actions: WorkspaceActions; recent: readonly string[] }) {
  let directory!: HTMLInputElement;
  return <>
    <div class="welcome-copy"><span class="wordmark">nimrod<span class="spark">✦</span></span><br/>
      <span class="eyebrow">A place for the work around the code.</span><h1>Give your agents<br/>a room of their own.</h1>
      <p>Pi first. Bespoke integrations, not a lowest-common-denominator chat box.</p></div>
    <form id="launch-form" noValidate onSubmit={event => { event.preventDefault(); props.actions.create(); }}>
      <label for="cwd">Project folder</label>
      <div class="path-row">
        <input id="cwd" required autocomplete="off" spellcheck={false} ref={directory} readOnly={props.state.project} disabled={!props.state.ready}/>
        <button id="browse" type="button" disabled={!props.state.ready} onClick={props.actions.browse}>Choose…</button>
        <button id="enter-workspace" type="button" disabled={!props.state.ready} onClick={() => props.actions.open(directory.value.trim())}>Open</button>
      </div>
      <div class="launch-actions">
        <button id="start-pi" type="submit" disabled={!props.state.ready} hidden={!props.state.saved} title={props.state.newTitle}>New session</button>
        <button id="resume-last" type="button" class="secondary" disabled={!props.state.ready} hidden={!props.state.resume} onClick={props.actions.last}>Resume last session</button>
      </div>
      <div class="launch-actions">
        <button id="start-temporary" type="button" class="secondary" disabled={!props.state.ready} hidden={!props.state.temporary} onClick={props.actions.temporary}>Temporary session</button>
        <button id="recover-draft" type="button" class="secondary" disabled={!props.state.ready} hidden={!props.state.recover} onClick={props.actions.recover}>Recover unattached draft…</button>
      </div>
      <p class="fine-print">A project is a directory. Select open sessions in the sidebar; find earlier work with ⌘/Ctrl ⇧ P → Resume session. Background agents keep running.<br/>Pi owns conversation history. New sessions are written after an assistant response. Resume is explicit.</p>
      <div id="recent-workspaces" aria-label="Recent projects">
        <For each={props.recent}>{path => <button type="button" class="secondary" title={path} onClick={() => props.actions.open(path)}>{path}</button>}</For>
      </div>
    </form>
  </>;
}

/** Public layout templates move these slot containers without remounting any owners. */
export function mountWorkspaceShell(actions: WorkspaceActions, bar: Record<ProjectBarAction, HTMLButtonElement>) {
  return createRoot(dispose => {
    const welcome = document.getElementById('welcome')!, empty = document.getElementById('workspace-empty')!;
    const sidebar = document.getElementById('session-sidebar')!;
    const [state, setState] = createStore<WorkspaceState>({ ready: false, project: false, empty: false, sidebar: false,
      saved: true, temporary: true, resume: false, recover: false, newTitle: 'New session' });
    const [summary, setSummary] = createStore<SidebarState>({ view: 'all', empty: true, collection: false, counts: { all: 0, unread: 0, working: 0 } });
    const [recent, setRecent] = createSignal<readonly string[]>([]);
    const [layout, setLayout] = createSignal<SidebarLayout>({ rows: [], visibleCount: 0 });
    const rows = createMemo(() => layout().rows, [], {
      equals: (a, b) => a.length === b.length && a.every((node, i) => node === b[i]),
    });
    createRenderEffect(() => { welcome.hidden = !state.ready || state.project; });
    createRenderEffect(() => { empty.hidden = !state.empty; });
    createRenderEffect(() => {
      sidebar.hidden = !state.sidebar;
      bar.sidebar.setAttribute('aria-expanded', String(state.sidebar));
    });
    const [commands, setCommands] = createStore({
      hidden: false, reloadDisabled: true, deleteDisabled: true,
      deleteLabel: 'Delete session', deleteTitle: 'Delete session…', reloadTitle: 'Reload session',
    });
    createRenderEffect(() => { bar.reload.hidden = bar.delete.hidden = commands.hidden; });
    createRenderEffect(() => { bar.reload.disabled = commands.reloadDisabled; });
    createRenderEffect(() => { bar.delete.disabled = commands.deleteDisabled; });
    createRenderEffect(() => { bar.delete.setAttribute('aria-label', commands.deleteLabel); });
    createRenderEffect(() => { bar.delete.title = commands.deleteTitle; });
    createRenderEffect(() => { bar.reload.title = commands.reloadTitle; });
    onCleanup(render(() => <Welcome actions={actions} state={state} recent={recent()}/>, welcome));
    onCleanup(render(() => <Sidebar state={state} sidebar={summary} actions={actions} rows={rows()}/>, sidebar));
    onCleanup(render(() => <>
      <h1 id="workspace-empty-title">No open sessions</h1>
      <p>Start a new session or resume an earlier conversation in this project.</p>
      <div class="launch-actions">
        <button id="workspace-new" type="button" disabled={!state.ready} hidden={!state.saved} title={state.newTitle} onClick={actions.create}>New session</button>
        <button id="workspace-resume" type="button" disabled={!state.ready} onClick={actions.resume}>Resume session…</button>
      </div>
    </>, empty));
    const panel = document.getElementById('sidebar-session-panel')!;
    const list = document.getElementById('open-sessions')!;
    type ScrollIntent = (panel: HTMLElement) => void;
    let pending: { restore: () => void; focus?: HTMLElement; scroll?: ScrollIntent } | undefined;

    function setSidebar({ view, counts, collection, ...next }: Omit<SidebarState, 'empty'> & SidebarLayout, moved?: HTMLElement) {
      // Capture the committed list only once per batch. A Send can additionally
      // exclude its deliberately moved row before any layout writes have run.
      const restore = pending && !moved ? pending.restore : captureSidebarScroll(panel, [...list.children] as HTMLElement[], moved);
      const active = document.activeElement;
      pending = { restore, focus: active instanceof HTMLElement && list.contains(active) ? active : undefined, scroll: pending?.scroll };
      batch(() => {
        setSummary({ view, counts, collection, empty: !next.visibleCount });
        setLayout(next);
      });
    }

    // A user effect runs after <For> and the summary bindings, even inside an
    // enclosing batch. Visibility can change without invalidating row order.
    createEffect(on(layout, ({ rows, visibleCount, pinBoundary }) => {
      if (!pending) return;
      const { restore, focus, scroll } = pending;
      pending = undefined;
      rows.forEach((row, index) => {
        row.hidden = index >= visibleCount;
        row.classList.toggle('pin-boundary', row === pinBoundary);
      });
      restore();
      if (focus?.isConnected && (document.activeElement === focus || document.activeElement === document.body)
        && !document.querySelector('dialog[open]')) {
        const target = focus.closest('.open-session[hidden]') ? document.getElementById(`sidebar-${summary.view}`)! : focus;
        if (document.activeElement !== target) target.focus({ preventScroll: true });
      }
      scroll?.(panel);
    }));
    function scrollSidebar(intent: ScrollIntent) {
      if (pending) pending.scroll = intent;
      else intent(panel);
    }
    return { dispose, setRecent, setState, setSidebar, scrollSidebar, setCommands };
  });
}
