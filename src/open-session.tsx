import { createMemo, createRenderEffect, createRoot, onCleanup } from 'solid-js';
import { createStore, unwrap } from 'solid-js/store';
import type { SessionListEntry } from './session-list';
import { mountSessionRow, sessionListLabel, updateSessionRowTime } from './session-sidebar';
import { disposeExtensionIndicators } from './extension-indicators';

interface RowState {
  title: string;
  harnessLabel: string;
  timestamp?: number;
  status: SessionListEntry['status'];
  pinned: boolean;
  disabled: boolean;
  preventPin: boolean;
  preventClose: boolean;
  mcpLabel: string;
  preventMcp: boolean;
  busy: boolean;
}

interface RowActions {
  select(): void;
  pin(): void;
  close(): void;
  inspect(): void;
  menu(position: { x: number; y: number }): void;
  mac: boolean;
}

/** A session's owner outlives filtering, reordering and connection changes.
 * Only presentation scalars enter the store, never the harness or transcript. */
export function mountOpenSession(id: string, root: HTMLElement, mcpTitle: string, actions: RowActions) {
  return createRoot(dispose => {
    const [state, setState] = createStore<RowState>({ title: '', harnessLabel: '', timestamp: 0,
      status: 'inactive', pinned: false, disabled: true, preventPin: true, preventClose: true,
      mcpLabel: '', preventMcp: true, busy: false });
    const name = createMemo(() => sessionListLabel(state));
    let row!: HTMLButtonElement, extensionIndicator!: HTMLSpanElement;
    function menu(event: MouseEvent | KeyboardEvent) {
      event.preventDefault(); event.stopPropagation();
      if ('repeat' in event && event.repeat) return;
      if ('clientX' in event && (event.clientX || event.clientY)) actions.menu({ x: event.clientX, y: event.clientY });
      else { const rect = row.getBoundingClientRect(); actions.menu({ x: rect.left, y: rect.bottom }); }
    }
    const rowNode = root.ownerDocument.adoptNode(<div class="open-session" classList={{ pinned: state.pinned }}
      onMouseDown={event => { if (event.button === 2 || event.button === 0 && event.ctrlKey && actions.mac) event.preventDefault(); }}
      onContextMenu={menu} onKeyDown={event => { if (event.key === 'ContextMenu' || event.shiftKey && event.key === 'F10') menu(event); }}>
      <button ref={row} type="button" class="session-row" id={`session-${id}`} aria-controls={root.id}
        disabled={state.disabled} onClick={actions.select}/>
      <span ref={extensionIndicator} id={`session-extension-${id}`} class="session-extension-indicators" hidden role="group"/>
      <button type="button" class="session-pin" onClick={actions.pin} aria-pressed={state.pinned}
        aria-label={`${state.pinned ? 'Unpin' : 'Pin'} ${name()}`} disabled={state.preventPin} title={state.pinned ? 'Unpin session' : 'Pin session'}>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m16 3 5 5-4 1-3 5v4l-8-8h4l5-3zM9 15l-6 6"/></svg>
      </button>
      <button type="button" class="session-close" onClick={actions.close} aria-label={`Close ${name()}`} disabled={state.preventClose}>×</button>
    </div> as HTMLDivElement);
    const content = mountSessionRow(row, `session-time-${id}`, () => state, { pinned: () => state.pinned });
    root.setAttribute('aria-labelledby', row.id);
    row.setAttribute('aria-describedby', `${content.rowTime.id} ${content.rowHarness.id} ${extensionIndicator.id}`);
    createRenderEffect(() => root.setAttribute('aria-busy', String(state.busy)));
    const mcp = <button type="button" class="ghost-button mcp-inspector-action" hidden={!state.mcpLabel}
      disabled={state.preventMcp} title={mcpTitle} onClick={actions.inspect}>{state.mcpLabel}</button> as HTMLButtonElement;
    root.querySelector('[data-pi-id="status-controls"]')!.before(mcp);
    onCleanup(() => { disposeExtensionIndicators(extensionIndicator); mcp.remove(); });
    // Compare to the store itself, not a second cached snapshot. Only the
    // four shared fields also invalidate a linked-session view.
    function patch(next: RowState): boolean {
      const current = unwrap(state);
      const content = next.title !== current.title || next.harnessLabel !== current.harnessLabel
        || next.timestamp !== current.timestamp || next.status !== current.status;
      if (content || next.pinned !== current.pinned || next.disabled !== current.disabled
        || next.busy !== current.busy || next.preventPin !== current.preventPin || next.preventClose !== current.preventClose
        || next.preventMcp !== current.preventMcp || next.mcpLabel !== current.mcpLabel) setState(next);
      return content;
    }
    return { row, rowNode, extensionIndicator, dispose, patch,
      time(timestamp: number) { updateSessionRowTime(content.rowTime, timestamp); } };
  });
}
