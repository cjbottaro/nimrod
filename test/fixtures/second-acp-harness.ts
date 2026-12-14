import { invoke } from '@tauri-apps/api/core';
import { createAcpSession } from '../../src/acp/integration';
import { nativeAcpTransport } from '../../src/acp/native-transport';
import { acpWindowOwner } from '../../src/acp/window-owner';
import { genericCards } from '../../src/card-renderers';
import { noHistory, noNaming, noDeletion, noProjectActions, savedClose, taggedSavedSessions } from '../../src/harness-defaults';
import { defineHarness } from '../../src/harness-registry';
import type { HarnessCreation } from '../../src/harness-contract';

// Unlike Antigravity this fixture can load a known ID directly, without listing.
const id = 'second-acp', label = 'Second ACP';
const creation = { defaultMode: 'saved', modes: ['saved'], named: false, title: label } satisfies HarnessCreation;
export const secondAcpHarness = defineHarness({ id, label, creation, cards: genericCards, actions: [],
  create(project) {
    const initialization = acpWindowOwner(project);
    return { id, label, creation, initialization, displayGuidance: 'unsupported', availability: { available: () => true, async discover() {} },
      saved: taggedSavedSessions(id), history: noHistory(), deletion: noDeletion, actions: noProjectActions,
      create(host, request) {
        return createAcpSession(host, request, project, { id, label, ready: initialization.ready, supportedCommandNames: [],
          transport: nativeAcpTransport((token, onEvent) => invoke('start_second_fixture', { cwd: host.project, token, onEvent })),
          saved: { async confirmLoad(sessionId) { if (sessionId !== 'known') throw new Error('Unknown fixture identity'); },
            async retention(sessionId) { return sessionId === 'known' ? 'saved' : 'unknown'; } },
          naming: noNaming, deletion: () => undefined, close: savedClose });
      }, dispose() {},
    };
  },
});
