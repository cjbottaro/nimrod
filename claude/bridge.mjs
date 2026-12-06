// An idle bridge may inspect the SDK catalog. Only `open` creates a CLI query.
import { createInterface } from 'node:readline';
import { randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { readFile } from 'node:fs/promises';
const [, , cli, cwd] = process.argv;
const sdkDir = join(homedir(), '.local/share/nimrod/claude-sdk/node_modules/@anthropic-ai/claude-agent-sdk');
const send = (record) => process.stdout.write(JSON.stringify(record) + '\n');
const sdk = (async () => {
  if (JSON.parse(await readFile(join(sdkDir, 'package.json'), 'utf8')).version !== '0.3.336')
    throw new Error('Install Claude Agent SDK version 0.3.336');
  return import(pathToFileURL(join(sdkDir, 'sdk.mjs')));
})();
void sdk.catch(() => {}); // reported by the requesting operation
let query,
  wake,
  exclusive,
  busyInput = false,
  identity,
  opened = false,
  closed = false;
const input = [],
  pending = new Map(),
  unconfirmed = new Map(),
  turn = new Set(),
  decisions = new Map(),
  project = { dir: cwd };
async function* prompts() {
  while (!closed) {
    if (!input.length)
      await new Promise((resolve) => {
        wake = resolve;
      });
    if (!closed && input.length) yield input.shift();
  }
}
function close() {
  if (closed) return;
  closed = true;
  wake?.();
  for (const answer of decisions.values()) answer(false);
  query?.close();
  send({ kind: 'stopped' });
}
async function exact(id) {
  const info = await (await sdk).getSessionInfo(id, project);
  if (info && (info.cwd !== cwd || info.sessionId !== id)) throw new Error('Session identity or project did not match');
  return info;
}
async function saved(id) {
  const info = await exact(id);
  if (!info) throw new Error('Exact saved session not found in this project');
  return info;
}
function canUseTool(name, input, { signal }) {
  if (closed || signal.aborted) return Promise.resolve({ behavior: 'deny', message: 'Request retired' });
  const decision = randomUUID();
  return new Promise((resolve) => {
    const answer = (allow, answers) => {
      if (!decisions.delete(decision)) return;
      signal.removeEventListener('abort', abort);
      send({ kind: 'retired', decision });
      resolve(
        allow
          ? { behavior: 'allow', updatedInput: name === 'AskUserQuestion' ? { ...input, answers } : input }
          : { behavior: 'deny', message: 'Permission not granted' },
      );
    };
    const abort = () => answer(false);
    decisions.set(decision, answer);
    signal.addEventListener('abort', abort, { once: true });
    send({ kind: 'permission', decision, name, input });
  });
}
// Only identify custom invocations when the CLI distinguishes built-ins.
function skills(rows = []) {
  if (!rows.some((c) => c.builtin === true)) return [];
  const reserved = new Set(rows.filter((c) => c.builtin).flatMap((c) => [c.name, ...(c.aliases ?? [])]));
  return rows
    .filter(
      (c) =>
        !c.builtin &&
        !reserved.has(c.name) &&
        !['context', 'usage'].includes(c.name) &&
        /^[a-zA-Z0-9_][a-zA-Z0-9_.:-]*$/.test(c.name) &&
        rows.filter((other) => other.name === c.name).length === 1,
    )
    .map(({ name, description }) => ({ name, description }));
}
function supportsBusyInput(version) {
  const v = /^(\d+)\.(\d+)\.(\d+)$/.exec(version ?? '');
  return !!v && (+v[1] > 2 || +v[1] === 2 && (+v[2] > 1 || +v[2] === 1 && +v[3] >= 296));
}
function correlations(event) {
  const keys = Array.isArray(event.user_message_uuids) ? event.user_message_uuids.slice(0, 64) : [];
  if (event.user_message_uuid) keys.push(event.user_message_uuid);
  return [...new Set(keys)].filter((key) => pending.has(key) || unconfirmed.has(key));
}
async function pump() {
  try {
    for await (const event of query) {
      if (closed || event.parent_tool_use_id) continue;
      if (event.session_id && event.session_id !== identity) throw new Error('Claude returned another session ID');
      if (event.type === 'system' && event.subtype === 'init')
        send({ kind: 'model', model: event.model, mode: event.permissionMode });
      if (event.type === 'system' && event.subtype === 'commands_changed')
        send({ kind: 'skills', skills: skills(event.commands) });
      if (!exclusive && !pending.size && !unconfirmed.size && !turn.size) continue;
      const keys = correlations(event);
      if (event.type === 'result') {
        for (const key of keys) turn.add(key);
        const ids = [...turn].map((key) => pending.get(key) ?? unconfirmed.get(key)).filter(Boolean);
        for (const key of turn) { pending.delete(key); unconfirmed.delete(key); }
        turn.clear();
        const exclusiveMatched = event.user_message_uuid === exclusive?.uuid
          || Array.isArray(event.user_message_uuids) && event.user_message_uuids.includes(exclusive?.uuid);
        if (exclusive && (exclusiveMatched || !busyInput || !ids.length && !event.user_message_uuid && !event.user_message_uuids?.length)) {
          ids.push(exclusive.id);
          exclusive = undefined;
        }
        const uncertain = [];
        if (event.queued_turn_count === 0) {
          // Zero is queue evidence, not proof of delivery or rejection for any ID.
          // Keep recent UUIDs for late attribution if input crossed the result.
          for (const [key, id] of pending) {
            uncertain.push(id);
            unconfirmed.set(key, id);
          }
          pending.clear();
        }
        const retired = [];
        while (unconfirmed.size > 8) {
          const key = unconfirmed.keys().next().value;
          retired.push(unconfirmed.get(key));
          unconfirmed.delete(key);
        }
        send({
          kind: 'result', ids, uncertain, retired,
          cost: event.total_cost_usd,
          failed: event.is_error,
          message: event.errors?.join('\n') || (event.is_error ? event.result : undefined),
        });
      } else if (['stream_event', 'assistant', 'user'].includes(event.type)) {
        const ids = [];
        for (const key of keys) {
          if (!turn.has(key)) ids.push(pending.get(key) ?? unconfirmed.get(key));
          turn.add(key);
        }
        send({ kind: 'event', ids, event });
      }
    }
    if (!closed) throw new Error('Claude Code ended the session');
  } catch (error) {
    if (!closed) send({ kind: 'fatal', message: String(error) });
    close();
  }
}
async function dispatch(r) {
  const api = await sdk;
  if (closed) throw new Error('Connection retired');
  switch (r.method) {
    case 'list':
      return (await api.listSessions({ ...project, includeWorktrees: false }))
        .filter((s) => s.cwd === cwd)
        .map(({ sessionId, customTitle, summary, lastModified }) => ({
          sessionId,
          title: customTitle || summary,
          lastModified,
        }));
    case 'retention':
      return (await exact(r.sessionId)) ? 'saved' : 'unknown';
    case 'delete':
      if (opened) throw new Error('Deletion requires a separate catalog connection');
      await saved(r.sessionId);
      await api.deleteSession(r.sessionId, project);
      return;
    case 'open': {
      if (opened) throw new Error('Connection already used');
      opened = true;
      identity = r.sessionId ?? randomUUID();
      let history = [],
        title = r.title;
      if (r.mode === 'resume') {
        const info = await saved(identity);
        title = info.customTitle || info.summary;
        history = await api.getSessionMessages(identity, project);
        if (history.some((m) => m.session_id !== identity)) throw new Error('History identity mismatch');
      }
      if (closed) throw new Error('Connection retired');
      query = api.query({
        prompt: prompts(),
        options: {
          cwd,
          pathToClaudeCodeExecutable: cli,
          persistSession: r.mode !== 'temporary',
          ...(r.mode === 'resume' ? { resume: identity } : { sessionId: identity, title }),
          includePartialMessages: true,
          permissionMode: 'default',
          systemPrompt: { type: 'preset', preset: 'claude_code' },
          settingSources: ['user'],
          canUseTool,
        },
      });
      const init = await query.initializationResult();
      busyInput = supportsBusyInput(init.claude_code_version);
      void pump();
      return { sessionId: identity, title, history, skills: skills(init.commands), busyInput };
    }
    case 'rename':
      await saved(identity);
      await api.renameSession(identity, r.title, project);
      return (await saved(identity)).customTitle;
    case 'usage': {
      const v = await query.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET({ skipBehaviors: true });
      return { cost: v.session.total_cost_usd, subscription: v.subscription_type };
    }
    case 'context': {
      const v = await query.getContextUsage({ detail: 'summary' });
      return { model: v.model, tokens: v.totalTokens, limit: v.rawMaxTokens, percentage: v.percentage };
    }
    case 'mcp':
      return (await query.mcpServerStatus()).map(({ name, status, error, source, tools }) => ({
        name,
        status,
        error,
        source,
        tools: tools?.map((t) => t.name),
      }));
    case 'reconnect':
      await query.reconnectMcpServer(r.name);
      return;
    case 'mode': {
      const v = await query.setPermissionMode(r.value);
      if (!v?.mode) throw new Error('Claude Code did not confirm the permission mode');
      return v.mode;
    }
    case 'models':
      return (await query.supportedModels()).map(({ value, displayName }) => ({ value, label: displayName }));
    case 'model':
      await query.setModel(r.value);
      return r.value;
    case 'decision':
      decisions.get(r.decision)?.(r.allow === true, r.answers);
      return;
    case 'interrupt':
      if (exclusive || pending.size || turn.size || unconfirmed.size) await query.interrupt();
      return;
    case 'skill':
    case 'prompt': {
      if (r.method === 'skill') {
        const name = r.text.trim().split(/\s/)[0].slice(1);
        if (!skills(await query.supportedCommands()).some((s) => s.name === name))
          throw new Error('Claude Code no longer advertises that skill. Nothing was sent.');
      }
      const skill = r.method === 'skill';
      const mode = r.mode ?? 'normal';
      if (!['normal', 'steer', 'followUp'].includes(mode)) throw new Error('Unsupported Claude delivery mode');
      if (!query || exclusive || (skill && pending.size) || (!busyInput && mode !== 'normal'))
        throw new Error('Claude Code cannot accept this message right now');
      if (pending.size >= 8) throw new Error('Too many pending Claude messages');
      const uuid = randomUUID();
      if (skill || !busyInput) exclusive = { id: r.id, uuid };
      else pending.set(uuid, r.id);
      const content = [
        ...(r.text ? [{ type: 'text', text: r.text }] : []),
        ...(r.images ?? []).map((i) => ({
          type: 'image',
          source: { type: 'base64', media_type: i.mimeType, data: i.data },
        })),
      ];
      input.push({
        type: 'user',
        uuid,
        ...(busyInput && mode !== 'normal' ? { priority: mode === 'followUp' ? 'later' : 'next' } : {}),
        origin: { kind: 'human' },
        session_id: identity,
        parent_tool_use_id: null,
        message: { role: 'user', content },
      });
      wake?.();
      return;
    }
    default:
      throw new Error('Unsupported Claude SDK operation');
  }
}
const reader = createInterface({ input: process.stdin, crlfDelay: Infinity });
reader.on('close', close);
reader.on('line', (line) => {
  let r;
  try {
    r = JSON.parse(line);
  } catch {
    close();
    return;
  }
  void dispatch(r).then(
    (value) => send({ kind: 'response', id: r.id, value }),
    (error) => send({ kind: 'response', id: r.id, error: String(error) }),
  );
});
