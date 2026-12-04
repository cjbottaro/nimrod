import { invoke } from '@tauri-apps/api/core';
import type { HarnessProjectHost } from '../harness-host';
import type { HarnessProject } from '../harness-contract';

// The registry supplies one host per window generation. Every ACP project in
// that registry shares the same pre-launch barrier, including late initializers.
const owners = new WeakMap<HarnessProjectHost, HarnessProject['initialization']>();
export function acpWindowOwner(host: HarnessProjectHost): HarnessProject['initialization'] {
  const existing = owners.get(host);
  if (existing) return existing;
  let initialized = false, task: Promise<void> | undefined;
  const owner = { blocking: false, ready: () => initialized, run: () => task ??= (async () => {
    try { await invoke('stop_acp'); }
    catch (error) {
      if (host.current()) host.notice({ id: 'acp-cleanup', operation: 'Clean up ACP agents', message: String(error) });
      return;
    }
    initialized = true;
    if (host.current()) host.changed();
  })() };
  owners.set(host, owner);
  return owner;
}
