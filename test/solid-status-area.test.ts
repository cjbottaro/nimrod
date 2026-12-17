import assert from 'node:assert/strict';
import test from 'node:test';
import { JSDOM } from 'jsdom';
import { createStatusAreaDom, type StatusAreaSnapshot } from '../src/status-area';

test('Status area retains keyed controls and focus when presentation snapshots change', () => {
  const dom = new JSDOM(`<div id="controls"><button id="model"></button><span class="status-separator"></span><button id="thinking"></button></div>
    <div id="metrics"></div><div id="information"></div><div id="queue"></div>`);
  const document = dom.window.document;
  const get = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
  const controller = new dom.window.AbortController();
  try {
    const model = get<HTMLButtonElement>('model');
    const thinking = get<HTMLButtonElement>('thinking');
    const controls = get('controls');
    const metrics = get('metrics');
    const information = get('information');
    const queue = get('queue');
    const status = createStatusAreaDom({ controls, initialControls: new Map([['model', model], ['thinking', thinking]]),
      metrics, information, queue }, controller.signal);
    const snapshot: StatusAreaSnapshot = {
      capabilities: { metrics: { label: 'Usage' }, information: true, queue: true },
      controlsLabel: 'Session choices',
      controls: [{ id: 'model', label: 'Model A', title: 'Change model', disabled: false }],
      metrics: '0 / 100', metricParts: [{ text: '0 / ' }, { text: '100', actionId: 'limit' }],
      information: [{ label: 'Report', text: 'Available' }], quota: { text: 'Quota: 90%', title: 'Account quota' },
    };
    const queueState = { authoritative: true, steering: ['One'] };
    const recovery = [{ id: 'a', text: 'Draft', kind: 'steering' }];
    status.renderControls(snapshot);
    status.renderActivity(snapshot, queueState, recovery, 'Fixture');
    assert.equal(model.hidden, false);
    assert.equal(thinking.hidden, true);
    assert.equal(metrics.getAttribute('aria-label'), 'Usage');
    assert.equal(metrics.parentElement?.querySelector('.status-quota')?.textContent, 'Quota: 90%');
    const limit = metrics.querySelector('button')!;
    limit.focus();
    status.renderActivity({ ...snapshot, metrics: '1 / 200', metricsTitle: 'One token used',
      metricParts: [{ text: '1 / ' }, { text: '200', actionId: 'limit', title: 'Change limit' }] },
    queueState, recovery, 'Fixture');
    assert.equal(metrics.querySelector('button'), limit);
    assert.equal(document.activeElement, limit);
    assert.equal(limit.title, 'Change limit');
    assert.equal(metrics.textContent, '1 / 200');
    assert.equal(metrics.getAttribute('aria-label'), 'One token used');

    const restore = queue.querySelector('button')!;
    restore.focus();
    status.renderActivity({ ...snapshot, capabilities: {} }, queueState, recovery, 'Fixture');
    assert.equal(metrics.hidden, true);
    assert.equal(information.hidden, true);
    assert.equal(queue.querySelector('button'), restore);
    assert.equal(document.activeElement, restore);
    assert.doesNotMatch(queue.textContent ?? '', /pending/);

    status.renderControls({ ...snapshot, controls: [] });
    assert.equal(model.hidden, true);
    status.renderControls(snapshot, true);
    assert.equal(controls.querySelector('#model'), model);
    assert.equal(model.hidden, false);
    assert.equal(model.disabled, true);
    controller.abort();
    const disposedHtml = document.body.innerHTML;
    status.renderActivity(snapshot, queueState, [], 'Fixture');
    status.renderControls(snapshot);
    assert.equal(document.body.innerHTML, disposedHtml);
  } finally { controller.abort(); dom.window.close(); }
});
