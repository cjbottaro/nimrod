import type { installNativePreferences } from '../native-preferences';
import { SessionRecency } from '../session-recency';
import type { SavedSidebarSession } from '../session-lifecycle';
import type { Tab } from './project-session';

type Preferences = Awaited<ReturnType<typeof installNativePreferences>>;

/** Window-local writes must be visible to synchronous readers before native
 * persistence settles. Extension settings instead commit after confirmation. */
export function projectState(preferences: Preferences, persistenceError: (error: unknown) => void) {
  const localState = new Map<string, unknown>();
  return {
    read(key: string): unknown {
      return localState.has(key) ? localState.get(key) : preferences.readState(key);
    },
    save(key: string, value: unknown): void {
      localState.set(key, value);
      void preferences.saveStateIfChanged(key, value)?.catch(persistenceError);
    },
    async saveConfirmed(key: string, value: Record<string, string>) {
      await preferences.saveStateIfChanged(key, value);
      localState.set(key, value);
    },
    keys: () => new Set([...preferences.stateKeys(), ...localState.keys()]),
    remove(keys: string[]) {
      for (const key of keys) localState.set(key, undefined);
      void preferences.removeState(keys).catch(persistenceError);
    },
  };
}

export type ProjectState = ReturnType<typeof projectState>;
export interface SessionLayout { tabs?: unknown[]; active?: string }

/** Recency outlives open rows. Only saved identities enter the sidebar layout. */
export function sessionBookkeeping(state: ProjectState, project: () => string | undefined) {
  let recency = new SessionRecency(undefined);
  const recencyKey = () => `nimrod.recency.v1:${project()}`;
  const layoutKey = () => `nimrod.tabs.v1:${project()}`;
  function remove(keys: string[]) {
    if (recency.delete(keys) && project()) state.save(recencyKey(), recency.dump());
  }
  return {
    recency: () => recency,
    loadRecency(removed: (key: string) => boolean) {
      recency = new SessionRecency(state.read(recencyKey()));
      remove(Object.keys(recency.dump()).filter(removed));
    },
    layout: () => state.read(layoutKey()) as SessionLayout | null,
    remove,
    persist(tabs: readonly Tab[], active: Tab | undefined) {
      if (!project()) return;
      let changed = false;
      for (const tab of tabs) {
        const identity = tab.lifecycle.identity;
        if (identity && recency.record(identity, tab.lastUsed)) changed = true;
      }
      if (changed) state.save(recencyKey(), recency.dump());
      state.save(layoutKey(), { tabs: tabs.flatMap<SavedSidebarSession>(tab => {
        const identity = tab.lifecycle.identity;
        return identity ? [{ ...identity, name: tab.title, lastUsed: tab.lastUsed, ...(tab.pinned ? { pinned: true } : {}) }] : [];
      }), active: active?.lifecycle.key });
    },
  };
}
