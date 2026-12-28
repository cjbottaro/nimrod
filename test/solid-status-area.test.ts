import assert from 'node:assert/strict';
import test from 'node:test';
import { JSDOM } from 'jsdom';
import { createRoot, createSignal } from 'solid-js';
import { bindConversationStatus } from '../src/conversation-status';
import type { ConversationViewState } from '../src/conversation-view-host';
import type { ComposerState } from '../src/pi/composer-state';
import type { StatusAreaSnapshot } from '../src/status-area';

function fixture() {
  const dom = new JSDOM(`<aside id="activity" hidden>
    <div class="status-summary">
      <div class="status-summary-main">
        <div id="main-activity" hidden><div id="subagent-activity" hidden></div><button id="mcp">MCP</button></div>
        <div id="session-metrics" hidden></div>
      </div>
      <div class="status-summary-config">
        <div id="status-controls"><button id="model"></button><span class="status-separator">•</span><button id="thinking"></button></div>
      </div>
    </div>
    <div id="extension-activity" hidden></div><div id="queue-activity" hidden></div></aside>`);
  const document = dom.window.document;
  const get = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
  const [snapshot, paint] = createSignal<ConversationViewState | undefined>(undefined, { equals: false });
  const [recovered, recover] = createSignal<ComposerState['recovered']>([]);
  const bindings = createRoot(dispose => ({ dispose, ...bindConversationStatus(get, snapshot, recovered, 'Fixture') }));
  return { dom, document, get, paint, recover, ...bindings, close() { bindings.dispose(); dom.window.close(); } };
}

const modelControl = { id: 'model', label: 'Model A', title: 'Change model', disabled: false };
const modeControl = { id: 'mode', label: 'Plan', title: 'Change mode', disabled: false };
const status: StatusAreaSnapshot = {
  capabilities: { metrics: { label: 'Usage' }, information: true, queue: true, backgroundActivity: true },
  controlsLabel: 'Session choices',
  controls: [modeControl, modelControl],
  metrics: '0 / 100', metricParts: [{ text: '0 / ' }, { text: '100', actionId: 'limit' }],
  information: [{ label: 'Report', text: 'Available' }], quota: { text: 'Quota: 90%', title: 'Account quota' },
  backgroundActivity: '1 running agent',
};

const recovery: ComposerState['recovered'] = [{ id: 'a', text: 'Draft', kind: 'steering' }];
const queue = { authoritative: true, steering: ['One'] };

test('Status area retains template and keyed controls, including focus during reordering', () => {
  const f = fixture();
  try {
    const model = f.get<HTMLButtonElement>('model');
    const thinking = f.get<HTMLButtonElement>('thinking');
    const mcp = f.get('mcp');
    const controls = f.controlsNode;
    f.paint({ statusArea: status });
    const mode = controls.querySelector<HTMLButtonElement>('[data-control-id="mode"]')!;
    assert.equal(model.hidden, false);
    assert.equal(thinking.hidden, true);
    assert.equal(controls.getAttribute('aria-label'), 'Session choices');
    mode.focus();
    f.paint({ statusArea: { ...status, controls: [{ ...modelControl }, { ...modeControl, label: 'Autopilot' }] } });
    assert.deepEqual([...controls.querySelectorAll('button:not([hidden])')], [model, mode]);
    assert.equal(mode.textContent, 'Autopilot');
    assert.equal(f.document.activeElement, mode);
    assert.equal(f.get('mcp'), mcp);

    f.paint({ statusArea: { ...status, controls: [] } });
    assert.equal(model.hidden, true);
    assert.equal(mode.hidden, true);
    f.paint({ statusArea: status, sessionUnavailable: true });
    assert.equal(controls.querySelector('#model'), model);
    assert.equal(controls.querySelector('[data-control-id="mode"]'), mode);
    assert.equal(model.hidden, false);
    assert.equal(model.disabled, true);
    assert.equal(mode.disabled, true);
  } finally { f.close(); }
});

test('Mode changes editability and presence without moving sibling focus', () => {
  const f = fixture();
  try {
    const permission = { id: 'permissions', label: 'Manual', title: 'Permission mode: Manual', disabled: false };
    const paint = (middle: typeof modeControl | undefined, readOnly = false) => f.paint({ statusArea: { ...status,
      controls: [modelControl, ...(middle ? [{ ...middle, readOnly }] : []), permission] } });
    paint(modeControl);
    const root = f.controlsNode;
    const mode = root.querySelector<HTMLButtonElement>('[data-control-id="mode"]')!;
    const permissions = root.querySelector<HTMLButtonElement>('[data-control-id="permissions"]')!;
    permissions.focus();
    paint(modeControl, true);
    assert.equal(mode.hidden, true);
    assert.equal(root.querySelector('[role="group"]:not([hidden])')?.textContent, 'Plan');
    assert.equal(f.document.activeElement, permissions);
    paint(undefined);
    assert.equal(root.querySelectorAll('.status-separator:not([hidden])').length, 1);
    paint(modeControl);
    assert.equal(root.querySelector('[data-control-id="mode"]:not([hidden])'), mode);
    assert.equal(f.document.activeElement, permissions);
  } finally { f.close(); }
});

test('usage, reported queue and local recovery stay independently reactive', () => {
  const f = fixture();
  try {
    const metrics = f.sessionMetrics;
    f.paint({ statusArea: status, queue });
    f.recover(recovery);
    assert.equal(metrics.getAttribute('aria-label'), 'Usage');
    const quota = f.controlsNode.nextElementSibling as HTMLElement;
    assert.equal(quota.className, 'status-quota');
    assert.equal(quota.textContent, 'Quota: 90%');
    assert.equal(quota.title, 'Account quota');
    assert.equal(quota.hidden, false);
    const model = f.get('model');
    model.focus();
    f.paint({ statusArea: { ...status, quota: undefined }, queue });
    assert.equal(quota.hidden, true);
    assert.equal(f.document.activeElement, model);
    f.paint({ statusArea: status, queue });
    assert.equal(quota.hidden, false);
    assert.equal(f.controlsNode.nextElementSibling, quota);
    assert.equal(f.document.activeElement, model);
    const limit = metrics.querySelector('button')!;
    limit.focus();
    f.paint({ statusArea: { ...status, metrics: '1 / 200', metricsTitle: 'One token used',
      metricParts: [{ text: '1 / ' }, { text: '200', actionId: 'limit', title: 'Change limit' }] }, queue });
    assert.equal(metrics.querySelector('button'), limit);
    assert.equal(f.document.activeElement, limit);
    assert.equal(limit.title, 'Change limit');
    assert.equal(metrics.textContent, '1 / 200');
    assert.equal(metrics.getAttribute('aria-label'), 'One token used');

    assert.match(f.queueActivity.textContent ?? '', /1 pending/);
    const restore = f.queueActivity.querySelector('button')!;
    assert.equal(restore.dataset.recoveryId, 'a');
    restore.focus();
    f.paint({ statusArea: { ...status, capabilities: {} }, queue });
    assert.equal(metrics.hidden, true);
    assert.equal(f.get('extension-activity').hidden, true);
    assert.equal(f.queueActivity.querySelector('button'), restore);
    assert.equal(f.document.activeElement, restore);
    assert.doesNotMatch(f.queueActivity.textContent ?? '', /pending/);
    f.recover([{ ...recovery[0], text: 'New recovery text' }]);
    assert.equal(f.queueActivity.querySelector('button'), restore);
    assert.match(f.queueActivity.textContent ?? '', /New recovery text/);
    f.recover([]);
    assert.equal(f.queueActivity.hidden, true);

    f.paint({ statusArea: status, queue: { pendingCount: 2, unavailableLabel: 'Pending' } });
    assert.match(f.queueActivity.textContent ?? '', /Pending2 messages pending; text unavailable until Fixture sends a queue update\./);
  } finally { f.close(); }
});

test('equivalent publications do not touch Status-area DOM and retiring the owner stops all bindings', () => {
  const f = fixture();
  const activity = f.get('activity');
  const main = f.get('main-activity');
  const background = f.get('subagent-activity');
  const observer = new f.dom.window.MutationObserver(() => {});
  try {
    assert.equal(activity.hidden, true);
    f.paint({ statusArea: status, queue, busy: true });
    f.recover(recovery);
    assert.equal(activity.hidden, false);
    assert.equal(main.hidden, false);
    const spinner = main.firstElementChild?.firstElementChild;
    const subagentSpinner = background.firstElementChild;
    observer.observe(activity, { attributes: true, childList: true, characterData: true, subtree: true });
    f.paint({ statusArea: structuredClone(status), queue: structuredClone(queue), busy: true, messages: [] });
    f.recover(structuredClone(recovery));
    assert.deepEqual(observer.takeRecords(), []);

    f.paint({ statusArea: { ...status, backgroundActivity: '2 running agents' }, queue, busy: false });
    assert.equal(main.firstElementChild?.firstElementChild, spinner);
    assert.equal((spinner as HTMLElement).hidden, true);
    assert.equal(main.querySelector('.main-activity-text')?.textContent, 'Idle');
    assert.equal(background.firstElementChild, subagentSpinner);
    assert.equal(background.querySelector('.subagent-activity-text')?.textContent, '2 running agents');
    observer.takeRecords();
    f.dispose();
    f.paint({ statusArea: { ...status, capabilities: {}, controls: [] }, busy: true, sessionUnavailable: true });
    f.recover([]);
    assert.deepEqual(observer.takeRecords(), []);
  } finally { observer.disconnect(); f.close(); }
});
