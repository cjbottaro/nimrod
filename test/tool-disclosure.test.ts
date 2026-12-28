import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import { createToolDetails } from "../src/pi/tool-card";
import { releaseToolDetails, setToolDetailsAutoOpen } from '../src/pi/card-shell';
import { CardViewports } from '../src/pi/card-inspection';
import { ToolDisclosureController } from "../src/pi/tool-disclosure";

const tick = (milliseconds: number) => new Promise(resolve => setTimeout(resolve, milliseconds));

function fixture() {
  const dom = new JSDOM("<!doctype html><body></body>", { pretendToBeVisual: true });
  const expanded = new Map<string, boolean>();
  const disclosure = new ToolDisclosureController(expanded, 15);
  const details = createToolDetails(dom.window.document, expanded, "call-1", false, key => disclosure.manualToggle(key));
  dom.window.document.body.append(details);
  return { dom, expanded, disclosure, details };
}

test('a longer final replacement is not a reader gesture; actual inspection is', () => {
  const f = fixture(), doc = f.dom.window.document;
  const ports = new CardViewports(f.dom.window as unknown as Window);
  try {
    const node = doc.createElement('pre');
    f.details.open = true; f.details.append(node);
    let height = 30;
    Object.defineProperties(node, { clientHeight: { value: 100 }, scrollHeight: { get: () => height } });
    ports.bind(node, 'tool:t', 'result', () => false);
    const previous = ports.capture(node);
    height = 500; ports.restore(node, previous, false);
    assert.equal(ports.inspecting(f.details), false);
    node.scrollTop = 20; node.dispatchEvent(new f.dom.window.Event('scroll'));
    assert.equal(ports.inspecting(f.details), true);
    node.scrollTop = 400; node.dispatchEvent(new f.dom.window.Event('scroll'));
    assert.equal(ports.inspecting(f.details), false);
  } finally { ports.clear(true); f.disclosure.dispose(); f.dom.window.close(); }
});

test('inspection defers automatic reclamation; release reconsiders without another snapshot', t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1000 });
  const { dom, details, disclosure, expanded } = fixture();
  const doc = dom.window.document;
  try {
    const output = doc.createElement('pre'); output.tabIndex = 0; output.textContent = 'reading'; details.append(output);
    disclosure.update(details, true, true, true); t.mock.timers.tick(15);
    output.focus();
    disclosure.update(details, false, false, false); t.mock.timers.tick(15);
    assert.equal(details.open, true);
    const range = doc.createRange(); range.selectNodeContents(output); doc.getSelection()!.addRange(range);
    output.blur(); disclosure.reconsider(); assert.equal(details.open, true);
    doc.getSelection()!.removeAllRanges(); disclosure.reconsider();
    assert.equal(details.open, false); assert.equal(expanded.size, 0);
  } finally { disclosure.dispose(); dom.window.close(); }
});

test('manual intent beats a pending auto-open and retired toggle cannot overwrite it', () => {
  const { dom, details, expanded, disclosure } = fixture();
  try {
    const summary = dom.window.document.createElement('summary'); details.append(summary);
    setToolDetailsAutoOpen(details, true);
    summary.click();
    assert.equal(details.open, false); assert.equal(expanded.get('call-1'), false);
    releaseToolDetails(details);
    details.open = true; details.dispatchEvent(new dom.window.Event('toggle'));
    assert.equal(expanded.get('call-1'), false);
  } finally { disclosure.dispose(); dom.window.close(); }
});

test('hidden disclosure pauses the remaining qualifying delay and ignores completed hidden work', t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1000 });
  const { dom, disclosure, details } = fixture();
  try {
    disclosure.update(details, true, true, true);
    t.mock.timers.tick(5);
    disclosure.setActive(false);
    t.mock.timers.tick(1000);
    assert.equal(details.open, false);
    disclosure.update(details, true, true, true); // Latest catch-up lifecycle, still suspended.
    disclosure.setActive(true);
    t.mock.timers.tick(9); assert.equal(details.open, false);
    t.mock.timers.tick(1); assert.equal(details.open, true);
    disclosure.setActive(false);
    t.mock.timers.tick(1000);
    disclosure.update(details, false, false, true);
    disclosure.setActive(true);
    t.mock.timers.tick(14); assert.equal(details.open, true, 'hidden time does not consume visible dwell');
    t.mock.timers.tick(1); assert.equal(details.open, false);
    disclosure.update(details, true, true, true);
    disclosure.setActive(false);
    t.mock.timers.tick(1000);
    disclosure.update(details, false, false, true);
    disclosure.setActive(true);
    t.mock.timers.tick(1000);
    assert.equal(details.open, false, 'a finished result cannot open on reveal');
  } finally { disclosure.dispose(); dom.window.close(); }
});

test('manual choices and reset remain authoritative while disclosure is suspended', t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1000 });
  const { dom, disclosure, details, expanded } = fixture();
  try {
    disclosure.update(details, true, true, true);
    disclosure.setActive(false);
    expanded.set('call-1', false); disclosure.manualToggle('call-1');
    disclosure.setActive(true); t.mock.timers.tick(1000);
    assert.equal(details.open, false);
    expanded.clear(); disclosure.update(details, true, true, true);
    disclosure.setActive(false); disclosure.dispose();
    disclosure.setActive(true); t.mock.timers.tick(1000);
    assert.equal(details.open, false, 'disposed timers never toggle retired cards');
  } finally { disclosure.dispose(); dom.window.close(); }
});

test("tool disclosure stays closed for generation, silent work, and output shorter than the debounce", async () => {
  const { dom, disclosure, details } = fixture();
  try {
    disclosure.update(details, true, true, false);
    assert.equal(details.open, false);
    disclosure.update(details, true, true, true);
    await tick(5);
    disclosure.update(details, false, false, true);
    await tick(20);
    assert.equal(details.open, false);
  } finally { disclosure.dispose(); dom.window.close(); }
});

test("final results and model-thinking never qualify a closed card for automatic opening", async () => {
  const { dom, disclosure, details } = fixture();
  try {
    disclosure.update(details, true, false, false);
    await tick(20);
    assert.equal(details.open, false);
    disclosure.update(details, true, false, true);
    await tick(20);
    assert.equal(details.open, false);
  } finally { disclosure.dispose(); dom.window.close(); }
});

test("sustained streamed execution output opens after the delay then honors the minimum visible dwell", async () => {
  const { dom, disclosure, details } = fixture();
  try {
    disclosure.update(details, true, true, true);
    await tick(20);
    assert.equal(details.open, true);
    // Thinking retains a card that was already auto-opened, but cannot open one.
    disclosure.update(details, true, false, true);
    await tick(20);
    assert.equal(details.open, true);
    disclosure.update(details, false, false, true);
    await tick(20);
    assert.equal(details.open, false);
  } finally { disclosure.dispose(); dom.window.close(); }
});

test("auto-open callback fires only after sustained streamed execution output", async () => {
  const dom = new JSDOM("<!doctype html><body></body>", { pretendToBeVisual: true });
  const expanded = new Map<string, boolean>();
  const opened: Array<{ details: HTMLDetailsElement; wasOpen: boolean }> = [];
  const disclosure = new ToolDisclosureController(expanded, 15, details => opened.push({ details, wasOpen: details.open }));
  const details = createToolDetails(dom.window.document, expanded, "call-1");
  dom.window.document.body.append(details);
  try {
    disclosure.update(details, true, false, true);
    await tick(20);
    assert.equal(opened.length, 0);
    disclosure.update(details, true, true, true);
    await tick(20);
    assert.deepEqual(opened.map(card => ({ sameCard: card.details === details, wasOpen: card.wasOpen })), [{ sameCard: true, wasOpen: false }]);
  } finally { disclosure.dispose(); dom.window.close(); }
});

test("manual disclosure choices cancel pending automatic open and close", async () => {
  const { dom, disclosure, expanded, details } = fixture();
  try {
    disclosure.update(details, true, true, true);
    details.open = true;
    await tick(0);
    assert.equal(expanded.get("call-1"), true);
    await tick(20);
    assert.equal(details.open, true);

    details.open = false;
    await tick(0);
    expanded.clear();
    disclosure.update(details, true, true, true);
    await tick(20);
    assert.equal(details.open, true);
    await tick(0);
    details.open = false;
    await tick(0);
    assert.equal(expanded.get("call-1"), false);
    disclosure.update(details, false, false, true);
    await tick(20);
    assert.equal(details.open, false);
  } finally { disclosure.dispose(); dom.window.close(); }
});
