import type { ActionId } from './keybindings';
import type { PreferencesSnapshot } from './preferences';
/** One retained, same-origin document per hydrated project. Frame boundaries
 * isolate component roots and styles, not trusted extension code. All IPC and
 * ordered Channel callbacks run through the top-level Tauri webview. */
export interface ProjectEntry { id: string; cwd: string; closing: boolean; unavailable: boolean; failed?: boolean }
export interface WorkingSet { entries: ProjectEntry[]; selected: string | null; revision: number; launch?: number; welcome?: string | null; error?: string }
export type ProjectFilter = 'all' | 'unread' | 'working';
export interface SidebarState { width: number; collapsed: boolean; filter: ProjectFilter }
export interface Activity { working: number; unread: number }
export interface ProjectView extends WorkingSet {
  sidebar: SidebarState; mru: string[]; activity: Map<string, Activity>;
}
export interface Runtime {
  /** Freeze the outgoing workspace in place during the cold-switch grace period. */
  freezePresentation(): void;
  present(active: boolean, targeted?: boolean): void;
  risks(): string[];
  closeBarrier(): string | undefined;
  flush(): Promise<void>;
  settings(): void;
  dispose(): void;
  shortcut(event: KeyboardEvent): void;
}
export interface Navigation {
  select(id: string, settings?: boolean, targeted?: boolean): boolean;
  move(id: string, before: string | null): void;
  close(ids: string[]): void;
  sidebar(state: SidebarState): void;
  view(): ProjectView;
}
export interface ProjectPort {
  id: string;
  active(): boolean;
  navigation(): () => boolean;
  attach(runtime: Runtime): void;
  ready(): void;
  fail(error: unknown): void;
  activity(value: Activity): void;
  revealNotification(): boolean;
  enabled(id: ActionId): boolean;
  run(id: ActionId): Promise<void>;
  preferences(receive: (snapshot?: PreferencesSnapshot) => void): () => void;
  dispose?(): void;
}
export type ProjectFrame = HTMLIFrameElement & { projectPort?: ProjectPort };
export const projectPort = typeof window !== 'undefined' ? (window.frameElement as ProjectFrame | null)?.projectPort : undefined;

type Args = Record<string, unknown>;
type Transport = {
  invoke(cmd: string, args?: Args, options?: unknown): Promise<unknown>;
  transformCallback(fn: (data: unknown) => void, once?: boolean): number;
  unregisterCallback(id: number): void;
};
interface NativeWindow extends Window {
  __TAURI_INTERNALS__: Transport;
  __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener(name: string, id: number): void };
}

/** Bind the owner once, never at the time a promise settles. Tauri injects its
 * bootstrap only in the main frame. Its callback table lives there too. */
export function bindTransport(port: ProjectPort, parent: NativeWindow) {
  const native = parent.__TAURI_INTERNALS__;
  const callbacks = new Set<number>(), listeners = new Map<number, string>();
  const appearance = new Map<string, Args>();
  let disposed = false;
  const remove = (event: string, eventId: number) => {
    parent.__TAURI_EVENT_PLUGIN_INTERNALS__.unregisterListener(event, eventId);
    void native.invoke('plugin:event|unlisten', { event, eventId }).catch(() => {});
  };
  port.dispose = () => {
    disposed = true;
    for (const [id, name] of listeners) remove(name, id);
    for (const id of callbacks) native.unregisterCallback(id);
    listeners.clear(); callbacks.clear();
  };
  const transport: Transport = {
    transformCallback(fn, once) {
      const id = native.transformCallback(data => {
        if (once) callbacks.delete(id);
        if (disposed) return;
        // Only Tauri events carry this envelope. Channel packets are untouched.
        const event = data as { event?: string; payload?: { projectOwner?: string; projectPayload?: unknown } } | null;
        if (event?.event && event.payload?.projectOwner) {
          if (event.payload.projectOwner !== port.id) return;
          data = { ...event, payload: event.payload.projectPayload };
        }
        if (event?.event && !port.active() && ['nimrod-open-project','nimrod-project-settings','nimrod-image-drop','nimrod-link-error'].includes(event.event)) return;
        fn(data);
      }, once);
      callbacks.add(id);
      return id;
    },
    unregisterCallback(id) { callbacks.delete(id); native.unregisterCallback(id); },
    async invoke(cmd, args = {}, options) {
      if (cmd === 'plugin:webview|set_webview_zoom') return;
      if (cmd === 'plugin:event|unlisten') listeners.delete(Number(args.eventId));
      if (cmd === 'apply_window_appearance' || cmd === 'tint_window_titlebar') {
        appearance.set(cmd, args);
        if (!port.active()) return cmd === 'apply_window_appearance' ? native.invoke('window_appearance_capabilities') : undefined;
      }
      if (!port.active() && (cmd === 'take_project_picker_request' || cmd === 'take_project_settings_request')) return false;
      const result = await native.invoke(cmd, port.id && !cmd.startsWith('plugin:') ? { ...args, projectOwner: port.id } : args, options);
      if (cmd === 'plugin:event|listen') {
        if (disposed) remove(String(args.event), Number(result));
        else listeners.set(Number(result), String(args.event));
      }
      return result;
    },
  };
  const internals = Object.create(native) as Transport;
  // Native methods are read-only properties on the prototype.
  for (const [key, value] of Object.entries(transport)) Object.defineProperty(internals, key, { value });
  return { internals, restore: () => {
    for (const [cmd, args] of appearance) void transport.invoke(cmd, cmd === 'apply_window_appearance' ? { ...args, updateTheme: true } : args).catch(console.error);
  } };
}

function install(port: ProjectPort) {
  const parent = window.parent as NativeWindow;
  const { internals, restore } = bindTransport(port, parent);
  Object.defineProperties(window, {
    __TAURI_INTERNALS__: { value: internals },
    __TAURI_EVENT_PLUGIN_INTERNALS__: { value: parent.__TAURI_EVENT_PLUGIN_INTERNALS__ },
    isTauri: { value: true },
  });
  return restore;
}
export const restoreAppearance = projectPort && install(projectPort);
