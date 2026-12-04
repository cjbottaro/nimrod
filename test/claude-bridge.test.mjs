// Real bridge framing, fake SDK, isolated HOME; never consult user CLI state.
import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, mkdir, realpath, writeFile, rm } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
const bridge = fileURLToPath(new URL('../claude/bridge.mjs', import.meta.url));
const sessionId = '00000000-0000-4000-8000-000000000001';
async function fixture(t, scenario = 'ordinary') {
  const home = await realpath(await mkdtemp(join(tmpdir(), 'nimrod-claude-')));
  t.after(() => rm(home, { recursive: true, force: true }));
  const dir = join(home, '.local/share/nimrod/claude-sdk/node_modules/@anthropic-ai/claude-agent-sdk');
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, 'package.json'), '{"version":"0.3.336"}');
  await writeFile(
    join(dir, 'sdk.mjs'),
    `
    let removed=false;const id='${sessionId}';
    const entry={sessionId:id,cwd:process.cwd(),summary:'From CLI',lastModified:1};
    export async function listSessions({dir,includeWorktrees}){if(dir!==process.cwd()||includeWorktrees!==false)throw Error('unscoped');return [entry,{...entry,cwd:'/another'}];}
    export async function getSessionInfo(s,{dir}){if(dir!==process.cwd())throw Error('unscoped');return s===id&&!removed?entry:s==='foreign'?{...entry,cwd:'/another',sessionId:s}:undefined;}
    export async function deleteSession(s,{dir}){if(s!==id||dir!==process.cwd())throw Error('wrong target');removed=true;}
    export async function getSessionMessages(s){return [{session_id:s,type:'user',uuid:'u',message:{content:'history'}}];}
    export function query({options:o,prompt}) {
      if(o.resume!==id||o.sessionId||o.permissionMode!=='default') throw Error('unexpected launch');
      const followup = new AbortController();
      const native = (type, fields) => ({type,session_id:id,...fields});
      return {
        initializationResult:async()=>({}),
        async *[Symbol.asyncIterator]() {
          for await(const m of prompt) {
            if(m.message.content[0].text!=='hello') throw Error('unexpected prompt');
            if ('${scenario}' === 'race') {
              const origin = {kind:'task-notification',runId:'run'};
              yield native('user',{origin,message:{content:'internal notice'}});
              yield native('result',{origin,is_error:false});
              yield native('assistant',{message:{id:'human-reply',content:[{type:'text',text:'Hi'}]},
                user_message_uuid:m.uuid});
              yield native('result',{user_message_uuid:m.uuid,is_error:false});
              continue;
            }
            const p=await o.canUseTool('Bash',{command:'fixture'},{signal:new AbortController().signal});
            if ('${scenario}' === 'followup') {
              yield native('system',{subtype:'background_tasks_changed',tasks:[{task_id:'task'},{ambient:true}]});
            }
            yield native('result',{is_error:p.behavior!=='allow'});
            if ('${scenario}' !== 'followup') continue;
            yield native('system',{subtype:'task_notification',task_id:'task',run_id:'run',status:'completed'});
            yield native('system',{subtype:'background_tasks_changed',tasks:[]});
            yield native('assistant',{parent_tool_use_id:'subagent',message:{id:'nested'}});
            yield native('stream_event',{event:{type:'ping'}});
            // Older CLIs need no explicit user echo to identify a new turn.
            const decision = o.canUseTool('Bash',{command:'follow-up'},{signal:followup.signal});
            yield native('stream_event',{event:{type:'message_start',message:{id:'reply'}}});
            yield native('assistant',{message:{id:'reply',content:[{type:'text',text:'Task finished'}]}});
            const answer = await decision;
            yield native('result',{is_error:answer.behavior==='deny'});
          }
        },
        interrupt:async()=>followup.abort(),
        close(){},
        mcpServerStatus:async()=>[{name:'one',status:'connected',config:{secret:'omit'},tools:[{name:'read'}]}],
      };
    }
  `,
  );
  const child = spawn(process.execPath, [bridge, '/fixture/claude', home], {
    cwd: home,
    env: { HOME: home, PATH: process.env.PATH },
    stdio: ['pipe', 'pipe', 'inherit'],
  });
  const ended = new Promise((resolve) => child.once('exit', resolve));
  t.after(async () => {
    child.stdin.end();
    if (t.signal.aborted) child.kill();
    await ended;
  });
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  let seq = 0;
  const read = async () => {
    const { value, done } = await lines.next();
    assert.ok(!done);
    return JSON.parse(value);
  };
  const write = (method, args = {}) => {
    const id = String(++seq);
    child.stdin.write(JSON.stringify({ id, method, ...args }) + '\n');
    return id;
  };
  return {
    read,
    write,
    async request(m, args) {
      const id = write(m, args),
        r = await read();
      assert.equal(r.id, id);
      assert.equal(r.kind, 'response');
      if (m !== 'delete') assert.equal(r.error, undefined, `${m}: ${r.error}`);
      return r;
    },
  };
}
test(
  'catalog isolates projects, preserves unknown retention, refuses foreign deletion',
  { timeout: 8000 },
  async (t) => {
    const f = await fixture(t);
    assert.equal((await f.request('list')).value.length, 1);
    assert.equal((await f.request('retention', { sessionId: 'missing' })).value, 'unknown');
    assert.match((await f.request('delete', { sessionId: 'foreign' })).error, /project/);
    assert.equal((await f.request('retention', { sessionId })).value, 'saved');
    assert.ok(!(await f.request('delete', { sessionId })).error);
    assert.equal((await f.request('retention', { sessionId })).value, 'unknown');
  },
);
test('resume without a send, sanitized MCP read and one scoped permission answer', { timeout: 8000 }, async (t) => {
  const f = await fixture(t);
  assert.equal((await f.request('open', { mode: 'resume', sessionId })).value.history[0].message.content, 'history');
  assert.deepEqual((await f.request('mcp')).value, [{ name: 'one', status: 'connected', tools: ['read'] }]);
  f.write('prompt', { text: 'hello' });
  const pair = [await f.read(), await f.read()];
  const decision = pair.find((x) => x.kind === 'permission');
  assert.equal(decision.name, 'Bash');
  f.write('decision', { decision: decision.decision, allow: true });
  const end = [await f.read(), await f.read(), await f.read()];
  assert.equal(end.find((r) => r.kind === 'result').failed, false);
});
test('a background-task follow-up streams, presents permission, and can be stopped', { timeout: 8000 }, async (t) => {
  const f = await fixture(t, 'followup');
  await f.request('open', { mode: 'resume', sessionId });
  const first = f.write('prompt', { text: 'hello' });
  const firstPackets = [await f.read(), await f.read()];
  assert.equal(firstPackets.find((r) => r.id === first).value.accepted, true);
  const allow = firstPackets.find((r) => r.kind === 'permission');
  f.write('decision', { decision: allow.decision, allow: true });
  const end = [];
  while (!end.some((r) => r.kind === 'result') || !end.some((r) => r.kind === 'response')) end.push(await f.read());
  assert.equal(end.find((r) => r.kind === 'background').count, 1);
  assert.equal(end.find((r) => r.kind === 'result').id, first);

  const task = await f.read();
  assert.equal(task.kind, 'task');
  assert.equal(task.event.status, 'completed');
  assert.deepEqual(await f.read(), { kind: 'background', count: 0 });
  const turn = await f.read();
  assert.equal(turn.kind, 'followup');
  const ask = await f.read();
  assert.equal(ask.kind, 'permission');
  assert.notEqual(ask.decision, allow.decision);
  const stream = await f.read();
  assert.equal(stream.id, turn.id);
  assert.equal(stream.event.event.type, 'message_start');
  const assistant = await f.read();
  assert.equal(assistant.id, turn.id);
  assert.equal(assistant.event.message.id, 'reply');
  assert.deepEqual((await f.request('prompt', { text: 'hello' })).value, { accepted: false });

  const interrupt = f.write('interrupt');
  const stopped = [await f.read(), await f.read(), await f.read()];
  assert.equal(stopped.find((r) => r.kind === 'response').id, interrupt);
  assert.equal(stopped.find((r) => r.kind === 'retired').decision, ask.decision);
  const result = stopped.find((r) => r.kind === 'result');
  assert.equal(result.id, turn.id);
  assert.equal(result.failed, true);
});
test('an unsolicited task result cannot settle an overlapping send', { timeout: 8000 }, async (t) => {
  const f = await fixture(t, 'race');
  await f.request('open', { mode: 'resume', sessionId });
  const submission = f.write('prompt', { text: 'hello' });
  const packets = [];
  for (let i = 0; i < 5; i++) packets.push(await f.read());
  const turn = packets.find((r) => r.kind === 'followup');
  assert.deepEqual(packets.filter((r) => r.kind === 'result').map((r) => r.id), [turn.id, submission]);
  assert.equal(packets.find((r) => r.kind === 'event').id, submission);
});
