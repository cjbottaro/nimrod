import { createMemo, createRenderEffect, type Accessor } from 'solid-js';
import type { ConversationViewState } from './conversation-view-host';
import type { ComposerState } from './pi/composer-state';
import { createMainActivityDom, createBackgroundActivityDom, renderMainActivity, renderBackgroundActivity } from './activity-dom';
import { mountStatusArea } from './status-area-view';

/** Bind the existing template to painted snapshots, not the live transport.
 * Queue recovery is also a local composer action and needn't await a frame. */
export function bindConversationStatus(
  required: <T extends HTMLElement = HTMLElement>(id: string) => T,
  snapshot: Accessor<ConversationViewState | undefined>,
  recovered: Accessor<ComposerState['recovered']>,
  harnessLabel: string,
) {
  const activity = required('activity');
  const main = required('main-activity');
  const controlsNode = required('status-controls');
  const queueActivity = required('queue-activity');
  const sessionMetrics = required('session-metrics');

  // This surface retires with the mounted conversation, not independently.
  const busy = createMemo(() => snapshot()?.busy === true);
  const unavailable = createMemo(() => snapshot()?.sessionUnavailable === true);
  const bindings = { busy, unavailable, controlsNode, queueActivity, sessionMetrics };
  const ready = createMemo(() => !!snapshot());
  const status = createMemo(() => snapshot()?.status);
  const area = createMemo(() => snapshot()?.statusArea);
  const backgroundActivity = createMemo(() => area()?.capabilities.backgroundActivity ? area()?.backgroundActivity : undefined);
  const mainDom = createMainActivityDom(main);
  const backgroundDom = createBackgroundActivityDom(required('subagent-activity'));
  createRenderEffect(() => { if (ready()) activity.hidden = main.hidden = false; });
  createRenderEffect(() => renderMainActivity(mainDom, { busy: busy(), text: status() || (busy() ? 'Working…' : 'Idle') }));
  createRenderEffect(() => renderBackgroundActivity(backgroundDom, backgroundActivity()));

  mountStatusArea({
    controls: controlsNode,
    initialControls: new Map(['model', 'thinking'].map(id => [id, required<HTMLButtonElement>(id)])),
    metrics: sessionMetrics,
    information: required('extension-activity'),
    queue: queueActivity,
  }, {
    area, unavailable, recovered, harnessLabel,
    queue: createMemo(() => snapshot()?.queue),
  });
  return bindings;
}
