// Real bridge framing, fake SDK, isolated HOME; never consult user CLI state.
import assert from 'node:assert/strict';
import test from 'node:test';
import { copyFile, mkdtemp, mkdir, realpath, writeFile, rm } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
const bridgeSource = fileURLToPath(new URL('../claude/bridge.mjs', import.meta.url));
const sessionId = '00000000-0000-4000-8000-000000000001';
async function fixture(t, busyInput = false, querySource) {
  const home = await realpath(await mkdtemp(join(tmpdir(), 'nimrod-claude-')));
  t.after(() => rm(home, { recursive: true, force: true }));
  const resources = join(home, 'resources/claude');
  const bridge = join(resources, 'bridge.mjs');
  const dir = join(resources, 'node_modules/@anthropic-ai/claude-agent-sdk');
  await mkdir(dir, { recursive: true });
  await copyFile(bridgeSource, bridge);
  await writeFile(join(dir, 'package.json'), '{"version":"0.3.336"}');
  await writeFile(
    join(dir, 'sdk.mjs'),
    `
    let removed=false;const id='${sessionId}';
    const entry={sessionId:id,cwd:process.cwd(),summary:'From CLI',lastModified:1};
    export async function listSessions({dir,includeWorktrees}){if(dir!==process.cwd()||includeWorktrees!==false)throw Error('unscoped');return [entry,{...entry,cwd:'/another'}];}
    export async function getSessionInfo(s,{dir}){if(dir!==process.cwd())throw Error('unscoped');return s===id&&!removed?entry:s==='foreign'?{...entry,cwd:'/another',sessionId:s}:undefined;}
    export async function deleteSession(s,{dir}){if(s!==id||dir!==process.cwd())throw Error('wrong target');removed=true;}
    export async function listSubagents(){return []}
    export async function getSessionMessages(s){return [{session_id:s,type:'user',uuid:'u',message:{content:'history'}}];}
    ${
      querySource ??
      (busyInput
        ? `
    export function query({prompt}) {
      const input = prompt[Symbol.asyncIterator]();
      let release;
      const gate = new Promise(resolve => { release = resolve; });
      return {
        initializationResult: async () => ({claude_code_version:'2.1.332'}),
        interrupt: async () => release(),
        async *[Symbol.asyncIterator]() {
          const initial = (await input.next()).value;
          yield {type:'assistant',session_id:id,user_message_uuid:initial.uuid};
          const queue = (await input.next()).value;
          const steer = (await input.next()).value;
          if (queue.priority !== 'later' || steer.priority !== 'next' || steer.message.content[1]?.source?.data !== 'Zg==')
            throw Error('wrong priorities or image block');
          await gate;
          yield {type:'assistant',session_id:id,user_message_uuids:[initial.uuid,steer.uuid]};
          yield {type:'result',session_id:id,user_message_uuids:[initial.uuid,steer.uuid],queued_turn_count:1,is_error:false};
          yield {type:'assistant',session_id:id,user_message_uuid:queue.uuid};
          yield {type:'result',session_id:id,user_message_uuid:queue.uuid,queued_turn_count:0,is_error:false};
          await input.next();
        },
        close() {},
      };
    }
    `
        : `
    export function query({options:o,prompt}){if(o.resume!==id||o.sessionId||o.permissionMode!=='default')throw Error('unexpected launch');return {initializationResult:async()=>({}),async *[Symbol.asyncIterator](){for await(const m of prompt){if(m.message.content[0].text!=='hello')throw Error('unexpected prompt');const p=await o.canUseTool('Bash',{command:'fixture'},{signal:new AbortController().signal});yield {type:'result',session_id:id,is_error:p.behavior!=='allow'};}},close(){},mcpServerStatus:async()=>[{name:'one',status:'connected',config:{secret:'omit'},tools:[{name:'read'}]}]};}
    `)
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
test('resume reports a typed missing-history outcome without launching a replacement', { timeout: 8000 }, async (t) => {
  const f = await fixture(t, false, `export function query() { throw Error('A missing session must not launch'); }`);
  const response = await f.request('open', { mode: 'resume', sessionId: 'missing' });
  assert.equal(response.code, 'history-unavailable');
  assert.match(response.error, /Exact saved session not found/);
  assert.equal((await f.request('retention', { sessionId: 'missing' })).value, 'unknown');
});
test('skill body comes only from the correlated native meta row', { timeout: 8000 }, async (t) => {
  const f = await fixture(t, false, `
    import { writeFile } from 'node:fs/promises';
    import { join } from 'node:path';
    export function query({ options, prompt }) {
      const path = join(process.cwd(), id + '.jsonl');
      const commands = [{name:'help',builtin:true}, {name:'review', aliases:['review-pr']}];
      return {
        async initializationResult() {
          await options.hooks.SessionStart[0].hooks[0]({session_id:id,transcript_path:path});
          return {commands};
        },
        supportedCommands: async () => commands,
        async *[Symbol.asyncIterator]() {
          for await (const input of prompt) {
            const content = input.message.content;
            if (content[0]?.text !== '/review-pr 7147' || content[1]?.source?.data !== 'YWJj' || content[1]?.source?.media_type !== 'image/png')
              throw new Error('Expected the literal skill and image in a single SDK input');
            const row = {sessionId:id, type:'user', parentUuid:input.uuid, isMeta:true};
            const body = 'Base directory for this skill: /fixture\\n\\nRead the diff.';
            await writeFile(path, [
              {...row, message:{content:'Unrelated meta'}},
              {...row, message:{content:body}},
              {...row, sourceToolUseID:'tool', message:{content:body+' Wrong tool'}},
              {...row, parentUuid:'another-input', message:{content:body+' Wrong input'}},
            ].map(row => JSON.stringify(row)).join('\\n') + '\\n');
            yield {type:'assistant',session_id:id,user_message_uuid:input.uuid};
            yield {type:'result',session_id:id,user_message_uuid:input.uuid,queued_turn_count:0,is_error:false};
          }
        },
        close() {},
      };
    }
  `);
  assert.ok(!(await f.request('open', {mode:'resume', sessionId})).error);
  const started = await f.request('skill', {text:'/review-pr 7147', images:[{type:'image', mimeType:'image/png', data:'YWJj'}]});
  const packets = [await f.read(), await f.read(), await f.read()];
  assert.deepEqual(packets.find(packet => packet.kind === 'skill-expansion'), {
    kind:'skill-expansion', id:started.id, prompt:'Base directory for this skill: /fixture\n\nRead the diff.',
  });
});

test('a live skill with no native transcript can disclose its CLI-identified local source', { timeout: 8000 }, async (t) => {
  const f = await fixture(t, false, `
    import { mkdir, writeFile } from 'node:fs/promises';
    export function query({ options, prompt }) {
      const commands = [{name:'help',builtin:true}, {name:'review', aliases:['review-pr']}];
      return {
        initializationResult: async () => ({commands}),
        supportedCommands: async () => commands,
        async *[Symbol.asyncIterator]() {
          await mkdir('.claude/skills/review', { recursive:true });
          await writeFile('.claude/skills/review/SKILL.md', 'Read the diff. Literal argument: $ARGUMENTS.');
          for await (const input of prompt) {
            const observed = await options.hooks.UserPromptExpansion[0].hooks[0]({
              session_id:id, expansion_type:'slash_command', command_name:'review', command_args:'7147',
              command_source:'projectSettings', prompt:'/review 7147',
            });
            if (Object.keys(observed).length) throw Error('The observer must not change the prompt');
            yield {type:'assistant',session_id:id,user_message_uuid:input.uuid};
            yield {type:'result',session_id:id,user_message_uuid:input.uuid,queued_turn_count:0,is_error:false};
          }
        },
        close() {},
      };
    }
  `);
  assert.ok(!(await f.request('open', {mode:'temporary', sessionId})).error);
  const started = await f.request('skill', {text:'/review-pr  7147'});
  const packets = [await f.read(), await f.read(), await f.read()];
  assert.deepEqual(packets.find(packet => packet.kind === 'skill-expansion'), {
    kind:'skill-expansion', id:started.id,
    prompt:'**Skill source (unexpanded)**\n\nRead the diff. Literal argument: $ARGUMENTS.',
  });
});

test('a skill with no body reports that its instruction lookup is finished', { timeout: 8000 }, async (t) => {
  const f = await fixture(t, false, `
    export function query({ prompt }) {
      const commands = [{name:'help',builtin:true}, {name:'review'}];
      return {
        initializationResult: async () => ({commands}),
        supportedCommands: async () => commands,
        async *[Symbol.asyncIterator]() {
          for await (const input of prompt) {
            yield {type:'assistant',session_id:id,user_message_uuid:input.uuid};
            yield {type:'result',session_id:id,user_message_uuid:input.uuid,queued_turn_count:0,is_error:false};
          }
        },
        close() {},
      };
    }
  `);
  assert.ok(!(await f.request('open', {mode:'temporary', sessionId})).error);
  const started = await f.request('skill', {text:'/review 7147'});
  const packets = [await f.read(), await f.read(), await f.read()];
  assert.deepEqual(packets.find(packet => packet.kind === 'skill-expansion'), {kind:'skill-expansion', id:started.id});
});

test('all three native delivery modes retain image-only and captioned content', { timeout: 8000 }, async (t) => {
  const f = await fixture(
    t,
    false,
    `
    export function query({prompt}) {
      return { initializationResult:async()=>({claude_code_version:'2.1.332'}), close(){},
        async *[Symbol.asyncIterator]() {
          for await (const m of prompt) yield {type:'assistant',session_id:m.session_id,user_message_uuid:m.uuid,
            message:{content:m.message.content},priority:m.priority};
        }
      };
    }`,
  );
  await f.request('open', { mode: 'temporary' });
  for (const [mode, priority] of [
    ['normal', undefined],
    ['steer', 'next'],
    ['followUp', 'later'],
  ]) {
    for (const text of ['', 'caption']) {
      const id = f.write('prompt', { mode, text, images: [{ type: 'image', mimeType: 'image/png', data: 'Zg==' }] });
      const frames = [await f.read(), await f.read()];
      const event = frames.find((frame) => frame.kind === 'event');
      assert.ok(frames.some((frame) => frame.id === id && !frame.error));
      assert.deepEqual(event.ids, [id]);
      assert.equal(event.event.priority, priority);
      assert.deepEqual(event.event.message.content, [
        ...(text ? [{ type: 'text', text }] : []),
        { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'Zg==' } },
      ]);
    }
  }
});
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
test(
  'open publishes its baseline before background output, subagent blocks and a post-result save error',
  { timeout: 8000 },
  async (t) => {
    const f = await fixture(
      t,
      false,
      `
    export function query({options:o,prompt}) {
      if (!o.forwardSubagentText || o.systemPrompt.append !== 'fixture guidance' || o.persistSession !== false) throw Error('wrong temporary launch');
      return {initializationResult:async()=>({}), close(){}, async *[Symbol.asyncIterator]() {
        const base = {session_id:o.sessionId, type:'assistant', message:{id:'background',content:[{type:'text',text:'report'}]}};
        yield {...base,parent_tool_use_id:'agent-call'}; yield base;
        yield {type:'result',session_id:o.sessionId,is_error:false};
        yield {type:'system',subtype:'session_writes_lost',lost:['transcript'],error_code:'EDQUOT',uuid:'warning',session_id:o.sessionId};
        await prompt[Symbol.asyncIterator]().next();
      }};
    }`,
    );
    const opened = await f.request('open', { mode: 'temporary', guidance: 'fixture guidance' });
    assert.ok(opened.value.sessionId);
    assert.equal((await f.read()).event.parent_tool_use_id, 'agent-call');
    const followup = await f.read();
    assert.equal(followup.kind, 'followup');
    assert.deepEqual((await f.read()).ids, []);
    assert.equal((await f.read()).followup, followup.id);
    assert.match((await f.read()).message, /transcript.*EDQUOT/);
  },
);
test(
  'native Claude inputs correlate merged steering and a later queued turn by SDK UUID',
  { timeout: 8000 },
  async (t) => {
    const f = await fixture(t, true);
    assert.equal((await f.request('open', { mode: 'resume', sessionId })).value.busyInput, true);
    const initial = (await f.request('prompt', { mode: 'normal', text: 'Start' })).id;
    assert.deepEqual((await f.read()).ids, [initial]);
    const queued = (await f.request('prompt', { mode: 'followUp', text: 'Same caption' })).id;
    const steered = (
      await f.request('prompt', {
        mode: 'steer',
        text: 'Same caption',
        images: [{ type: 'image', mimeType: 'image/png', data: 'Zg==' }],
      })
    ).id;
    const stop = f.write('interrupt');
    const frames = [];
    for (let i = 0; i < 5; i++) frames.push(await f.read());
    assert.ok(frames.some((frame) => frame.kind === 'response' && frame.id === stop && !frame.error));
    assert.deepEqual(
      frames.filter((frame) => frame.kind === 'event').map((frame) => frame.ids),
      [[steered], [queued]],
    );
    assert.deepEqual(
      frames.filter((frame) => frame.kind === 'result').map((frame) => frame.ids),
      [[initial, steered], [queued]],
    );
    assert.ok(frames.filter((frame) => frame.kind === 'result').every((frame) => frame.uncertain.length === 0));
  },
);
test('a background-task follow-up streams, presents permission, and can be stopped', { timeout: 8000 }, async (t) => {
  const f = await fixture(t, false, `
    export function query({options:o,prompt}) {
      const stop = new AbortController();
      const native = (type, fields) => ({type,session_id:id,...fields});
      return {
        initializationResult:async()=>({}),
        interrupt:async()=>stop.abort(),
        close(){},
        async *[Symbol.asyncIterator]() {
          const input = prompt[Symbol.asyncIterator]();
          const first = (await input.next()).value;
          yield native('system',{subtype:'background_tasks_changed',tasks:[{task_id:'task'},{ambient:true}]});
          yield native('result',{user_message_uuid:first.uuid,is_error:false});
          yield native('system',{subtype:'task_notification',task_id:'task',run_id:'run',status:'completed'});
          yield native('system',{subtype:'background_tasks_changed',tasks:[]});
          yield native('assistant',{parent_tool_use_id:'subagent',message:{id:'nested'}});
          yield native('stream_event',{event:{type:'ping'}});
          const decision = o.canUseTool('Bash',{command:'follow-up'},{signal:stop.signal});
          yield native('stream_event',{event:{type:'message_start',message:{id:'reply'}}});
          yield native('assistant',{message:{id:'reply',content:[{type:'text',text:'Task finished'}]}});
          const answer = await decision;
          yield native('result',{is_error:answer.behavior==='deny',terminal_reason:'aborted_tools'});
          await input.next();
        },
      };
    }`);
  await f.request('open', { mode: 'resume', sessionId });
  const first = f.write('prompt', { text: 'hello' });
  const initial = [await f.read(), await f.read(), await f.read()];
  assert.ok(initial.some((r) => r.kind === 'response' && r.id === first && !r.error));
  assert.equal(initial.find((r) => r.kind === 'background').count, 1);
  assert.deepEqual(initial.find((r) => r.kind === 'result').ids, [first]);

  assert.equal((await f.read()).notification.status, 'completed');
  assert.deepEqual(await f.read(), { kind: 'background', count: 0 });
  assert.equal((await f.read()).event.parent_tool_use_id, 'subagent');
  const followup = await f.read();
  assert.equal(followup.kind, 'followup');
  const ask = await f.read();
  assert.equal(ask.kind, 'permission');
  assert.equal((await f.read()).event.event.type, 'message_start');
  assert.equal((await f.read()).event.message.id, 'reply');
  assert.match((await f.request('prompt', { text: 'hello' })).error, /follow-up.*Nothing was sent/);

  const interrupt = f.write('interrupt');
  const stopped = [await f.read(), await f.read(), await f.read()];
  assert.equal(stopped.find((r) => r.kind === 'response').id, interrupt);
  assert.equal(stopped.find((r) => r.kind === 'retired').decision, ask.decision);
  const result = stopped.find((r) => r.kind === 'result');
  assert.equal(result.followup, followup.id);
  assert.equal(result.interrupted, true);
  assert.deepEqual(result.ids, []);
});
test('an unsolicited task result cannot settle an overlapping send', { timeout: 8000 }, async (t) => {
  const f = await fixture(t, false, `
    export function query({prompt}) {
      const origin = {kind:'task-notification',runId:'run'};
      const native = (type, fields) => ({type,session_id:id,...fields});
      return {
        initializationResult:async()=>({claude_code_version:'2.1.332'}),
        close(){},
        async *[Symbol.asyncIterator]() {
          for await(const m of prompt) {
            yield native('user',{origin,message:{content:'internal notice'}});
            yield native('result',{origin,is_error:false,queued_turn_count:0});
            yield native('assistant',{message:{id:'human-reply'},user_message_uuid:m.uuid});
            yield native('result',{user_message_uuid:m.uuid,is_error:false,queued_turn_count:0});
          }
        },
      };
    }`);
  await f.request('open', { mode: 'resume', sessionId });
  const submission = f.write('prompt', { text: 'hello' });
  const packets = [await f.read(), await f.read(), await f.read(), await f.read(), await f.read()];
  const followup = packets.find((r) => r.kind === 'followup');
  const results = packets.filter((r) => r.kind === 'result');
  assert.equal(results[0].followup, followup.id);
  assert.deepEqual(results.map((r) => r.ids), [[], [submission]]);
  assert.deepEqual(results.map((r) => r.uncertain), [[], []]);
  assert.deepEqual(packets.find((r) => r.kind === 'event').ids, [submission]);
});
test('startup reports applied configuration and honors only a configured permission default', { timeout: 8000 }, async (t) => {
  for (const configured of ['bypassPermissions', undefined]) {
    const f = await fixture(
      t,
      false,
      `
    export async function resolveSettings(options) {
      if ('settingSources' in options) throw Error('expected default settings sources');
      return {effective:{permissions:{defaultMode:${JSON.stringify(configured)}}}};
    }
    export function query({options:o,prompt}) {
      if ('settingSources' in o) throw Error('expected default settings sources');
      let effort = 'medium';
      const models = [{value:'default',displayName:'Default',resolvedModel:'model-a',supportedEffortLevels:['medium','high']}];
      return {initializationResult:async()=>({models,claude_code_version:'2.1.332',current_permission_mode:o.permissionMode ?? 'bypassPermissions'}),
        getSettings:async()=>({effective:{env:{SECRET:'omit'}},applied:{model:'model-a',effort}}),
        getContextUsage:async()=>({model:'model-a'}), supportedModels:async()=>models,
        applyFlagSettings:async(s)=>{effort=s.effortLevel}, close(){},
        async *[Symbol.asyncIterator]() {await prompt[Symbol.asyncIterator]().next();}};
    }`,
    );
    const { value } = await f.request('open', { mode: 'temporary' });
    assert.equal(value.model, 'model-a');
    assert.equal(value.effort, 'medium');
    assert.equal(value.permissionMode, configured ?? 'default');
    assert.ok(!JSON.stringify(value).includes('omit'));
    assert.equal((await f.request('effort', { value: 'high' })).value, 'high');
  }
});
