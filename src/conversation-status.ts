import { createMemo, createRenderEffect, type Accessor } from 'solid-js';
import type { ConversationViewState } from './conversation-view-host';
import type { ComposerState } from './pi/composer-state';
import { createMainActivityDom, createSubagentActivityDom, renderMainActivity, renderSubagentActivity } from './pi/activity-dom';
import { createStatusAreaDom } from './status-area';

/** Bind the existing template to painted snapshots, not the live transport.
 * Queue recovery is also a local composer action and needn't await a frame. */
export function bindConversationStatus(
  required: <T extends HTMLElement = HTMLElement>(id: string) => T,
  snapshot: Accessor<ConversationViewState | undefined>,
  recovered: Accessor<ComposerState['recovered']>,
  harnessLabel: string,
  signal: AbortSignal,
) {
  const activity = required('activity');
  const main = required('main-activity');
  const mainDom = createMainActivityDom(main);
  const subagentDom = createSubagentActivityDom(required('subagent-activity'));
  const controlsNode = required('status-controls');
  const queueActivity = required('queue-activity');
  const sessionMetrics = required('session-metrics');
  const statusArea = createStatusAreaDom({
    controls: controlsNode,
    initialControls: new Map(['model', 'thinking'].map(id => [id, required<HTMLButtonElement>(id)])),
    metrics: sessionMetrics,
    information: required('extension-activity'),
    queue: queueActivity,
  }, signal);

  const ready = createMemo(() => !!snapshot());
  const busy = createMemo(() => snapshot()?.busy === true);
  const unavailable = createMemo(() => snapshot()?.sessionUnavailable === true);
  const status = createMemo(() => snapshot()?.status);
  const area = createMemo(() => snapshot()?.statusArea);
  const queue = createMemo(() => snapshot()?.queue);
  const subagents = createMemo(() => area()?.capabilities.subagents ? area()?.subagents : undefined);
  createRenderEffect(() => { if (ready()) activity.hidden = main.hidden = false; });
  createRenderEffect(() => renderMainActivity(mainDom, { busy: busy(), text: status() || (busy() ? 'Working…' : 'Idle') }));
  createRenderEffect(() => renderSubagentActivity(subagentDom, subagents()));
  createRenderEffect(() => statusArea.renderControls(area(), unavailable()));
  createRenderEffect(() => statusArea.renderActivity(area(), queue(), recovered(), harnessLabel));
  return { busy, unavailable, controlsNode, queueActivity, sessionMetrics };
}
