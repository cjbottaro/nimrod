import { invoke } from '@tauri-apps/api/core';
import { defineHarness } from '../harness-registry';
import { startupAvailability } from '../harness-availability';
import { genericCards } from '../card-renderers';
import { noProjectActions, taggedSavedSessions } from '../harness-defaults';
import { sessionName } from '../session-naming';
import type { HarnessCreation } from '../harness-contract';
import { ClaudeCatalog, deletion, id, label } from './catalog';
import { ClaudeClient } from './client';
import { createClaudeSession } from './session';

const creation = {
  defaultMode: 'saved',
  modes: ['saved', 'temporary'],
  named: true,
  validateName: sessionName,
  title: 'Claude Code session',
} satisfies HarnessCreation;
export const claudeHarness = defineHarness({
  id,
  label,
  creation,
  cards: genericCards,
  actions: [],
  create(project) {
    const availability = startupAvailability(() =>
      invoke<boolean>('claude_runtime_available', { node: project.runtime().node }),
    );
    let generation = '',
      initializing: Promise<void> | undefined,
      catalog: ClaudeCatalog | undefined;
    const ready = () => !!generation && availability.available() && project.current();
    const source = () => {
      const cwd = project.project();
      if (!cwd || !ready()) return;
      return (catalog ??= new ClaudeCatalog(
        () =>
          new ClaudeClient(
            cwd,
            project.runtime().node,
            generation,
            () => {},
            () => {},
          ),
      ));
    };
    const dispose = async () => {
      await catalog?.dispose();
    };
    return {
      id,
      label,
      creation,
      availability,
      displayGuidance: 'unsupported',
      actions: noProjectActions,
      saved: taggedSavedSessions(id),
      history: { source, associate() {}, dispose },
      deletion: (ctx) => deletion(source, ctx),
      initialization: {
        blocking: false,
        ready: () => !!generation,
        run: () =>
          (initializing ??= (async () => {
            try {
              generation = await invoke<string>('stop_claude');
              if (project.current()) project.changed();
            } catch (error) {
              if (project.current())
                project.notice({ id: 'claude-startup', operation: 'Initialize Claude Code', message: String(error) });
            }
          })()),
      },
      create: (host, request) =>
        createClaudeSession(
          host,
          request,
          () => ready() && !project.deletionPending(),
          (event, ended) => new ClaudeClient(host.project, project.runtime().node, generation, event, ended),
          source,
        ),
      dispose() {
        void dispose().catch((error) => {
          if (project.current())
            project.notice({ id: 'claude-cleanup', operation: 'Stop Claude catalog', message: String(error) });
        });
      },
    };
  },
});
