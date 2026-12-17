import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';

export interface SessionMenuAction {
  label: string;
  enabled: boolean;
  visible?: boolean;
  run(): void | Promise<void>;
}
export interface SessionMenuTarget {
  pin: SessionMenuAction;
  rename: SessionMenuAction;
  notes?: SessionMenuAction;
  linkPr?: SessionMenuAction;
  refreshPr?: SessionMenuAction;
  extensions?: readonly SessionMenuAction[];
  close: SessionMenuAction;
  delete: SessionMenuAction;
  valid(): boolean;
  error(error: unknown): void;
}

/** One retained native menu per window. Request IDs bind delayed native actions
 * to the exact popup, never to a newer popup or the currently selected session.
 */
export function installSessionContextMenu() {
  let disposed = false;
  let target: { request: string; value: SessionMenuTarget } | undefined;
  const listening = listen<{ request: string; action: string }>('nimrod-session-menu', event => {
    const current = target;
    if (disposed || !current || event.payload.request !== current.request) return;
    const key = event.payload.action;
    const index = /^ext-([0-7])$/.exec(key);
    const builtin = key as 'pin' | 'close' | 'delete' | 'rename' | 'notes' | 'linkPr' | 'refreshPr';
    if (!index && !['pin', 'close', 'delete', 'rename', 'notes', 'linkPr', 'refreshPr'].includes(builtin)) return;
    target = undefined; // A popup can accept at most one action.
    const action = index ? current.value.extensions?.[Number(index[1])] : current.value[builtin];
    if (!current.value.valid() || !action?.enabled || action.visible === false) return;
    void Promise.resolve().then(() => {
      if (!disposed && current.value.valid()) return action.run();
    }).catch(error => { if (!disposed && current.value.valid()) current.value.error(error); });
  }, { target: { kind: 'WebviewWindow', label: getCurrentWindow().label } });
  // Keep a failed listener from becoming an unhandled startup rejection; show()
  // reports it for the session that actually requested a menu.
  void listening.catch(() => {});
  return {
    async show(next: SessionMenuTarget, position: { x: number; y: number }): Promise<void> {
      if (disposed || !next.valid()) return;
      const request = crypto.randomUUID();
      target = { request, value: next };
      try {
        await listening;
        if (disposed || target?.request !== request || !next.valid()) return;
        await invoke('popup_session_menu', { request, options: {
          pinLabel: next.pin.label, pinEnabled: next.pin.enabled,
          renameVisible: next.rename.visible !== false, renameEnabled: next.rename.enabled, closeEnabled: next.close.enabled,
          deleteVisible: next.delete.visible !== false, deleteLabel: next.delete.label, deleteEnabled: next.delete.enabled,
          ...(next.notes ? { notesEnabled: next.notes.enabled } : {}),
          linkPrEnabled: next.linkPr?.enabled, refreshPrEnabled: next.refreshPr?.enabled,
          extensions: next.extensions?.map(action => ({ label: action.label, enabled: action.enabled })),
          x: position.x, y: position.y,
        } });
      } catch (error) {
        if (!disposed && target?.request === request) {
          target = undefined;
          if (next.valid()) next.error(error);
        }
      }
    },
    dispose(): void {
      disposed = true; target = undefined;
      void listening.then(unlisten => unlisten(), () => {});
    },
  };
}
