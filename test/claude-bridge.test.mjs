// Real bridge framing, fake SDK, isolated HOME; never consult user CLI state.
import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
const bridge = fileURLToPath(new URL('../claude/bridge.mjs', import.meta.url));
const sessionId = '00000000-0000-4000-8000-000000000001';
async function fixture(t) {
  const home = await mkdtemp(join(tmpdir(), 'nimrod-claude-'));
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
    export function query({options:o,prompt}){if(o.resume!==id||o.sessionId||o.permissionMode!=='default')throw Error('unexpected launch');return {initializationResult:async()=>({}),async *[Symbol.asyncIterator](){for await(const m of prompt){if(m.message.content[0].text!=='hello')throw Error('unexpected prompt');const p=await o.canUseTool('Bash',{command:'fixture'},{signal:new AbortController().signal});yield {type:'result',session_id:id,is_error:p.behavior!=='allow'};}},close(){},mcpServerStatus:async()=>[{name:'one',status:'connected',config:{secret:'omit'},tools:[{name:'read'}]}]};}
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
