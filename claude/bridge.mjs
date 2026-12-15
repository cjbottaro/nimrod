// An idle bridge may inspect the SDK catalog. Only `open` creates a CLI query.
import { createInterface } from 'node:readline';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
const [, , cli, cwd] = process.argv;
const sdkDir = new URL('./node_modules/@anthropic-ai/claude-agent-sdk/', import.meta.url);
const send = (record) => process.stdout.write(JSON.stringify(record) + '\n');
const sdk = (async () => {
  const [major, minor] = process.versions.node.split('.').map(Number);
  if (major < 18 || (major === 18 && minor < 14))
    throw new Error('Install Node 18.14 or newer for the Claude Agent SDK');
  if (JSON.parse(await readFile(new URL('package.json', sdkDir), 'utf8')).version !== '0.3.336')
    throw new Error('Unexpected bundled Claude Agent SDK version');
  return import(new URL('sdk.mjs', sdkDir));
})();
void sdk.catch(() => {}); // reported by the requesting operation
let query,
  wake,
  exclusive,
  followup,
  pumping = false,
  stopEpoch = 0,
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
  for (const answer of decisions.values()) answer();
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
function decision(packet, signal, settle) {
  if (closed || signal.aborted) return Promise.resolve(settle({}));
  const decision = randomUUID();
  return new Promise((resolve) => {
    const answer = (reply = {}) => {
      if (!decisions.delete(decision)) return;
      signal.removeEventListener('abort', abort);
      send({ kind: 'retired', decision });
      resolve(settle(reply));
    };
    const abort = () => answer();
    decisions.set(decision, answer);
    signal.addEventListener('abort', abort, { once: true });
    send({ ...packet, decision });
  });
}
function startFollowup() {
  if (followup) return;
  followup = { id: `claude-followup:${randomUUID()}`, keys: new Set() };
  send({ kind: 'followup', id: followup.id });
}
function canUseTool(name, input, options) {
  const { signal, title, description, decisionReason, blockedPath, suggestions } = options;
  // A top-level decision can precede the first assistant frame. Don't infer
  // a follow-up from a subagent callback or from a pending ordinary input.
  if (pumping && !closed && !signal.aborted && !options.agentID && !pending.size) startFollowup();
  // Never filter a suggested rule set into a broader or different grant. Only offer the entire session-only set.
  const rules =
    !options.suppressAlwaysAllowRule &&
    suggestions?.length &&
    suggestions.every((s) => s.destination === 'session' && s.type === 'addRules' && s.behavior === 'allow')
      ? suggestions
      : undefined;
  return decision(
    {
      kind: 'permission',
      name,
      input,
      rules,
      description: [title, description, decisionReason, blockedPath].filter(Boolean).join('\n'),
    },
    signal,
    (reply) =>
      reply.allow === true
        ? {
            behavior: 'allow',
            updatedInput: name === 'AskUserQuestion' ? { ...input, answers: reply.answers } : input,
            ...(rules && reply.useRules === true ? { updatedPermissions: rules } : {}),
          }
        : { behavior: 'deny', message: 'Permission not granted' },
  );
}
function onElicitation(request, { signal }) {
  return decision({ kind: 'elicitation', request }, signal, (reply) =>
    reply.action === 'accept'
      ? { action: 'accept', ...(request.mode === 'url' ? {} : { content: reply.content }) }
      : { action: reply.action === 'decline' ? 'decline' : 'cancel' },
  );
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
    .map(({ name, description, argumentHint, aliases }) => ({
      name,
      description,
      input: argumentHint ? { hint: argumentHint } : undefined,
      aliases: aliases?.filter(
        (a) =>
          /^[\w][\w.:-]*$/.test(a) &&
          !reserved.has(a) &&
          !['context', 'usage'].includes(a) &&
          !rows.some((row) => row.name === a) &&
          rows.filter((row) => row.aliases?.includes(a)).length === 1,
      ),
    }));
}
function supportsBusyInput(version) {
  const v = /^(\d+)\.(\d+)\.(\d+)$/.exec(version ?? '');
  return !!v && (+v[1] > 2 || (+v[1] === 2 && (+v[2] > 1 || (+v[2] === 1 && +v[3] >= 296))));
}
function models(rows = []) {
  return rows.map(({ value, displayName, resolvedModel, supportedEffortLevels }) => ({
    value,
    label: displayName,
    resolvedModel,
    levels: supportedEffortLevels,
  }));
}
// get_settings is undeclared in the pinned SDK types. Return only the applied values: the full report can hold secrets.
async function applied() {
  try {
    const { model, effort } = (await query.getSettings()).applied;
    return { model, effort };
  } catch {
    return {};
  }
}
// Omitting permissionMode lets the CLI apply the user's configured default and its own policy checks.
// Without a configured default, keep manual approvals rather than the CLI's implicit auto mode.
async function launchMode(api) {
  try {
    const { effective } = await api.resolveSettings({ cwd });
    if (effective.permissions?.defaultMode) return {};
  } catch {
    /* Unreadable settings never widen permissions. */
  }
  return { permissionMode: 'default' };
}
function supportsModeReadback(version) {
  const [major, minor, patch] = String(version).split('.').map(Number);
  return major > 2 || (major === 2 && (minor > 1 || (minor === 1 && patch >= 332)));
}
function correlations(event) {
  const keys = Array.isArray(event.user_message_uuids) ? event.user_message_uuids.slice(0, 64) : [];
  if (event.user_message_uuid) keys.push(event.user_message_uuid);
  return [...new Set(keys)].filter((key) => pending.has(key) || unconfirmed.has(key));
}
async function pump() {
  pumping = true;
  try {
    for await (const event of query) {
      if (closed) continue;
      if (event.session_id && event.session_id !== identity) throw new Error('Claude returned another session ID');
      if (event.type === 'system' && event.subtype === 'init')
        send({ kind: 'model', model: event.model, mode: event.permissionMode, effort: event.effort });
      if (event.type === 'system' && event.subtype === 'commands_changed')
        send({ kind: 'skills', skills: skills(event.commands) });
      if (event.type === 'system' && event.subtype === 'status')
        send({ kind: 'status', status: event.status, mode: event.permissionMode });
      if (event.type === 'system' && event.subtype === 'background_tasks_changed' && Array.isArray(event.tasks))
        send({ kind: 'background', count: event.tasks.filter((task) => !task.ambient).length });
      if (event.type === 'system' && ['task_started', 'task_notification'].includes(event.subtype) && event.task_id && !event.ambient)
        send({
          kind: 'task',
          id: event.task_id,
          active: event.subtype === 'task_started',
          description: event.description,
          notification: event.subtype === 'task_notification' && !event.skip_transcript ? event : undefined,
        });
      if (event.type === 'system' && event.subtype === 'session_writes_lost')
        send({
          kind: 'notice',
          id: event.uuid,
          message: `Claude could not save ${event.lost.join(', ')} (${event.error_code}). Saved history may be incomplete.`,
        });
      if (
        event.type === 'system' &&
        event.subtype === 'informational' &&
        (event.level === 'warning' || event.prevent_continuation) &&
        event.content
      )
        send({ kind: 'notice', id: event.uuid, message: event.content });
      if (event.parent_tool_use_id) {
        if (['stream_event', 'assistant', 'user'].includes(event.type)) send({ kind: 'event', ids: [], event });
        continue;
      }
      if (event.type === 'result' && event.startup_failure_reason)
        throw new Error([event.startup_failure_reason, ...(event.errors ?? [])].join(': '));
      if (event.type === 'rate_limit_event') {
        const info = event.rate_limit_info;
        if (['five_hour', 'seven_day'].includes(info?.rateLimitType) &&
            typeof info.utilization === 'number' && Number.isFinite(info.utilization) &&
            info.utilization >= 0 && info.utilization <= 1) {
          send({ kind: 'quota', window: info.rateLimitType === 'five_hour' ? '5h' : '7d',
            used: info.utilization * 100, reset: typeof info.resetsAt === 'number' ? info.resetsAt * 1000 : undefined });
        }
        continue;
      }
      if (event.type === 'stream_event' && event.event?.type === 'ping') continue;
      const keys = correlations(event);
      const assistantOutput = event.type === 'assistant' || event.type === 'stream_event';
      const taskInput = event.type === 'user' && !event.isReplay && event.origin?.kind === 'task-notification';
      if ((event.origin?.kind === 'task-notification' && (taskInput || assistantOutput || event.type === 'result')) ||
          (assistantOutput && !pending.size && !keys.length)) startFollowup();
      const consumed = followup?.keys ?? turn;
      if (event.type === 'result') {
        const followupId = followup?.id;
        followup = undefined;
        for (const key of keys) consumed.add(key);
        const ids = [...consumed].map((key) => pending.get(key) ?? unconfirmed.get(key)).filter(Boolean);
        for (const key of consumed) {
          pending.delete(key);
          unconfirmed.delete(key);
          turn.delete(key);
        }
        const uncertain = [];
        if (exclusive && ids.includes(exclusive.id)) exclusive = undefined;
        // A task-origin result is not evidence about input from a racing Send.
        if (!followupId && (event.queued_turn_count === 0 || (!busyInput && event.queued_turn_count === undefined))) {
          exclusive = undefined;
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
          kind: 'result',
          followup: followupId,
          ids,
          uncertain,
          retired,
          cost: event.total_cost_usd,
          failed: event.is_error,
          interrupted: ['aborted_streaming', 'aborted_tools'].includes(event.terminal_reason),
          message: event.errors?.join('\n') || (event.is_error ? event.result : undefined),
        });
      } else if (['stream_event', 'assistant', 'user'].includes(event.type)) {
        const ids = [];
        for (const key of keys) {
          if (!consumed.has(key)) ids.push(pending.get(key) ?? unconfirmed.get(key));
          consumed.add(key);
        }
        if (taskInput) continue; // Internal notification input is not a user transcript turn.
        if (
          event.type === 'user' &&
          event.isReplay &&
          pending.has(event.uuid) &&
          !ids.includes(pending.get(event.uuid))
        )
          ids.push(pending.get(event.uuid));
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
        // SDK history orders each conversation independently. Group each child's replay after its parent call,
        // rather than assigning invented timestamps to messages across agents.
        const nested = new Map(),
          other = [];
        const warn = (error) =>
          send({
            kind: 'notice',
            id: 'subagent-history',
            message: `Subagent history could not be loaded completely: ${error}`,
          });
        for (const agent of await api.listSubagents(identity, project).catch((error) => {
          warn(error);
          return [];
        })) {
          const rows = await api.getSubagentMessages(identity, agent, project).catch((error) => {
            warn(error);
            return [];
          });
          for (const row of rows) {
            if (row.session_id !== identity) throw new Error('Subagent history identity mismatch');
            const parent = row.parent_tool_use_id;
            if (parent && !nested.has(parent)) nested.set(parent, []);
            (parent ? nested.get(parent) : other).push({ ...row, historyAgent: agent });
          }
        }
        const merged = [];
        function append(row) {
          merged.push(row);
          if (!Array.isArray(row.message?.content)) return;
          for (const block of row.message.content) {
            if (block.type !== 'tool_use') continue;
            const children = nested.get(block.id);
            if (children) {
              nested.delete(block.id);
              children.forEach(append);
            }
          }
        }
        history.forEach(append);
        other.forEach(append);
        for (const [key, rows] of nested) {
          nested.delete(key);
          rows.forEach(append);
        }
        history = merged;
      }
      const permission = await launchMode(api);
      if (closed) throw new Error('Connection retired');
      query = api.query({
        prompt: prompts(),
        options: {
          cwd,
          pathToClaudeCodeExecutable: cli,
          persistSession: r.mode !== 'temporary',
          ...(r.mode === 'resume' ? { resume: identity } : { sessionId: identity, title }),
          includePartialMessages: true,
          forwardSubagentText: true,
          extraArgs: { 'replay-user-messages': null },
          ...permission,
          systemPrompt: {
            type: 'preset',
            preset: 'claude_code',
            ...(r.mode !== 'resume' && r.guidance ? { append: r.guidance } : {}),
          },
          canUseTool,
          onElicitation,
        },
      });
      const init = await query.initializationResult();
      busyInput = supportsBusyInput(init.claude_code_version);
      const { model, effort } = await applied();
      // Start pumping only after the open response has been written (history baseline first).
      return {
        sessionId: identity,
        title,
        history,
        skills: skills(init.commands),
        models: models(init.models),
        model,
        effort,
        permissionMode: init.current_permission_mode,
        modesConfirmed: supportsModeReadback(init.claude_code_version),
        busyInput,
      };
    }
    case 'rename':
      await saved(identity);
      await api.renameSession(identity, r.title, project);
      return (await saved(identity)).customTitle;
    case 'usage': {
      const v = await query.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET({ skipBehaviors: true });
      return { cost: v.session.total_cost_usd, subscription: v.subscription_type, rateLimits: v.rate_limits };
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
      if (!(await query.mcpServerStatus()).some((row) => row.name === r.name && row.status === 'failed'))
        throw new Error('Server is no longer failed. Nothing was reconnected.');
      await query.reconnectMcpServer(r.name);
      return;
    case 'mode': {
      const v = await query.setPermissionMode(r.value);
      return v?.mode ?? null;
    }
    case 'models':
      return models(await query.supportedModels());
    case 'model': {
      await query.setModel(r.value);
      const { effort } = await applied();
      try {
        return { model: (await query.getContextUsage({ detail: 'summary' })).model, effort };
      } catch {
        return {};
      }
    }
    case 'effort': {
      const usage = await query.getContextUsage({ detail: 'summary' });
      const model = (await query.supportedModels()).find(
        (m) => m.value === usage.model || (m.resolvedModel && m.resolvedModel === usage.model),
      );
      if (!model?.supportedEffortLevels?.includes(r.value))
        throw new Error('The current model no longer advertises that effort level. Nothing was changed.');
      await query.applyFlagSettings({ effortLevel: r.value });
      return (await applied()).effort ?? null;
    }
    case 'decision':
      if (!decisions.has(r.decision)) throw new Error('Decision is no longer pending');
      decisions.get(r.decision)(r);
      return;
    case 'interrupt': {
      stopEpoch++;
      const receipt = await query.interrupt();
      return receipt?.still_queued?.map((key) => pending.get(key) ?? unconfirmed.get(key)).filter(Boolean);
    }
    case 'skill':
    case 'prompt': {
      if (r.method === 'skill') {
        const epoch = stopEpoch;
        const name = r.text.trim().split(/\s/)[0].slice(1);
        if (!skills(await query.supportedCommands()).some((s) => s.name === name || s.aliases?.includes(name)))
          throw new Error('Claude Code no longer advertises that skill. Nothing was sent.');
        if (epoch !== stopEpoch || closed) throw new Error('Skill was stopped before dispatch. Nothing was sent.');
      }
      const skill = r.method === 'skill';
      const mode = r.mode ?? 'normal';
      if (!['normal', 'steer', 'followUp'].includes(mode)) throw new Error('Unsupported Claude delivery mode');
      if (followup && (skill || !busyInput || mode === 'normal'))
        throw new Error('Claude Code started a follow-up. Nothing was sent.');
      if (!query || exclusive || (skill && pending.size) || (!busyInput && mode !== 'normal'))
        throw new Error('Claude Code cannot accept this message right now');
      if (pending.size >= 8) throw new Error('Too many pending Claude messages');
      const uuid = randomUUID();
      if (skill || !busyInput) exclusive = { id: r.id, uuid };
      pending.set(uuid, r.id);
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
    (value) => {
      send({ kind: 'response', id: r.id, value });
      if (r.method === 'open') void pump();
    },
    (error) => send({ kind: 'response', id: r.id, error: String(error) }),
  );
});
