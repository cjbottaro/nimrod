import type { Metadata } from './extension-api';

interface Target { lifecycle: { key?: string } }
type RecordSet = Record<string, Metadata>;
const stateKey = (project: string, key: string) => 'nimrod.extension-metadata.v2:' + JSON.stringify([project, key]);
export const extensionSettingsKey = (project: string, id: string) => 'nimrod.extension-settings.v1:' + JSON.stringify([project, id]);

/** One record per saved session. Unsaved sessions are strictly memory-only. */
export function extensionState(host: {
  project(): string;
  read(key: string): unknown;
  save(key: string, value: unknown): void;
  remove(keys: string[]): void;
}) {
  const pending = new WeakMap<Target, RecordSet>();
  function records(tab: Target): RecordSet {
    if (!tab.lifecycle.key) return pending.get(tab) ?? {};
    const value = host.read(stateKey(host.project(), tab.lifecycle.key));
    return value && typeof value === 'object' && !Array.isArray(value) ? value as RecordSet : {};
  }
  return {
    read(tab: Target, id: string) {
      const values = records(tab);
      return Object.hasOwn(values, id) ? values[id] : undefined;
    },
    set(tab: Target, id: string, value: Metadata | null) {
      const values = { ...records(tab) };
      if (value === null) delete values[id];
      else values[id] = value;
      if (!tab.lifecycle.key) pending.set(tab, values);
      else host.save(stateKey(host.project(), tab.lifecycle.key), values);
    },
    identified(tab: Target) {
      const values = pending.get(tab);
      if (!values || !tab.lifecycle.key) return;
      host.save(stateKey(host.project(), tab.lifecycle.key), { ...records(tab), ...values });
      pending.delete(tab);
    },
    removeSessions(sessions: readonly string[]) {
      if (sessions.length) host.remove(sessions.map(session => stateKey(host.project(), session)));
    },
  };
}
