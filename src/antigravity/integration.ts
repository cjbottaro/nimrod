import { invoke } from '@tauri-apps/api/core';
import { createAcpSession } from '../acp/integration';
import { antigravityAssistantImage } from './assistant-image';
import { antigravityToolPlugin } from './card-plugins';
import { nativeAcpTransport } from '../acp/native-transport';
import { acpWindowOwner } from '../acp/window-owner';
import { startupAvailability } from '../harness-availability';
import type { HarnessCreation, HarnessProject } from '../harness-contract';
import { noProjectActions, taggedSavedSessions, savedClose, noNaming } from '../harness-defaults';
import type { HarnessProjectHost } from '../harness-host';
import { defineHarness } from '../harness-registry';
import { createAntigravityQuotaReader } from './usage';
import { antigravityMcpPage } from './mcp';
import { antigravityDeletion } from './session-deletion';
import { AntigravityHistory, antigravityId, antigravityLabel } from './history';

const creation = { defaultMode: 'saved', modes: ['saved'], named: false, title: 'Antigravity session' } satisfies HarnessCreation;
const optionsAction = { id: 'harness-antigravity-options', context: 'session', label: 'Antigravity session options…',
  detail: 'Choose a configuration option advertised by Antigravity' } as const;
export const antigravityHarness = defineHarness({ id: antigravityId, label: antigravityLabel, creation,
  cards: () => antigravityToolPlugin, actions: [optionsAction], create: createProject });

function antigravityTransport(cwd: string) {
  return nativeAcpTransport((token, onEvent) => invoke('start_antigravity', { cwd, token, onEvent }));
}

function createProject(project: HarnessProjectHost): HarnessProject {
  const availability = startupAvailability(() => invoke<boolean>('antigravity_runtime_available'));
  const owner = acpWindowOwner(project);
  const readQuota = createAntigravityQuotaReader();
  const cleaner = startupAvailability(() => invoke<boolean>('antigravity_clean_available'));
  const initialization = { ...owner, async run() {
    await owner.run();
    if (owner.ready() && availability.available() && project.current()) {
      await cleaner.discover();
      if (project.current()) project.changed();
    }
  } };
  let history: AntigravityHistory | undefined;
  const available = () => initialization.ready() && availability.available();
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
    id: antigravityId, label: antigravityLabel, creation, availability, displayGuidance: 'unsupported',
    initialization,
    saved: taggedSavedSessions(antigravityId),
    history: { source: ({ discover = false } = {}) => discover ? catalog() : history, associate() {}, dispose },
    actions: noProjectActions,
    deletion: context => antigravityDeletion({
      available: () => available() && cleaner.available() && project.current(),
      listed: async id => await catalog()?.retention(id) === 'saved',
      preview: (sessionId, listed) => invoke('preview_antigravity_deletion', { sessionId, listed }),
      remove: ticket => invoke('delete_antigravity_session', { ticket }),
      release: ticket => invoke('release_antigravity_deletion', { ticket }),
    }, context),
    create: (host, request) => createAcpSession(host, request, project, {
      id: antigravityId, naming: noNaming, deletion: reference => reference ? { kind: 'saved', reference } : undefined, close: savedClose,
      label: antigravityLabel, ready: available, transport: antigravityTransport(host.project), optionsAction, inspectMcp: antigravityMcpPage, concurrentPromptSteering: true, elicitationForms: true,
      supportedCommandNames: ['usage'],
      accountQuota: { read: readQuota, refreshAfterCommand: '/usage' },
      assistantImage: antigravityAssistantImage,
      saved: {
        async retention(id) { return await catalog()?.retention(id) ?? 'unknown'; },
        async confirmLoad(id) {
          if (await catalog()?.retention(id) !== 'saved')
            throw new Error('Could not confirm saved Antigravity history in this project. No replacement was created.');
        },
      },
    }),
    dispose() { void dispose().catch(cleanupFailed); },
  };
}
