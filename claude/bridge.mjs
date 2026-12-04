// One query and one input stream per temporary session. EOF is native-owned shutdown.
import { createInterface } from 'node:readline';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { readFile } from 'node:fs/promises';
const [, , cli, cwd] = process.argv;
const sdkDir = join(homedir(), '.local/share/nimrod/claude-sdk/node_modules/@anthropic-ai/claude-agent-sdk');
const send = record => process.stdout.write(JSON.stringify(record) + '\n');
let query, wake, active, closed = false, ready = false;
const input = [];
async function* prompts() {
  while (!closed) {
    if (!input.length) await new Promise(resolve => { wake = resolve; });
    if (!closed && input.length) yield input.shift();
  }
}
function close() { closed = true; wake?.(); query?.close(); }
const reader = createInterface({ input: process.stdin, crlfDelay: Infinity });
reader.on('close', close);
reader.on('line', line => {
  try {
    const request = JSON.parse(line);
    if (request.method === 'interrupt') {
      if (active) void query.interrupt().catch(error => send({ kind: 'notice', message: String(error) }));
      return;
    }
    if (!ready || active || request.method !== 'prompt') throw new Error('Claude Code is not ready for a prompt');
    active = request.id;
    input.push({ type: 'user', session_id: '', parent_tool_use_id: null, message: { role: 'user', content: request.text } });
    wake?.();
  } catch (error) { send({ kind: 'fatal', message: String(error) }); close(); }
});
try {
  if (JSON.parse(await readFile(join(sdkDir, 'package.json'), 'utf8')).version !== '0.3.336') throw new Error('Install Claude Agent SDK version 0.3.336');
  const sdk = await import(pathToFileURL(join(sdkDir, 'sdk.mjs')));
  if (!closed) {
    query = sdk.query({ prompt: prompts(), options: { cwd, pathToClaudeCodeExecutable: cli,
      persistSession: false, includePartialMessages: true, permissionMode: 'default',
      settingSources: [], strictMcpConfig: true, tools: ['Read', 'Grep', 'Glob'],
      canUseTool: async () => ({ behavior: 'deny', message: 'Interactive permissions are not available in this integration' }),
    } });
    await query.initializationResult(); ready = true; send({ kind: 'ready' });
    for await (const event of query) {
      if (!active || event.parent_tool_use_id) continue;
      if (event.type === 'result') {
        send({ kind: 'result', id: active, failed: event.is_error, message: event.errors?.join('\n') || (event.is_error ? event.result : undefined) }); active = undefined;
      } else if (['stream_event', 'assistant', 'user'].includes(event.type)) send({ kind: 'event', id: active, event });
    }
    if (!closed) throw new Error('Claude Code ended the session');
  }
} catch (error) { if (!closed) send({ kind: 'fatal', message: String(error) }); }
finally { close(); reader.close(); send({ kind: 'stopped' }); }
