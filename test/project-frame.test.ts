import assert from 'node:assert/strict';
import test from 'node:test';
import { bindTransport, type ProjectPort } from '../src/project-frame';

function transportFixture() {
  const calls: { cmd: string; args: Record<string, unknown> }[] = [];
  const callbacks = new Map<number, (data: unknown) => void>();
  let next = 0, selected = 'a';
  const native = {
    async invoke(cmd: string, args: Record<string, unknown> = {}) {
      calls.push({ cmd, args }); return cmd === 'plugin:event|listen' ? ++next : undefined;
    },
    transformCallback(fn: (data: unknown) => void) { callbacks.set(++next, fn); return next; },
    unregisterCallback(id: number) { callbacks.delete(id); },
  };
  const parent = { __TAURI_INTERNALS__: Object.freeze(native), __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener() {} } };
  function frame(id: string) {
    const port = { id, active: () => id === selected } as ProjectPort;
    return { ...bindTransport(port, parent as unknown as Parameters<typeof bindTransport>[1]), close: () => port.dispose?.() };
  }
  return { calls, callbacks, frame, select(id: string) { selected = id; } };
}

test('project IPC follows the original incarnation after switching, including unscoped harness cleanup', async () => {
  const host = transportFixture();
  const a = host.frame('a'), b = host.frame('b');
  host.select('b');
  for (const cmd of ['stop_pi', 'stop_acp', 'stop_copilot', 'stop_claude', 'stop_codex']) {
    await b.internals.invoke(cmd);
    assert.deepEqual(host.calls.at(-1), { cmd, args: { projectOwner: 'b' } });
  }
  await a.internals.invoke('write_pi', { token: 'from-a', projectOwner: 'b' });
  assert.deepEqual(host.calls.at(-1)?.args, { token: 'from-a', projectOwner: 'a' });
  await a.internals.invoke('plugin:event|listen', { event: 'nimrod-cli-action' });
  assert.deepEqual(host.calls.at(-1)?.args, { event: 'nimrod-cli-action' });
  a.close();
  assert.equal(host.calls.at(-1)?.cmd, 'plugin:event|unlisten');
});

test('one webview demultiplexes deletion rounds but never buffers ordered Channel records', () => {
  const host = transportFixture(), a = host.frame('a'), b = host.frame('b');
  const seen: unknown[] = [];
  const first = a.internals.transformCallback(value => seen.push(value));
  const second = b.internals.transformCallback(() => assert.fail('wrong project'));
  const targeted = { event: 'nimrod-session-deletion', payload: { projectOwner: 'a', projectPayload: { phase: 'lock' } } };
  for (const fn of host.callbacks.values()) fn(targeted);
  const packet = { index: 0, message: { type: 'message_update' } };
  host.callbacks.get(first)!(packet);
  assert.deepEqual(seen, [{ event: targeted.event, payload: { phase: 'lock' } }, packet]);
  assert.equal(seen[1], packet);
  a.close(); assert.equal(host.callbacks.has(first), false); assert.equal(host.callbacks.has(second), true);
});

test('a background theme refresh cannot recolor the foreground native window', async () => {
  const host = transportFixture(), a = host.frame('a'); host.select('b');
  await a.internals.invoke('tint_window_titlebar', { color: '#ffffff' });
  await a.internals.invoke('apply_window_appearance', { dark: false });
  assert.deepEqual(host.calls.map(item => item.cmd), ['window_appearance_capabilities']);
  host.select('a'); a.restore();
  assert.deepEqual(host.calls.slice(1).map(item => item.cmd), ['tint_window_titlebar', 'apply_window_appearance']);
});
