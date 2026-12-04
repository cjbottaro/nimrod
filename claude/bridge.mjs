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
  active,
  followup,
  identity,
  opened = false,
  closed = false;
const input = [],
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
function startFollowup() {
  if (followup) return followup;
  followup = `claude-followup:${randomUUID()}`;
  send({ kind: 'followup', id: followup });
  return followup;
}
function canUseTool(name, input, { signal, agentID }) {
  if (closed || signal.aborted) return Promise.resolve({ behavior: 'deny', message: 'Request retired' });
  // The control callback can arrive before stdout's first assistant frame.
  if (!active && !agentID) startFollowup();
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
async function pump() {
  try {
    for await (const event of query) {
      if (closed || event.parent_tool_use_id) continue;
      if (event.session_id && event.session_id !== identity) throw new Error('Claude returned another session ID');
      if (event.type === 'system' && event.subtype === 'init')
        send({ kind: 'model', model: event.model, mode: event.permissionMode });
      if (event.type === 'system' && event.subtype === 'commands_changed')
        send({ kind: 'skills', skills: skills(event.commands) });
      if (event.type === 'system' && event.subtype === 'background_tasks_changed')
        send({ kind: 'background', count: event.tasks.filter((task) => !task.ambient).length });
      if (event.type === 'system' && event.subtype === 'task_notification' && !event.skip_transcript && !event.ambient)
        send({ kind: 'task', event });

      const fromTask = event.origin?.kind === 'task-notification';
      const answersSubmission = active &&
        (event.user_message_uuid === active.uuid || event.user_message_uuids?.includes(active.uuid));
      if (event.type === 'result') {
        // A task delivery can win the race with a local Send. Only settle the
        // pending submission with that result if Claude says it consumed it.
        if (fromTask && !answersSubmission) startFollowup();
        const id = followup ?? active?.id;
        if (!id) continue;
        const submission = followup && answersSubmission ? active.id : undefined;
        if (!followup || submission) active = undefined;
        followup = undefined;
        send({
          kind: 'result',
          id,
          submission,
          cost: event.total_cost_usd,
          failed: event.is_error,
          message: event.errors?.join('\n') || (event.is_error ? event.result : undefined),
        });
      } else if (event.type === 'user' && fromTask && !event.isReplay) {
        // This is a CLI-delivered notification, never a new message from the user.
        if (!answersSubmission) startFollowup();
      } else if (event.type === 'assistant' || (event.type === 'stream_event' && event.event?.type !== 'ping')) {
        send({ kind: 'event', id: followup ?? active?.id ?? startFollowup(), event });
      } else if (event.type === 'user' && !event.isReplay && (followup || active)) {
        send({ kind: 'event', id: followup ?? active.id, event });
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
      void pump();
      return { sessionId: identity, title, history, skills: skills(init.commands) };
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
      if (active || followup) await query.interrupt();
      return;
    case 'skill':
    case 'prompt': {
      if (r.method === 'skill') {
        const name = r.text.trim().split(/\s/)[0].slice(1);
        if (!skills(await query.supportedCommands()).some((s) => s.name === name))
          throw new Error('Claude Code no longer advertises that skill. Nothing was sent.');
      }
      if (followup) return { accepted: false };
      if (!query || active) throw new Error('Session is not idle');
      active = { id: r.id, uuid: randomUUID() };
      const content = [
        ...(r.text ? [{ type: 'text', text: r.text }] : []),
        ...(r.images ?? []).map((i) => ({
          type: 'image',
          source: { type: 'base64', media_type: i.mimeType, data: i.data },
        })),
      ];
      input.push({
        type: 'user',
        uuid: active.uuid,
        origin: { kind: 'human' },
        session_id: identity,
        parent_tool_use_id: null,
        message: { role: 'user', content },
      });
      wake?.();
      return { accepted: true };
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
