import { invoke } from '@tauri-apps/api/core';
import { createAcpSession } from '../acp/integration';
import { acpToolRenderer } from '../acp/card-plugins';
import { nativeAcpTransport } from '../acp/native-transport';
import { startupAvailability } from '../harness-availability';
import type { HarnessCreation, HarnessProject } from '../harness-contract';
import { noDeletion, noProjectActions, taggedSavedSessions } from '../harness-defaults';
import type { HarnessProjectHost } from '../harness-host';
import { defineHarness } from '../harness-registry';
import { AntigravityHistory, antigravityId, antigravityLabel } from './history';

const creation = { defaultMode: 'saved', modes: ['saved'], named: false, title: 'Antigravity session' } satisfies HarnessCreation;
const toolRenderer = acpToolRenderer(antigravityId);
const optionsAction = { id: 'harness-antigravity-options', context: 'session', label: 'Antigravity session options…',
  detail: 'Choose a configuration option advertised by Antigravity' } as const;
export const antigravityHarness = defineHarness({ id: antigravityId, label: antigravityLabel, creation,
  cards: () => toolRenderer, actions: [optionsAction], create: createProject });

function antigravityTransport(cwd: string) {
  return nativeAcpTransport((token, onEvent) => invoke('start_antigravity', { cwd, token, onEvent }));
}

function createProject(project: HarnessProjectHost): HarnessProject {
  const availability = startupAvailability(() => invoke<boolean>('antigravity_runtime_available'));
  let ready = false, initialization: Promise<void> | undefined, history: AntigravityHistory | undefined;
  const available = () => ready && availability.available();
  const cleanupFailed = (error: unknown) => {
    if (project.current()) project.notice({ id: 'antigravity-cleanup', operation: 'Stop Antigravity', message: String(error) });
  };
  const catalog = () => {
    const cwd = project.project();
    if (!cwd || !project.current() || !available()) return undefined;
    return history ??= new AntigravityHistory(cwd, antigravityTransport(cwd));
  };
  const dispose = async () => { await history?.dispose(); };
  return {
    id: antigravityId, label: antigravityLabel, creation, availability,
    initialization: { blocking: false, ready: available, run: () => initialization ??= (async () => {
      try {
        // Reap only the ACP children already owned by this project window (including legacy ACP).
        await invoke('stop_acp');
        if (project.current()) { ready = true; project.changed(); }
      } catch (error) { cleanupFailed(error); }
    })() },
    saved: taggedSavedSessions(antigravityId),
    history: { source: ({ discover = false } = {}) => discover ? catalog() : history, associate() {}, dispose },
    actions: noProjectActions, deletion: noDeletion,
    create: (host, request) => createAcpSession(host, request, project, {
      label: antigravityLabel, ready: available, transport: antigravityTransport(host.project), optionsAction,
      saved: { kind: antigravityId, async retention(id) { return await catalog()?.retention(id) ?? 'unknown'; } },
    }),
    dispose() { void dispose().catch(cleanupFailed); },
  };
}
