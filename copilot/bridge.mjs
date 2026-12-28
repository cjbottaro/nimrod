import { createInterface } from 'node:readline';
import { isAbsolute } from 'node:path';
import { createCopilotConfiguration } from './configuration.mjs';
import { completeCommandEffect } from './command-effects.mjs';
import { applyConfigCommand, configCommand } from './config-command.mjs';
import { validPermissionDecision } from './permissions.mjs';
import { copilotDiagnosticMetadata } from './diagnostics.mjs';

const [cli, cwd] = process.argv.slice(2);
if (!cli || !isAbsolute(cli) || !cwd || !isAbsolute(cwd)) throw new Error('An absolute user-installed Copilot executable and project are required.');
const [major, minor] = process.versions.node.split('.').map(Number);
if (!(major === 20 && minor >= 19 || major === 22 && minor >= 12 || major > 22)) throw new Error('Copilot SDK requires Node 20.19+ (20.x) or 22.12+.');
const { CopilotClient, RuntimeConnection } = await import('@microsoft/copilot-sdk');
const client = new CopilotClient({
  runtime: RuntimeConnection.forSpawnedStdio({ path: cli, workingDirectory: cwd }),
  github: { useLoggedInUser: true }, mode: 'coding-agent',
  clientInfo: { applicationName: 'Nimrod', integrationName: 'nimrod-copilot-sdk' },
});
const configuration = createCopilotConfiguration(client, observeDiagnostic);
let diagnosticsEnabled = false;
function observeDiagnostic(event, metadata) {
  if (!diagnosticsEnabled) return;
  try {
    const data = copilotDiagnosticMetadata(event, metadata);
    if (data !== undefined) send({ kind: 'diagnostic', event, data });
  } catch { /* Optional metadata capture never changes the SDK operation. */ }
}
let session, pendingConnection, connecting = false, closing = false, initialized = false;
let sessionReady = false;
let checkingHealth = false;
let replaying = false, buffered = [];
let commandRefresh;
let usageRead;
let quotaRead = false, quotaQueued = false, quotaUnsupported = false;
let quotaTimer, quotaLastStart = -Infinity;
const quotaIntervalMs = 60_000;

// The pinned SDK exposes this server-scoped experimental API. Use only the
// runtime's current account, never pass credentials or return raw account data.
function refreshQuota() {
  if (!sessionReady || closing || quotaUnsupported) return;
  quotaQueued = true;
  if (quotaRead || quotaTimer !== undefined) return;
  const delay = quotaIntervalMs - (performance.now() - quotaLastStart);
  if (delay > 0) {
    quotaTimer = setTimeout(() => { quotaTimer = undefined; refreshQuota(); }, delay);
    quotaTimer.unref();
    return;
  }
  quotaQueued = false;
  quotaRead = true;
  quotaLastStart = performance.now();
  void (async () => {
    try {
      const account = client.rpc.account;
      if (typeof account?.getQuota !== 'function') {
        quotaUnsupported = true;
        send({ kind: 'quota', outcome: 'unsupported' });
        return;
      }
      const result = await account.getQuota({});
      if (closing) return;
      const snapshots = result?.quotaSnapshots;
      if (!snapshots || typeof snapshots !== 'object' || Array.isArray(snapshots)) throw new Error('Invalid quota snapshot');
      const windows = [];
      for (const [bucket, value] of Object.entries(snapshots)) {
        if (!/^[a-z0-9][a-z0-9_-]{0,47}$/.test(bucket) || !value || value.isUnlimitedEntitlement !== false ||
            !Number.isFinite(value.remainingPercentage) || value.remainingPercentage < 0 || value.remainingPercentage > 100) continue;
        windows.push({ bucket, remaining: value.remainingPercentage,
          reset: typeof value.resetDate === 'string' && value.resetDate.length <= 64 && Number.isFinite(Date.parse(value.resetDate))
            ? new Date(value.resetDate).toISOString() : undefined });
        if (windows.length >= 24) break;
      }
      send({ kind: 'quota', outcome: 'reported', windows });
    } catch (error) {
      if (closing) return;
      quotaUnsupported = error?.code === -32601;
      send({ kind: 'quota', outcome: quotaUnsupported ? 'unsupported' : 'failed' });
    } finally {
      quotaRead = false;
      if (quotaQueued) refreshQuota();
    }
  })();
}
let commandExecuting = false;
let working = false, acceptedCompletion = false, halted = false;
const observedWork = new Set();
function observeWork(value) {
  if (value.agentId || !['user.message', 'assistant.turn_start', 'model.turn_started', 'model.call_start', 'tool.execution_start', 'session.task_complete', 'session.error', 'session.idle'].includes(value.type)) return false;
  // Keep lifecycle decisions idempotent without suppressing raw event delivery.
  if (observedWork.has(value.id)) return false;
  observedWork.add(value.id);
  if (['user.message', 'assistant.turn_start', 'model.turn_started', 'model.call_start', 'tool.execution_start'].includes(value.type)) acceptedCompletion = false;
  if (!halted && (value.type === 'assistant.turn_start' || value.type === 'user.message')) working = true;
  if (value.type === 'session.task_complete') acceptedCompletion = working && !halted && value.data?.success === true;
  const terminal = value.type === 'session.error' || value.type === 'session.idle'
    && (value.data?.mode !== 'autopilot' || value.data?.aborted === true || acceptedCompletion);
  if (terminal) {
    if (value.type === 'session.idle' && working && !halted && value.data?.aborted !== true) refreshQuota();
    if (value.type === 'session.error' || value.data?.aborted === true) halted = true;
    working = false; acceptedCompletion = false;
  }
  return terminal;
}
async function refreshCommands() {
  if (!session || closing) return;
  if (commandRefresh) return commandRefresh;
  commandRefresh = (async () => {
    const { commands } = await session.rpc.commands.list();
    if (!Array.isArray(commands)) throw new Error('Copilot returned an invalid command catalog');
    const additions = commands.some(command => command.name?.toLowerCase() === 'config') ? [] : [await configCommand(client)];
    send({ kind: 'commands', commands: [...commands, ...additions] });
  })().finally(() => { commandRefresh = undefined; });
  return commandRefresh;
}
const decisions = new Map();
const send = value => process.stdout.write(`${JSON.stringify(value)}\n`);
const failure = error => error instanceof Error ? error.message : String(error);
function decision(kind, request) {
  if (closing) return Promise.reject(new Error('Copilot connection is closing'));
  const id = crypto.randomUUID();
  return new Promise((resolve, reject) => {
    decisions.set(id, { resolve, reject, kind, request });
    send({ kind, id, request });
  });
}
const config = () => ({
  workingDirectory: cwd, clientName: 'Nimrod',
  // Let Copilot discover its own configuration on both creation and Resume.
  enableConfigDiscovery: true,
  events: { streaming: true, onEvent: event },
  permissions: { onRequest: request => decision('permission', request) },
  interaction: {
    onUserInputRequest: request => decision('input', request),
    onExitPlanModeRequest: request => decision('plan', request),
    onAutoModeSwitchRequest: () => 'no',
  },
});
function event(value) {
  if (replaying) buffered.push(value);
  else {
    if (observeWork(value)) cancelDecisions();
    send({ kind: 'event', event: value });
    if (!value.agentId && value.type === 'commands.changed') void refreshCommands().catch(error => send({ kind: 'command-error', error: `Command discovery failed: ${failure(error)}` }));
  }
}
async function retention(id) {
  if (typeof id !== 'string' || !id.trim()) throw new Error('An exact Copilot session ID is required');
  const metadata = await client.getSessionMetadata(id);
  if (metadata === undefined) return 'absent';
  if (!metadata || metadata.sessionId !== id || metadata.isRemote !== false || metadata.context?.workingDirectory !== cwd)
    throw new Error('This exact saved session is not listed in this project. Nothing was loaded or deleted.');
  return 'saved';
}
async function membership(id) {
  if (await retention(id) !== 'saved')
    throw new Error('This exact saved session is not listed in this project. Nothing was loaded or deleted.');
}
async function folderTrusted() {
  const result = await session.rpc.permissions.folderTrust.isTrusted({ path: cwd });
  if (typeof result?.trusted !== 'boolean') throw new Error('Copilot did not confirm this folder’s trust state.');
  return result.trusted;
}
async function resumedSessionName() {
  // Title changes are transient SDK events, not durable transcript history.
  let timer;
  try {
    // Don't let optional metadata consume the connection deadline if an older
    // runtime does not answer. Other startup reads proceed in parallel.
    const result = await Promise.race([
      session.rpc.name.get(),
      new Promise(resolve => { timer = setTimeout(resolve, 2000); timer.unref(); }),
    ]);
    return typeof result?.name === 'string' && result.name.trim() ? result.name : undefined;
  } catch { return undefined; }
  finally { clearTimeout(timer); }
}
async function finishConnection({ defaults, permissionMode, resumed }) {
  if (closing) throw new Error('Copilot connection closed during setup.');
  if (defaults !== undefined) await configuration.initializePermissions(session, permissionMode);
  const nameRead = resumed ? resumedSessionName() : undefined;
  const events = await session.getEvents();
  const mode = await session.rpc.mode.get();
  const permissions = await session.rpc.permissions.getMode().catch(() => undefined);
  const model = await configuration.snapshot(session, defaults);
  const models = await client.listModels();
  const sessionName = await nameRead;
  if (closing) throw new Error('Copilot connection closed during setup.');
  observeDiagnostic('model.catalog', models.find(item => item.id === model.modelId));
  // Publish history first in this ordered channel; no work is sent during setup.
  send({ kind: 'connected', sessionId: session.sessionId, sessionName, events, model, mode, models, permissionMode: permissions?.mode });
  const seen = new Set(events.map(item => item.id));
  for (const item of buffered) if (!seen.has(item.id)) eventAfterReplay(item);
  buffered = []; replaying = false; sessionReady = true;
  refreshQuota();
  try { await refreshCommands(); }
  catch (error) { send({ kind: 'command-error', error: `Command discovery failed: ${failure(error)}` }); }
}
async function trustFolder() {
  // The target is always this bridge's canonical project, never a renderer path.
  const result = await session.rpc.permissions.folderTrust.addTrusted({ path: cwd });
  if (result?.success !== true || !await folderTrusted()) throw new Error('Copilot did not confirm folder trust.');
  const reload = await session.rpc.customizations.reload();
  if (!reload || !Array.isArray(reload.errors) || !Array.isArray(reload.warnings) || !Array.isArray(reload.outcomes)
    || reload.outcomes.some(item => !item || !['reloaded', 'skipped', 'failed'].includes(item.status)))
    throw new Error('Copilot returned an invalid configuration reload result after trusting this folder.');
  const failures = [...reload.errors, ...reload.outcomes.filter(item => item.status === 'failed').map(item => item.detail || 'A configuration component failed to reload.')];
  if (failures.length) throw new Error(`Folder trust was saved, but Copilot could not reload its configuration: ${failures.join('; ')}`);
  for (const warning of reload.warnings) send({ kind: 'configuration-warning', message: String(warning) });
}
function promptImages(value) {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 8) throw new Error('Invalid image attachments');
  let total = 0;
  return value.map(image => {
    if (!image || image.type !== 'image' || !['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(image.mimeType)
      || typeof image.data !== 'string' || !image.data.length || image.data.length > Math.ceil(4 * 1024 * 1024 / 3) * 4
      || image.data.length % 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(image.data)) throw new Error('Invalid image attachment');
    const bytes = image.data.length / 4 * 3 - (image.data.endsWith('==') ? 2 : image.data.endsWith('=') ? 1 : 0);
    if (bytes > 4 * 1024 * 1024 || (total += bytes) > 8 * 1024 * 1024) throw new Error('Image attachments exceed the size limit');
    return { type: 'blob', data: image.data, mimeType: image.mimeType };
  });
}
async function dispatch(message) {
  if (!message || typeof message !== 'object' || typeof message.id !== 'string') throw new Error('Invalid bridge request');
  if (message.diagnostics !== undefined) {
    if (typeof message.diagnostics !== 'boolean') throw new Error('Invalid diagnostic logging flag');
    diagnosticsEnabled = message.diagnostics;
  }
  if (message.method === 'decision') {
    const pending = decisions.get(message.decisionId);
    if (!pending) throw new Error('This Copilot decision is no longer pending.');
    if (pending.kind === 'permission') {
      if (!validPermissionDecision(pending.request, message.value))
        throw new Error('Invalid permission decision; expected an explicit choice scoped to this request');
    } else if (pending.kind === 'input') {
      if (typeof message.value?.answer !== 'string' || typeof message.value?.wasFreeform !== 'boolean') throw new Error('Invalid input answer');
    } else if (typeof message.value?.approved !== 'boolean'
      || message.value.selectedAction !== undefined && typeof message.value.selectedAction !== 'string'
      || message.value.feedback !== undefined && typeof message.value.feedback !== 'string'
      || message.value.approved && (!Array.isArray(pending.request.actions)
        || !pending.request.actions.includes(message.value.selectedAction))
      || !message.value.approved && message.value.selectedAction !== undefined)
      throw new Error('Invalid plan-mode decision; choose an action advertised by this request.');
    decisions.delete(message.decisionId);
    pending.resolve(message.value);
    return;
  }
  if (closing) throw new Error('Copilot connection is closing');
  if (message.method === 'initialize') {
    if (initialized) throw new Error('Copilot bridge is already initialized');
    observeDiagnostic('runtime.start', { cliPath: cli, nodeVersion: process.version });
    await client.start();
    const status = await client.getStatus();
    observeDiagnostic('runtime.status', status);
    initialized = true;
    return status;
  }
  if (!initialized) throw new Error('Copilot bridge is not initialized');
  if (session && !sessionReady && !['connect', 'folder-trust'].includes(message.method))
    throw new Error('Copilot is still connecting; resolve folder trust before using this session.');
  switch (message.method) {
    case 'folder-trust': {
      if (!session || !pendingConnection || connecting) throw new Error('No Copilot folder-trust decision is pending.');
      if (typeof message.trust !== 'boolean') throw new Error('An explicit folder-trust choice is required.');
      connecting = true;
      const pending = pendingConnection; pendingConnection = undefined;
      try {
        if (message.trust) await trustFolder();
        await finishConnection(pending);
      } finally { connecting = false; }
      return;
    }
    case 'retention': return await retention(message.sessionId);
    case 'list': return (await client.listSessions({ workingDirectory: cwd })).filter(item => !item.isRemote && item.context?.workingDirectory === cwd);
    case 'delete':
      if (session) throw new Error('Deletion requires a history-only connection');
      await membership(message.sessionId);
      await client.deleteSession(message.sessionId);
      return;
    case 'connect': {
      if (session || connecting) throw new Error('This bridge already owns or is connecting a conversation');
      connecting = true;
      const attempt = { requestId: message.id, operation: message.sessionId === undefined ? 'create' : 'resume',
        ...(message.sessionId === undefined ? {} : { requestedSessionId: message.sessionId, allowTranscriptRecovery: false, continuePendingWork: false }) };
      observeDiagnostic('session.connect.requested', attempt);
      try {
        if (message.sessionId !== undefined) await membership(message.sessionId);
        replaying = true;
        const defaults = message.sessionId === undefined ? await configuration.defaults() : undefined;
        const { permissionMode, reasoningEffort, contextTier, ...creationDefaults } = defaults ?? {};
        const inference = {
          ...(reasoningEffort === undefined ? {} : { reasoningEffort }),
          ...(contextTier === undefined ? {} : { contextTier }),
        };
        if (closing) throw new Error('Copilot connection closed while reading configuration. Nothing was created.');
        const systemMessage = typeof message.displayInstructions === 'string' && message.displayInstructions
          ? { systemMessage: { mode: 'append', content: message.displayInstructions } } : {};
        session = message.sessionId === undefined
          ? await client.createSession({ ...config(), ...creationDefaults, ...systemMessage, inference, name: 'Copilot session' })
          : await client.resumeSession(message.sessionId, { ...config(), ...systemMessage, allowTranscriptRecovery: false, continuePendingWork: false });
        observeDiagnostic('session.connect.completed', { ...attempt, returnedSessionId: session.sessionId });
        if (message.sessionId !== undefined && session.sessionId !== message.sessionId) throw new Error('Copilot resumed a different session');
        send({ kind: 'identified', sessionId: session.sessionId });
        const pending = { defaults, permissionMode, resumed: message.sessionId !== undefined };
        if (!await folderTrusted()) {
          pendingConnection = pending;
          // Return before human interaction: the ordinary RPC deadline must not
          // time out a dismissed/background trust picker. Keep the actual exact
          // session identity, but do not publish readiness or accept user work.
          return { trustRequired: true };
        }
        await finishConnection(pending);
        return;
      } finally { connecting = false; }
    }
    case 'usage': {
      if (!session) throw new Error('No connected Copilot session');
      // Keep the SDK read single-flight even if an optional frontend read times
      // out first. A later read shares this request instead of piling up RPCs.
      if (!usageRead) usageRead = (async () => {
        const metrics = await session.rpc.usage.getMetrics();
        if (!metrics || typeof metrics !== 'object' || Array.isArray(metrics)) throw new Error('Invalid Copilot usage snapshot');
        // These totals include main/subagents. Premium-request cost is not USD.
        return { totalNanoAiu: metrics.totalNanoAiu, aiCreditsStatus: metrics.aiCreditsStatus };
      })().finally(() => { usageRead = undefined; });
      return await usageRead;
    }
    case 'context': {
      if (!session) throw new Error('No connected Copilot session');
      // Zero limits ask the runtime to resolve its selected model/context tier.
      // `limit` is the display window; promptTokenLimit is a different effective
      // input budget and must not silently become the denominator.
      const metadata = await session.rpc.metadata.contextInfo({ promptTokenLimit: 0, outputTokenLimit: 0 });
      observeDiagnostic('context.metadata', metadata);
      const { contextInfo } = metadata;
      if (contextInfo === null || contextInfo === undefined) return null;
      if (typeof contextInfo !== 'object' || Array.isArray(contextInfo)) throw new Error('Invalid Copilot context snapshot');
      return { currentTokens: contextInfo.totalTokens, tokenLimit: contextInfo.limit };
    }
    case 'commands':
      if (!session) throw new Error('No connected Copilot session');
      return await refreshCommands();
    case 'mcp-connect': case 'mcp-reconnect': {
      if (!session) throw new Error('No connected Copilot session');
      const { serverName } = message;
      if (typeof serverName !== 'string' || !serverName || serverName.trim() !== serverName || /[\u0000-\u001f\u007f]/.test(serverName))
        throw new Error('Invalid Copilot MCP server name');
      const { servers } = await session.rpc.mcp.listConfigured();
      const matches = servers.filter(server => server.name === serverName && server.enabled === true);
      const status = matches[0]?.live?.status;
      const connect = message.method === 'mcp-connect';
      if (matches.length !== 1 || (connect ? status !== undefined && status !== 'not_configured' : !['stopped', 'failed'].includes(status)))
        throw new Error('Copilot no longer reports this server as eligible for that action. Reopen the inspector for its current status.');
      if (connect) await session.rpc.mcp.startServer({ serverName });
      else await session.rpc.mcp.restartServer({ serverName });
      return null;
    }
    case 'mcp-configured': {
      if (!session) throw new Error('No connected Copilot session');
      const result = await session.rpc.mcp.listConfigured();
      if (!Array.isArray(result?.servers)) throw new Error('Copilot returned an invalid MCP catalog');
      return { servers: result.servers.map(server => ({
        name: server?.name, enabled: server?.enabled, displayName: server?.displayName, source: server?.source,
        status: server?.live?.status, error: server?.live?.error,
      })) };
    }
    case 'command-skills': {
      if (!session) throw new Error('No connected Copilot session');
      const result = await session.rpc.skills.list();
      if (!result || !Array.isArray(result.skills)) throw new Error('Copilot returned an invalid skill catalog');
      return { skills: result.skills.map(skill => {
        if (!skill || typeof skill.name !== 'string' || !skill.name
          || typeof skill.description !== 'string' || typeof skill.enabled !== 'boolean')
          throw new Error('Copilot returned an invalid skill catalog');
        return { name: skill.name, description: skill.description, enabled: skill.enabled };
      }) };
    }
    case 'rename': {
      if (!session) throw new Error('No connected Copilot session');
      if (typeof message.name !== 'string' || !message.name.trim() || /[\u0000-\u001f\u007f]/.test(message.name) || [...message.name.trim()].length > 100)
        throw new Error('Copilot session names must be a single line of 1–100 characters.');
      await session.rpc.name.set({ name: message.name.trim() });
      return await session.rpc.name.get();
    }
    case 'command': {
      if (!session) throw new Error('No connected Copilot session');
      if (commandExecuting) throw new Error('A Copilot command is already executing');
      if (typeof message.name !== 'string' || !message.name || /[\s/\u0000-\u001f]/.test(message.name) || message.input !== undefined && typeof message.input !== 'string') throw new Error('Invalid Copilot command');
      commandExecuting = true;
      try {
        const { commands } = await session.rpc.commands.list();
        const command = commands.find(item => item.name.toLowerCase() === message.name.toLowerCase())
          ?? commands.find(item => item.aliases?.some(alias => alias.toLowerCase() === message.name.toLowerCase()));
        if (!command && message.name.toLowerCase() === 'config') {
          if (working) throw new Error('Copilot started working before command dispatch. Nothing was invoked.');
          const result = await applyConfigCommand(client, message.input);
          await refreshCommands();
          return result;
        }
        if (!command) throw new Error('This command is not advertised by Copilot. Nothing was invoked.');
        if (working && command.allowDuringAgentExecution !== true) throw new Error('Copilot started working before command dispatch. Nothing was invoked.');
        const invoked = await session.rpc.commands.invoke({ name: command.name, ...(message.input !== undefined ? { input: message.input } : {}) });
        const result = await completeCommandEffect(session, invoked, {
          command, input: message.input, models: () => client.listModels(),
        });
        // Refresh metadata without re-invoking the command or changing its result.
        try { await refreshCommands(); }
        catch (error) { send({ kind: 'command-error', error: `Command discovery failed: ${failure(error)}` }); }
        return result;
      } finally { commandExecuting = false; }
    }
    case 'prompt': {
      if (!session) throw new Error('No connected Copilot session');
      if (typeof message.text !== 'string' || message.text.length > 1_000_000 || message.text.trimStart().startsWith('/')) throw new Error('Invalid prompt; slash commands must use the command invocation API');
      const attachments = promptImages(message.images);
      if (!message.text.trim() && !attachments.length) throw new Error('A message or image is required');
      working = true; acceptedCompletion = false; halted = false;
      return await session.send({ prompt: message.text, ...(attachments.length ? { attachments } : {}), mode: 'immediate' });
    }
    case 'cancel':
      if (!session) throw new Error('No connected Copilot session');
      halted = true; acceptedCompletion = false;
      cancelDecisions();
      return await session.abort();
    case 'configure':
      if (!session) throw new Error('No connected Copilot session');
      if (!['model', 'effort', 'mode', 'context-tier'].includes(message.setting) || typeof message.value !== 'string')
        throw new Error('Invalid Copilot configuration request');
      return await configuration.apply(session, message.setting, message.value);
    default: throw new Error('Unsupported Copilot bridge operation');
  }
}
function eventAfterReplay(value) { if (observeWork(value)) cancelDecisions(); send({ kind: 'event', event: value }); }
function cancelDecisions() {
  for (const pending of decisions.values()) {
    if (pending.kind === 'permission') pending.resolve({ kind: 'user-not-available' });
    else pending.reject(new Error('Copilot input was interrupted'));
  }
  decisions.clear();
}
// This release exposes no public transport-closed event. Its public ping checks
// only the existing connection (never start/reconnect), without provider work.
const heartbeat = setInterval(async () => {
  if (!initialized || closing || checkingHealth) return;
  checkingHealth = true;
  let timer;
  try {
    await Promise.race([
      client.ping('nimrod-owned-connection'),
      new Promise((_resolve, reject) => { timer = setTimeout(() => reject(new Error('Copilot runtime stopped responding')), 20_000); timer.unref(); }),
    ]);
  } catch (error) {
    if (!closing) { send({ kind: 'fatal', error: `Copilot runtime connection failed: ${failure(error)}` }); void shutdown(); }
  } finally { clearTimeout(timer); checkingHealth = false; }
}, 5000);
heartbeat.unref();
async function shutdown() {
  if (closing) return;
  closing = true; acceptedCompletion = false;
  clearInterval(heartbeat);
  clearTimeout(quotaTimer);
  cancelDecisions();
  try {
    if (session) await session.disconnect();
    const errors = await client.stop();
    if (errors.length) throw new AggregateError(errors, 'Copilot shutdown failed');
    send({ kind: 'stopped' });
    process.exitCode = 0;
  } catch (error) {
    process.stderr.write(`Copilot shutdown failed: ${failure(error)}\n`);
    process.exitCode = 1;
  }
  input.close();
  process.stdin.destroy();
}
const input = createInterface({ input: process.stdin, crlfDelay: Infinity });
input.on('line', line => {
  let message;
  try { message = JSON.parse(line); }
  catch (error) { send({ kind: 'fatal', error: failure(error) }); void shutdown(); return; }
  // Do not serialize prompt completion ahead of cancel or permission replies.
  void dispatch(message).then(
    result => send({ kind: 'result', id: message.id, result: result ?? null }),
    error => {
      observeDiagnostic('operation.failed', { requestId: message.id, method: message.method, outcome: 'error' });
      send({ kind: 'result', id: message.id, error: failure(error) });
    },
  );
});
input.on('close', () => { void shutdown(); });
process.on('SIGTERM', () => { void shutdown(); });
process.on('SIGINT', () => { void shutdown(); });
