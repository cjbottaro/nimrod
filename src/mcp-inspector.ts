import { batch, createMemo, createRenderEffect, createRoot, createSignal, mapArray, on, type Signal } from 'solid-js';
import type { InspectionRequest, PaletteItem, PalettePage } from './command-palette';
import type { HarnessSessionHost } from './harness-host';

export const mcpAction = { id: 'mcp', label: 'MCP servers…', detail: 'Inspect this session’s MCP servers' } as const;
export const mcpSlashUnavailable = 'MCP slash commands are unavailable in Nimrod. Your draft was kept.';

export function mcpConnectionLabel(status: unknown): string {
  switch (status) {
    case 'connected': return 'Live';
    case 'closed': case 'stopped': case 'disconnected': return 'Disconnected';
    case 'starting': case 'connecting': case 'pending': return 'Connecting';
    case 'needs sign-in': case 'needs-auth': case 'authenticationRequired': return 'Auth required';
    case 'failed': return 'Failed';
    case 'disabled': return 'Disabled';
    default: return 'Unknown';
  }
}

export interface SessionMcpInspector {
  readonly count: number | undefined;
  prime(): void;
  run(): Promise<void>;
}
export interface McpServerAction {
  readonly label: string;
  readonly pending: string;
  readonly disabledReason?: string;
  /** Execute at most once and return freshly observed state, never inferred success. */
  execute(current: () => boolean): Promise<McpServerRow | undefined>;
}
export interface McpServerRow extends PaletteItem { readonly serverActions?: readonly McpServerAction[]; }
export interface McpSnapshot {
  readonly items: McpServerRow[];
  readonly notice?: string;
  readonly count: number;
  readonly reload?: {
    readonly label: string;
    readonly description: string;
    readonly pending: string;
    execute(): Promise<void>;
  };
}

/** Shared consumer lifecycle; concrete adapters own discovery, validation and reported fields. */
export function createMcpInspector<Session extends object>(host: HarnessSessionHost, read: () => Session | undefined,
  load: (session: Session, current: () => boolean, detail: 'summary' | 'full') => Promise<McpSnapshot | undefined>): SessionMcpInspector & { cancel(): void } {
  interface OpenPage { page: InspectionRequest; dispose?: () => void; }
  let opened: OpenPage | undefined;
  let countOwner: Session | undefined, count: number | undefined;
  let initialOwner: Session | undefined, generation = 0;
  const activeActions = new WeakMap<Session, Promise<void>>();
  function release(owner: OpenPage, close: boolean): void {
    if (opened === owner) opened = undefined;
    owner.dispose?.(); owner.dispose = undefined;
    if (close) owner.page.cancel();
  }
  const cancel = () => { if (opened) release(opened, true); };
  const available = (session: Session, token: string | undefined) => host.lifetime.current() && read() === session && host.ownership.token === token
    && !host.ownership.starting && !host.ownership.ended && !host.lifetime.closing() && !host.lifetime.reloading() && !host.lifetime.deleting();
  const publish = (session: Session, snapshot: McpSnapshot | undefined, request: number) => {
    if (request !== generation || countOwner === session && count === snapshot?.count) return;
    countOwner = session; count = snapshot?.count;
    host.effects.changed();
  };
  function prime(): void {
    const session = read(), token = host.ownership.token;
    if (!session || initialOwner === session || !available(session, token)) return;
    initialOwner = session;
    const request = ++generation;
    const current = () => request === generation && available(session, token);
    void load(session, current, 'summary').then(snapshot => {
      if (current()) publish(session, snapshot, request);
    }).catch(() => { /* Unknown count stays hidden; the explicit action reports read failures. */ });
  }
  async function run(): Promise<void> {
    const session = read(), token = host.ownership.token;
    const valid = () => !!session && available(session, token) && host.ui.canPresent();
    if (!session || !valid()) return;
    let pageOwner: OpenPage | undefined;
    const page = host.ui.palette.startInspection('MCP servers', () => {
      if (pageOwner) release(pageOwner, false);
    });
    if (!page) return;
    cancel();
    const owner: OpenPage = { page };
    opened = pageOwner = owner;
    initialOwner = session;
    const request = ++generation;
    const current = () => opened === owner && page.isCurrent() && valid();
    try {
      const snapshot = await load(session, current, 'full');
      if (!snapshot || !current()) { release(owner, true); return; }
      publish(session, snapshot, request);
      host.effects.resolve('mcp-inspection');
      if (!current()) { release(owner, true); return; }
      createRoot(dispose => {
        owner.dispose = dispose;
        const [report, setReport] = createSignal(snapshot);
        const [rows, setRows] = createSignal(snapshot.items);
        const [pageFeedback, setPageFeedback] = createSignal<string>();
        const [pending, setPending] = createSignal<{ row?: string; text: string }>();
        const busy = createMemo(() => !!pending());
        const feedback = new Map<string, Signal<string | undefined>>();
        const rowFeedback = (id: string) => {
          let state = feedback.get(id);
          if (!state) { state = createSignal<string>(); feedback.set(id, state); }
          return state;
        };
        const rowViews = mapArray(rows, row => {
          const detail = row.inspection;
          if (!detail) return () => row;
          const [message] = rowFeedback(row.id);
          const pendingText = createMemo(() => {
            const action = pending();
            return action?.row === row.id ? action.text : undefined;
          });
          const actions = (row.serverActions ?? []).map(action => ({
            label: action.label, disabledReason: action.disabledReason, run: () => {
              if (action.disabledReason || !rows().includes(row)) return;
              const [, setMessage] = rowFeedback(row.id);
              execute(session, action, setMessage, row.id, async () => {
                const replacement = await action.execute(current);
                if (current() && replacement?.id === row.id) setRows(items => items.map(item => item === row ? replacement : item));
                return replacement?.id !== row.id || replacement.badge === 'Unknown'
                  ? 'The current server status could not be confirmed.'
                  : `Current server status: ${replacement.badge}.`;
              });
            },
          }));
          return createMemo<PaletteItem>(() => ({ ...row, inspection: { ...detail,
            feedback: pendingText() ?? message(),
            actions: row.serverActions && (actions.length && busy()
              ? actions.map(action => action.disabledReason ? action : { ...action, busy: true, disabledReason: 'An MCP server action is in progress.' })
              : actions),
          } }));
        });
        const presentation = createMemo<PalettePage>(() => {
          const { notice, reload } = report();
          const active = pending();
          return { notice, items: rowViews().map(view => view()), inspectionControls: reload && {
            description: reload.description,
            feedback: active && active.row === undefined ? active.text : pageFeedback(),
            actions: [{ label: reload.label, busy: busy(), run: () => {
              if (report().reload !== reload) return;
              execute(session, reload, setPageFeedback, undefined, async () => {
                await reload.execute();
                if (!current()) return;
                try {
                  const updated = await load(session, current, 'full');
                  if (!updated || !current()) return;
                  batch(() => {
                    feedback.forEach(([, setMessage]) => setMessage(undefined));
                    setReport(updated);
                    setRows(updated.items);
                  });
                  publish(session, updated, request);
                  return 'MCP configuration reloaded. Server status updated.';
                } catch (error) {
                  if (current()) return `MCP configuration reloaded, but the status check failed: ${String(error)}`;
                }
              });
            } }],
          } };
        });
        createRenderEffect(on(presentation, value => { if (current()) page.show(value); }));

        function execute(session: Session, action: { label: string; pending: string }, setMessage: (message: string | undefined) => void,
          row: string | undefined, run: () => Promise<string | undefined>): void {
          if (!current() || pending()) return;
          if (activeActions.has(session)) { setMessage('An MCP operation is still in progress.'); return; }
          let message: string | undefined;
          const task = Promise.resolve().then(async () => {
            if (current()) message = await run();
          }).catch(error => {
            if (current()) message = String(error);
            else if (available(session, token)) host.effects.notice({ id: 'mcp-action', operation: action.label, message: String(error) });
          }).finally(() => {
            activeActions.delete(session);
            if (!current()) { release(owner, false); return; }
            batch(() => {
              setMessage(message);
              setPending(undefined);
            });
          });
          activeActions.set(session, task);
          batch(() => { setPending({ row, text: action.pending }); setMessage(undefined); });
        }
      }, null);
    } catch (error) {
      const wasCurrent = opened === owner && page.isCurrent();
      release(owner, wasCurrent);
      if (wasCurrent && valid()) { publish(session, undefined, request); host.effects.notice({ id: 'mcp-inspection', operation: 'Inspect MCP servers', message: String(error) }); }
    }
  }
  return { run, cancel, prime, get count() { return countOwner === read() ? count : undefined; } };
}
