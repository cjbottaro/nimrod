import { readSavedSidebarSession, type SavedSessionIdentity } from './session-lifecycle';
import { modelLabel, savedSessionKey } from './session-list';
import type { Metadata } from './extension-api';

interface Target { lifecycle: { key?: string; identity?: SavedSessionIdentity }; title?: string; lastUsed?: number }
type RecordSet = Record<string, Metadata>;
const prefix = 'nimrod.extension-metadata.v2:';
const stateKey = (project: string, key: string) => prefix + JSON.stringify([project, key]);
export const extensionSettingsKey = (project: string, id: string) => 'nimrod.extension-settings.v1:' + JSON.stringify([project, id]);

/** One record per saved session. Unsaved sessions are strictly memory-only. */
export function extensionState(host: {
  project(): string;
  read(key: string): unknown;
  keys(): Iterable<string>;
  save(key: string, value: unknown): void;
  remove(keys: string[]): void;
}) {
  const pending = new WeakMap<Target, RecordSet>();
  function records(tab: Target): RecordSet {
    if (!tab.lifecycle.key) return pending.get(tab) ?? {};
    const value = host.read(stateKey(host.project(), tab.lifecycle.key));
    return value && typeof value === 'object' && !Array.isArray(value) ? value as RecordSet : {};
  }
  // The host-only resume reference is never passed to extension code. Keep it
  // in the same atomic record as its associations (IDs cannot contain @).
  function persist(tab: Target, values: RecordSet) {
    const { key, identity } = tab.lifecycle;
    if (!key) { pending.set(tab, values); return; }
    if (identity) values['@session'] = { ...identity, name: tab.title ?? 'Session', lastUsed: tab.lastUsed ?? 0 };
    host.save(stateKey(host.project(), key), values);
  }
  return {
    // The visible collection reads one local snapshot, not a history query per item.
    saved(id: string, item?: string) {
      const matches: { key: string; item: string; model?: string; reference: ReturnType<typeof readSavedSidebarSession> }[] = [];
      for (const key of host.keys()) {
        if (!key.startsWith(prefix)) continue;
        let scope: unknown;
        try { scope = JSON.parse(key.slice(prefix.length)); } catch { continue; }
        if (!Array.isArray(scope) || scope[0] !== host.project() || typeof scope[1] !== 'string') continue;
        const data = host.read(key) as RecordSet | undefined;
        const linked = data?.[id];
        if (data && typeof linked === 'string' && (item === undefined || linked === item))
          matches.push({ key: scope[1], item: linked, model: modelLabel(data['@model']), reference: readSavedSidebarSession(data['@session']) });
      }
      return matches;
    },
    read(tab: Target, id: string) {
      const values = records(tab);
      return Object.hasOwn(values, id) ? values[id] : undefined;
    },
    set(tab: Target, id: string, value: Metadata | null) {
      const values = { ...records(tab) };
      if (value === null) delete values[id];
      else values[id] = value;
      persist(tab, values);
    },
    identified(tab: Target) {
      const values = pending.get(tab);
      if (!values || !tab.lifecycle.key) return;
      persist(tab, { ...records(tab), ...values });
      pending.delete(tab);
    },
    legacyModel(tab: Target) {
      const data = records(tab), identity = tab.lifecycle.identity, previous = readSavedSidebarSession(data['@session']);
      return identity && previous && savedSessionKey(identity) === savedSessionKey(previous) ? modelLabel(data['@model']) : undefined;
    },
    rememberClosed(tab: Target) {
      if (!tab.lifecycle.key || !tab.lifecycle.identity) return;
      const values = records(tab);
      if (Object.keys(values).some(id => !id.startsWith('@'))) persist(tab, { ...values });
    },
    removeSessions(sessions: readonly string[]) {
      if (sessions.length) host.remove(sessions.map(session => stateKey(host.project(), session)));
    },
  };
}
