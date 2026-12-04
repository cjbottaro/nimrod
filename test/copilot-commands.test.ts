import assert from 'node:assert/strict';
import test from 'node:test';
import { JSDOM } from 'jsdom';
import localStateCommands from './fixtures/copilot-local-state-commands.json' with { type: 'json' };
import readOnlyCommands from './fixtures/copilot-read-only-commands.json' with { type: 'json' };
import { copilotCommands, copilotSkillChoices, copilotSlashCommands, isCopilotModelCommand, isCopilotSessionRename, isCopilotSkillsInfo, parseCopilotCommand } from '../src/copilot/commands';
import { CopilotSession, type CopilotSessionUi } from '../src/copilot/session';
import type { BridgeRequest } from '../src/copilot/connection';
import type { ConversationViewMessage } from '../src/conversation-view-host';
import { copilotInteraction, copilotSessionActions } from '../src/copilot/view-policy';
import { installSlashCompletion } from '../src/pi/slash-completion';

const catalog = [{ name: 'permissions', aliases: ['perms'], description: 'Manage permissions', kind: 'builtin', allowDuringAgentExecution: true,
  input: { hint: 'Choose a permission operation', choices: [{ name: 'show', description: 'Show permissions' }, { name: 'reset', description: 'Clear approvals' }] } }];
const flush = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };
const resultOnlyCatalog = catalog.map(({ input: _input, ...command }) => command);
async function fixture(commandChoice?: CopilotSessionUi['commandChoice'], commands: unknown[] = catalog, models: unknown[] = [],
  commandInput?: CopilotSessionUi['commandInput']) {
  const sent: BridgeRequest[] = [], published: ConversationViewMessage[] = [], notices: string[] = [], completions: boolean[] = [];
  const session: CopilotSession = new CopilotSession(async request => {
    sent.push(request);
    if (['usage', 'context'].includes(request.method)) queueMicrotask(() => session.receive({ kind: 'result', id: request.id, result: request.method === 'usage' ? {} : null }));
  }, {
    publish: message => published.push(message), changed() {}, identified() {}, disconnected() {}, completed(failed) { completions.push(failed); },
    notice: message => notices.push(message), decision: async () => undefined, commandChoice, commandInput,
  });
  const reply = (result: unknown, method = 'command') => {
    const request = [...sent].reverse().find(request => request.method === method)!;
    assert.ok(request); session.receive({ kind: 'result', id: request.id, result });
  };
  const ready = session.initialize(); reply(null, 'initialize'); await flush();
  session.receive({ kind: 'connected', sessionId: 'fixture', events: [], models, model: {} });
  session.receive({ kind: 'commands', commands }); reply(null, 'connect'); await ready; await flush();
  return { session, sent, published, notices, completions, reply };
}

test('SDK command metadata retains aliases, hints and choices, without synthetic GUI commands', () => {
  const commands = copilotSlashCommands([...catalog, { name: 'bad/name', kind: 'builtin' }]);
  assert.deepEqual(commands.map(command => command.name), ['permissions', 'perms']);
  assert.equal(commands[1].input?.choices?.[0].description, 'Show permissions');
  assert.deepEqual(copilotCommands(undefined), []);
  assert.deepEqual(parseCopilotCommand('/perms show  literal\nmore '), { name: 'perms', input: 'show  literal\nmore ' });
  assert.deepEqual(parseCopilotCommand('/permissions'), { name: 'permissions' });
  assert.equal(isCopilotModelCommand(copilotCommands([{ name: 'model', kind: 'builtin' }])[0]), true);
  assert.equal(isCopilotModelCommand(copilotCommands([{ name: 'model', kind: 'client' }])[0]), false);
  const skills = copilotCommands([{ name: 'skills', kind: 'builtin' }])[0];
  assert.equal(isCopilotSkillsInfo(skills, ' info '), true);
  assert.equal(isCopilotSessionRename(copilotCommands([{ name: 'session', kind: 'builtin' }])[0], ' rename '), true);
  assert.deepEqual(copilotSkillChoices({ skills: [{ name: 'a', description: 'Skill A', enabled: true }] }),
    [{ id: 'a', label: 'a', detail: 'Skill A' }]);
  const interaction = copilotInteraction(() => undefined);
  assert.deepEqual(interaction.prepare('/permissions', {}), { kind: 'request', message: { type: 'command' }, preview: false, navigate: false });
  assert.equal(interaction.prepare('Hello', {}).kind, 'request');
});

test('argument suggestions insert text, preserve raw arguments, and blank Enter can execute the parent command', () => {
  const dom = new JSDOM('<textarea></textarea><div id="suggestions" role="listbox"></div>', { pretendToBeVisual: true });
  try {
    const input = dom.window.document.querySelector('textarea')!, list = dom.window.document.querySelector<HTMLElement>('#suggestions')!;
    const inserted: string[] = [];
    const completion = installSlashCompletion(input, list, value => inserted.push(value), copilotSlashCommands, () => 'tabOrEnter');
    completion.setCommands(catalog); input.focus();
    const type = (value: string) => { input.value = value; input.setSelectionRange(value.length, value.length); input.dispatchEvent(new dom.window.Event('input')); };
    const key = (value: string, init: KeyboardEventInit = {}) => {
      const event = new dom.window.KeyboardEvent('keydown', { key: value, bubbles: true, cancelable: true, ...init });
      input.dispatchEvent(event); return event;
    };
    type('/perms ');
    assert.equal(list.hidden, true, 'argument hints no longer open a menu');
    assert.equal(dom.window.document.querySelector('.composer-inline-suffix')!.textContent, '[Choose a permission operation]');
    assert.equal(key('Enter').defaultPrevented, false, 'bare command remains executable instead of selecting its first argument');
    type('/perms sh'); key('Tab');
    assert.equal(input.value, '/perms show '); assert.deepEqual(inserted, ['/perms show ']);
    type('/permissions '); key('ArrowDown'); assert.equal(key('Enter').defaultPrevented, true);
    type('/permissions '); key('Escape'); completion.refresh(); assert.equal(list.hidden, true);
    type('/permissions sh'); assert.equal(key('Enter', { isComposing: true }).defaultPrevented, false);
    type('/permissions something else'); assert.equal(key('Enter').defaultPrevented, false, 'a hint alone never consumes submission');
    type('/permissions sh'); input.setSelectionRange(3, 3); completion.refresh(); assert.equal(list.hidden, true);
    completion.setCommands([]); type('/'); assert.equal(list.hidden, true);
  } finally { dom.window.close(); }
});

test('text commands invoke the SDK once, render labelled output, and never become ordinary prompts', async () => {
  const f = await fixture();
  try {
    const handling = f.session.handle({ type: 'command', id: 'show', text: '/perms show  literal\nmore' });
    assert.deepEqual(f.sent.at(-1) && { method: f.sent.at(-1)!.method, name: f.sent.at(-1)!.name, input: f.sent.at(-1)!.input },
      { method: 'command', name: 'perms', input: 'show  literal\nmore' });
    assert.equal(f.session.state.busy, false);
    assert.equal(f.session.validatePrompt('Newer draft') !== undefined, true);
    f.reply({ kind: 'text', text: '<literal> permission report', markdown: false }); await handling;
    assert.equal(f.session.state.configurationOperations?.[0].settlementAnchor, null);
    const output = f.session.slashCommands.operations[0];
    assert.equal(output.title, 'Copilot command');
    assert.deepEqual(output.commandOutput, [{ text: '<literal> permission report', markdown: false }]);
    assert.deepEqual(f.session.state.messages, [], 'output stays inside the retained Command card');
    assert.equal(f.sent.some(request => request.method === 'prompt'), false);
    assert.equal(f.session.canSubmit, true);
    assert.equal(f.published.some(message => message.type === 'submissionMessage'), false);
    assert.deepEqual(f.completions, []);
  } finally { f.session.disconnect('fixture complete'); }
});

for (const captured of readOnlyCommands) test(`captured read-only /${captured.name} follows the advertised command policy`, async () => {
  const f = await fixture(undefined, [captured.command]);
  try {
    const text = `/${captured.command.name}${captured.input === undefined ? '' : ` ${captured.input}`}`;
    if (captured.command.name === 'mcp') {
      assert.equal(f.session.slashCommands.catalog().commands.some(command => command.name === 'mcp'), false);
      assert.match(f.session.validatePrompt(text)!, /MCP slash commands are unavailable/);
      await f.session.handle({ type: 'command', id: captured.name, text });
      assert.equal(f.sent.some(request => request.method === 'command'), false);
    } else {
      const handling = f.session.handle({ type: 'command', id: captured.name, text });
      assert.equal(f.sent.at(-1)?.method, 'command');
      assert.equal(f.sent.at(-1)?.name, captured.command.name);
      assert.equal(f.sent.at(-1)?.input, captured.input);
      f.reply(captured.result); await handling;
      const output = f.session.slashCommands.operations.at(-1)!;
      assert.equal(output.phase, 'completed');
      assert.equal(output.text, text);
      assert.ok(output.commandOutput?.length);
    }
    assert.equal(f.sent.some(request => ['prompt', 'configure'].includes(request.method)), false);
    assert.equal(f.session.state.messages.length, 0);
    assert.deepEqual(f.completions, []);
  } finally { f.session.disconnect('fixture complete'); }
});

for (const captured of localStateCommands) test(`captured local-state /${captured.name} uses generic output and authoritative events`, async () => {
  const f = await fixture(undefined, [captured.command]);
  try {
    const text = `/${captured.command.name}${captured.input === undefined ? '' : ` ${captured.input}`}`;
    const handling = f.session.handle({ type: 'command', id: captured.name, text });
    if (captured.event) f.session.receive({ kind: 'event', event: { id: `event-${captured.name}`, ...captured.event } });
    f.reply(captured.result); await handling;
    assert.ok(f.session.slashCommands.operations.at(-1)?.commandOutput?.length);
    assert.equal(f.sent.some(request => request.method === 'prompt' || request.method === 'configure'), false);
    if (captured.event?.type === 'session.title_changed') assert.equal(f.session.state.sessionName, 'Renamed fixture');
  } finally { f.session.disconnect('fixture complete'); }
});

test('Copilot /skills info fills the omitted skill argument from the public harness catalog', async () => {
  let choose!: (value: string | undefined) => void;
  const commands = [{ name: 'skills', description: 'Manage skills', kind: 'builtin',
    input: { hint: '', choices: [{ name: 'list', description: 'List skills' }, { name: 'info', description: 'Show skill details' }] } }];
  const f = await fixture(async (title, choices) => {
    assert.equal(title, 'Copilot /skills info');
    assert.deepEqual(choices, [
      { id: 'fixture-skill', label: 'fixture-skill', detail: 'Fixture details' },
      { id: 'disabled-skill', label: 'disabled-skill', detail: 'Disabled · Disabled details' },
    ]);
    return new Promise(resolve => { choose = resolve; });
  }, commands);
  try {
    const handling = f.session.handle({ type: 'command', id: 'skill-info', text: '/skills info' });
    assert.equal(f.sent.at(-1)?.method, 'command-skills');
    f.reply({ skills: [
      { name: 'fixture-skill', description: 'Fixture details', enabled: true },
      { name: 'disabled-skill', description: 'Disabled details', enabled: false },
    ] }, 'command-skills');
    await flush(); choose('fixture-skill'); await flush();
    assert.equal(f.sent.at(-1)?.method, 'command-skills', 'revalidate the selected skill before invocation');
    f.reply({ skills: [{ name: 'fixture-skill', description: 'Fixture details', enabled: true }] }, 'command-skills');
    await flush();
    assert.deepEqual(f.sent.at(-1) && { method: f.sent.at(-1)!.method, name: f.sent.at(-1)!.name, input: f.sent.at(-1)!.input },
      { method: 'command', name: 'skills', input: 'info fixture-skill' });
    f.reply({ kind: 'text', text: 'Fixture skill details' }); await handling;
    assert.equal(f.sent.filter(request => request.method === 'command').length, 1);
    assert.equal(f.sent.some(request => request.method === 'prompt'), false);
  } finally { f.session.disconnect('fixture complete'); }
});

test('cancelling Copilot /skills info picker invokes no command', async () => {
  const commands = [{ name: 'skills', description: 'Manage skills', kind: 'builtin',
    input: { hint: '', choices: [{ name: 'info', description: 'Show skill details' }] } }];
  const f = await fixture(async () => undefined, commands);
  try {
    const handling = f.session.handle({ type: 'command', id: 'skill-info-cancel', text: '/skills info' });
    f.reply({ skills: [{ name: 'fixture-skill', description: 'Fixture details', enabled: true }] }, 'command-skills');
    await handling;
    assert.equal(f.sent.some(request => request.method === 'command'), false);
    assert.equal(f.session.state.configurationOperations?.some(operation => operation.text === '/skills info'), false);
  } finally { f.session.disconnect('fixture complete'); }
});

test('Copilot /session rename fills the omitted free-form name through a harness-owned input', async () => {
  const commands = [{ name: 'session', aliases: ['sessions'], description: 'Manage sessions', kind: 'builtin',
    input: { hint: '', choices: [{ name: 'rename', description: 'Rename this session' }] } }];
  let requested = '';
  const f = await fixture(undefined, commands, [], async title => { requested = title; return 'Renamed fixture'; });
  try {
    const handling = f.session.handle({ type: 'command', id: 'session-rename', text: '/sessions rename' });
    await flush();
    assert.equal(requested, 'Copilot /session rename');
    assert.deepEqual(f.sent.at(-1) && { method: f.sent.at(-1)!.method, name: f.sent.at(-1)!.name, input: f.sent.at(-1)!.input },
      { method: 'command', name: 'sessions', input: 'rename Renamed fixture' });
    f.reply({ kind: 'text', text: 'Session renamed to: Renamed fixture' }); await handling;
    assert.equal(f.sent.filter(request => request.method === 'command').length, 1);
    assert.equal(f.sent.some(request => request.method === 'prompt'), false);
  } finally { f.session.disconnect('fixture complete'); }
});

test('blank or cancelled Copilot /session rename input invokes no command', async () => {
  const commands = [{ name: 'session', description: 'Manage sessions', kind: 'builtin',
    input: { hint: '', choices: [{ name: 'rename', description: 'Rename this session' }] } }];
  for (const value of [undefined, '   ']) {
    const f = await fixture(undefined, commands, [], async () => value);
    try {
      await f.session.handle({ type: 'command', id: `rename-${String(value)}`, text: '/session rename' });
      assert.equal(f.sent.some(request => request.method === 'command'), false);
      assert.equal(f.session.state.configurationOperations?.some(operation => operation.text === '/session rename'), false);
    } finally { f.session.disconnect('fixture complete'); }
  }
});

test('bare commands with advertised arguments open a picker before invoking, even when the SDK would return text', async () => {
  let choose!: (value: string | undefined) => void;
  const f = await fixture(async (title, choices) => {
    assert.equal(title, 'Copilot /permissions'); assert.equal(choices[0].id, 'show');
    return new Promise(resolve => { choose = resolve; });
  });
  try {
    const handling = f.session.handle({ type: 'command', id: 'bare', text: '/perms   ' });
    assert.equal(f.sent.some(request => request.method === 'command'), false, 'no default command invocation before the choice');
    choose('show'); await flush();
    assert.equal(f.sent.at(-1)!.name, 'perms'); assert.equal(f.sent.at(-1)!.input, 'show');
    f.reply({ kind: 'text', text: 'Permission report' }); await handling;
    assert.equal(f.sent.filter(request => request.method === 'command').length, 1);
    assert.equal(f.session.slashCommands.operations[0].commandOutput?.[0].text, 'Permission report');
    const explicit = f.session.handle({ type: 'command', id: 'explicit', text: '/permissions show' });
    f.reply({ kind: 'text', text: 'Explicit report' }); await explicit;
    assert.equal(f.sent.filter(request => request.method === 'command').length, 2);
  } finally { f.session.disconnect('fixture complete'); }
});

test('Set permissions action invokes the advertised harness command through a Command card', async () => {
  const f = await fixture(async (_title, choices) => choices.find(choice => choice.id === 'show')?.id);
  try {
    const action = copilotSessionActions(f.session).find(action => action.id === 'permissions');
    assert.ok(action?.run);
    const running = action.run(); await flush();
    assert.equal(f.sent.at(-1)?.method, 'command');
    assert.equal(f.sent.at(-1)?.name, 'permissions');
    assert.equal(f.sent.at(-1)?.input, 'show');
    assert.equal(f.session.state.configurationOperations?.at(-1)?.title, 'Copilot command');
    f.reply({ kind: 'text', text: 'Permission policy: Manual Approval' }); await running;
    assert.equal(f.sent.some(request => request.method === 'configure'), false);
  } finally { f.session.disconnect('fixture complete'); }
});

test('Copilot /config uses typed curated choices and the original Command card', async () => {
  const command = {
    name: 'config', kind: 'client', description: 'Configure defaults', allowDuringAgentExecution: false,
    input: { hint: '[key]', valueHint: '[value]', choices: [
      { name: 'model', description: 'Default model' }, { name: 'memory', description: 'Copilot setting' },
    ] },
    configValues: { model: [{ id: 'large', label: 'Fixture large', detail: 'large' }] },
  };
  const f = await fixture(async (title, choices) => {
    assert.equal(title, 'Copilot /config model');
    assert.equal(choices[0].label, 'Fixture large');
    return 'large';
  }, [command]);
  try {
    const handling = f.session.handle({ type: 'command', id: 'config-model', text: '/config model' }); await flush();
    assert.deepEqual(f.sent.at(-1) && { method: f.sent.at(-1)!.method, name: f.sent.at(-1)!.name, input: f.sent.at(-1)!.input },
      { method: 'command', name: 'config', input: 'model large' });
    f.reply({ kind: 'text', text: 'Configured model for future Copilot sessions.' }); await handling;
    assert.equal(f.session.state.configurationOperations?.at(-1)?.title, 'Copilot command');
    assert.equal(f.sent.some(request => request.method === 'configure'), false);
  } finally { f.session.disconnect('fixture complete'); }
});

test('Copilot /config requests a free-form value for non-curated keys', async () => {
  const command = {
    name: 'config', kind: 'client', description: 'Configure defaults', allowDuringAgentExecution: false,
    input: { hint: '[key]', valueHint: '[value]', choices: [{ name: 'memory', description: 'Copilot setting' }] },
    configValues: {},
  };
  const f = await fixture(undefined, [command], [], async title => {
    assert.equal(title, 'Copilot /config memory'); return 'false';
  });
  try {
    const handling = f.session.handle({ type: 'command', id: 'config-memory', text: '/config memory' }); await flush();
    assert.equal(f.sent.at(-1)?.input, 'memory false');
    f.reply({ kind: 'text', text: 'Configured memory for future Copilot sessions.' }); await handling;
  } finally { f.session.disconnect('fixture complete'); }
});

test('cancelling an advertised-argument picker invokes nothing; required choices and stale catalogs stay safe', async () => {
  for (const cancel of ['escape', 'hidden', 'catalog']) {
    let choose!: (value: string | undefined) => void;
    const f = await fixture(async () => new Promise(resolve => { choose = resolve; }));
    try {
      f.session.receive({ kind: 'commands', commands: [{ ...catalog[0], input: { ...catalog[0].input, required: true } }] });
      assert.equal(f.session.validatePrompt('/permissions'), undefined, 'required advertised choices can be supplied by a picker');
      const handling = f.session.handle({ type: 'command', id: cancel, text: '/permissions' });
      if (cancel === 'hidden') f.session.cancelCommands();
      if (cancel === 'catalog') f.session.receive({ kind: 'commands', commands: [] });
      choose(cancel === 'escape' ? undefined : 'show'); await handling;
      assert.equal(f.sent.some(request => request.method === 'command'), false);
      assert.deepEqual(f.session.state.messages, []);
      assert.equal(f.session.canSubmit, true);
    } finally { f.session.disconnect('fixture complete'); }
  }
});

test('commands without advertised choices retain their bare SDK invocation', async () => {
  const f = await fixture(undefined, resultOnlyCatalog);
  try {
    const handling = f.session.handle({ type: 'command', id: 'bare-text', text: '/permissions' });
    assert.equal(f.sent.at(-1)!.method, 'command'); assert.equal(f.sent.at(-1)!.input, undefined);
    f.reply({ kind: 'text', text: 'Default report' }); await handling;
  } finally { f.session.disconnect('fixture complete'); }
});

for (const slash of ['/model', '/models']) test(`${slash} supplies Copilot's missing bare-command picker before harness invocation`, async () => {
  let choose!: (value: string | undefined) => void;
  const commands = [{ name: 'model', aliases: ['models'], description: 'Select model', kind: 'builtin', input: { hint: 'model' } }];
  const models = [{ id: 'small', name: 'Small' }, { id: 'large', name: 'Large' }];
  const f = await fixture(async (title, choices) => {
    assert.equal(title, 'Copilot /model');
    assert.deepEqual(choices, [{ id: 'small', label: 'Small', detail: 'small' }, { id: 'large', label: 'Large', detail: 'large' }]);
    return new Promise(resolve => { choose = resolve; });
  }, commands, models);
  try {
    const handling = f.session.handle({ type: 'command', id: slash, text: slash });
    assert.equal(f.sent.some(request => request.method === 'command'), false);
    choose('large'); await flush();
    assert.deepEqual(f.sent.at(-1) && { method: f.sent.at(-1)!.method, name: f.sent.at(-1)!.name, input: f.sent.at(-1)!.input },
      { method: 'command', name: slash.slice(1), input: 'large' });
    f.reply({ kind: 'set-model', model: 'large', commandApplied: true, configuration: { modelId: 'large' } });
    await handling;
    assert.equal(f.session.configuration.get('model'), 'large');
    assert.equal(f.sent.some(request => request.method === 'configure'), false);
  } finally { f.session.disconnect('fixture complete'); }
});

test('cancelling Copilot model command picker invokes nothing', async () => {
  const commands = [{ name: 'model', aliases: ['models'], description: 'Select model', kind: 'builtin', input: { hint: 'model' } }];
  const f = await fixture(async () => undefined, commands, [{ id: 'small', name: 'Small' }]);
  try {
    await f.session.handle({ type: 'command', id: 'model-cancel', text: '/model' });
    assert.equal(f.sent.some(request => request.method === 'command'), false);
    assert.equal(f.session.state.configurationOperations?.length, 0);
  } finally { f.session.disconnect('fixture complete'); }
});

test('harness subcommand choices invoke only the explicitly selected argument', async () => {
  const f = await fixture(async (title, choices) => { assert.equal(title, 'Permissions'); assert.equal(choices[0].detail, 'Show permissions'); return 'show'; }, resultOnlyCatalog);
  try {
    const handling = f.session.handle({ type: 'command', id: 'choose', text: '/permissions' });
    f.reply({ kind: 'select-subcommand', command: 'permissions', title: 'Permissions', options: catalog[0].input.choices }); await flush();
    assert.equal(f.sent.at(-1)!.input, 'show');
    f.reply({ kind: 'text', text: '**Permissions**', markdown: true }); await handling;
    assert.deepEqual(f.session.slashCommands.operations[0].commandOutput, [{ text: '**Permissions**', markdown: true }]);
    assert.equal(f.sent.filter(request => request.method === 'command').length, 2);
  } finally { f.session.disconnect('fixture complete'); }
});

test('Escape, hidden-session cancellation and disconnection suppress follow-on invocation and late modals', async () => {
  for (const cancel of ['escape', 'hidden', 'disconnected']) {
    let shown = 0;
    const f = await fixture(async () => { shown++; return undefined; }, resultOnlyCatalog);
    const handling = f.session.handle({ type: 'command', id: cancel, text: '/permissions' });
    if (cancel === 'hidden') f.session.cancelCommands();
    if (cancel === 'disconnected') f.session.disconnect('fixture closed');
    f.reply({ kind: 'select-subcommand', command: 'permissions', title: 'Permissions', options: catalog[0].input.choices }); await handling;
    assert.equal(shown, cancel === 'escape' ? 1 : 0);
    assert.equal(f.sent.filter(request => request.method === 'command').length, 1);
    assert.deepEqual(f.session.state.messages, []);
    f.session.disconnect('fixture complete');
  }
});

test('an aborted open picker cannot apply a late choice', async () => {
  let choose!: (value: string) => void, signal!: AbortSignal;
  const f = await fixture(async (_title, _choices, owned) => { signal = owned; return new Promise(resolve => { choose = resolve; }); }, resultOnlyCatalog);
  try {
    const handling = f.session.handle({ type: 'command', id: 'late', text: '/permissions' });
    f.reply({ kind: 'select-subcommand', command: 'permissions', title: 'Permissions', options: catalog[0].input.choices }); await flush();
    f.session.cancelCommands(); assert.equal(signal.aborted, true); choose('show'); await handling;
    assert.equal(f.sent.filter(request => request.method === 'command').length, 1);
  } finally { f.session.disconnect('fixture complete'); }
});

test('new catalog commands work mechanically; unknown, malformed and unsupported results never fall back', async () => {
  const f = await fixture();
  try {
    assert.match(f.session.validatePrompt('/future')!, /not advertised/);
    f.session.receive({ kind: 'commands', commands: [{ name: 'future', description: 'New runtime command', kind: 'builtin' }] });
    assert.equal(f.session.validatePrompt('/future'), undefined);
    for (const result of [{ kind: 'future-host-effect' }, { kind: 'select-subcommand', command: 'future', title: 'Bad', options: [{}] }]) {
      const handling = f.session.handle({ type: 'command', id: 'future', text: '/future' });
      f.reply(result); await handling;
      const operation = f.session.state.configurationOperations!.at(-1)!;
      assert.equal(operation.phase, 'failed');
      assert.match(operation.inlineError!, /Unsupported|invalid/);
      assert.equal(operation.details, undefined);
      assert.equal(f.published.some(message => message.type === 'submissionReceipt' && message.outcome === 'rejected'), false, 'the operation card owns the error');
    }
    assert.equal(f.sent.some(request => ['prompt', 'configure'].includes(request.method)), false);
    const done = f.session.handle({ type: 'command', id: 'done', text: '/future' });
    f.reply({ kind: 'completed', message: 'Completed without model work' }); await done;
    assert.ok(f.session.slashCommands.operations.at(-1)?.commandOutput?.length);
    f.session.receive({ kind: 'command-error', error: 'Discovery unavailable' });
    assert.deepEqual(f.session.commands, []); assert.equal(f.session.canSubmit, true);
  } finally { f.session.disconnect('fixture complete'); }
});

test('finalized harness model effects reconcile configuration without invoking Nimrod actions', async () => {
  const f = await fixture(undefined, [{ name: 'model', description: 'Select model', kind: 'builtin' }],
    [{ id: 'large', name: 'Large', supportedReasoningEfforts: ['high'] }]);
  try {
    const handling = f.session.handle({ type: 'command', id: 'model', text: '/model large' });
    f.reply({ kind: 'set-model', model: 'large', reasoningEffort: 'high', effectFinalized: true, commandApplied: true,
      configuration: { modelId: 'large', reasoningEffort: 'high' }, warning: 'Preview model' });
    await handling;
    const operation = f.session.slashCommands.operations.at(-1)!;
    assert.equal(operation.phase, 'completed', operation.inlineError ?? operation.details);
    assert.equal(f.session.configuration.get('model'), 'large');
    assert.equal(f.session.configuration.get('effort'), 'high');
    assert.deepEqual(f.notices, ['Preview model']);
    assert.equal(f.sent.some(request => request.method === 'configure'), false);
  } finally { f.session.disconnect('fixture complete'); }
});

test('finalization failure belongs to the queued command card without a duplicate submission error', async () => {
  for (const outcome of ['cancelled', 'unknown']) {
    const f = await fixture(undefined, [{ name: 'model', kind: 'builtin' }]);
    try {
      const handling = f.session.handle({ type: 'command', id: outcome, text: '/model large' });
      f.reply({ kind: 'command-effect-failed', outcome, error: 'Native finalization did not finish' });
      await handling;
      const operation = f.session.state.configurationOperations!.at(-1)!;
      assert.equal(operation.phase, outcome === 'cancelled' ? 'failed' : 'unknown');
      assert.match((outcome === 'cancelled' ? operation.inlineError : operation.details)!, /Native finalization/);
      assert.equal(f.published.some(message => message.type === 'submissionReceipt' && message.outcome !== 'accepted'), false);
      assert.equal(f.sent.filter(request => request.method === 'command').length, 1);
      assert.equal(f.sent.some(request => request.method === 'prompt'), false);
    } finally { f.session.disconnect('fixture complete'); }
  }
});

test('only an explicit interactive agent-prompt result sends model work', async () => {
  const f = await fixture(undefined, resultOnlyCatalog);
  try {
    const handling = f.session.handle({ type: 'command', id: 'expand', text: '/permissions' });
    f.reply({ kind: 'agent-prompt', prompt: 'Harness-expanded content', displayPrompt: 'Visible command request', mode: 'interactive' }); await flush();
    assert.equal(f.sent.at(-1)!.method, 'prompt'); assert.equal(f.sent.at(-1)!.text, 'Harness-expanded content');
    f.reply({ messageId: 'accepted' }, 'prompt'); await handling;
    assert.equal(f.session.state.messages[0].content, 'Visible command request');
  } finally { f.session.disconnect('fixture complete'); }
});

for (const withArguments of [false, true]) test(`recognized skill prompt retains the command transition and survives user echo (${withArguments ? 'arguments' : 'no arguments'})`, async () => {
  const f = await fixture(undefined, [{ name: 'review-pr', aliases: ['review'], kind: 'skill' }]);
  try {
    const body = 'The user explicitly invoked the "/review-pr" skill. Follow its instructions now.\n\nBase directory for this skill: /fixture/review-pr\n\n# Review\n\nRead the diff.';
    const input = withArguments ? 'https://github.com/fixture/project/pull/42' : '';
    const plain = body + (input ? `\n\nARGUMENTS: ${input}` : '');
    const prompt = withArguments ? plain.replace('\n\nBase directory', '\n\n<skill-context name="review-pr">\nBase directory') + '\n</skill-context>' : plain;
    const handling = f.session.handle({ type: 'command', id: 'skill', text: `/review${input ? ` ${input}` : ''}` });
    assert.equal(f.session.state.configurationOperations!.length, 1, 'accepted intent is visible immediately');
    f.reply({ kind: 'agent-prompt', prompt, displayPrompt: `/review-pr ${input}` }); await flush();
    const user = f.session.state.messages.find(message => message.role === 'user')!;
    assert.equal(user.content, prompt, 'expanded content is available in the disclosure before the native echo');
    assert.equal(f.sent.filter(request => request.method === 'prompt').length, 1);
    f.session.receive({ kind: 'event', event: { id: 'skill-echo', type: 'user.message', data: { content: prompt } } });
    f.reply({ messageId: 'accepted' }, 'prompt'); await handling;
    assert.equal(f.session.state.configurationOperations!.length, 1, 'the command transition remains separate from its native user turn');
    assert.equal(f.session.slashCommands.operations[0].phase, 'completed');
    assert.equal(f.session.state.messages.length, 1);
    assert.equal(f.session.state.messages[0].key, user.key);
    assert.equal(f.session.state.messages[0].content, prompt);
  } finally { f.session.disconnect('fixture complete'); }
});

test('unrecognized skill expansions and uncertain skill delivery retain their command outcome', async () => {
  for (const unknown of [false, true]) {
    const f = await fixture(undefined, [{ name: 'review', kind: 'skill' }]);
    try {
      const handling = f.session.handle({ type: 'command', id: 'skill-outcome', text: '/review' });
      const prompt = unknown
        ? 'The user explicitly invoked the "/review" skill. Follow its instructions now.\n\nBase directory for this skill: /fixture/review\n\n# Review'
        : 'A future, unrecognized expansion format';
      f.reply({ kind: 'agent-prompt', prompt, displayPrompt: '/review' }); await flush();
      if (unknown) f.session.disconnect('Delivery was not confirmed');
      else f.reply({ messageId: 'accepted' }, 'prompt');
      await handling;
      assert.equal(f.session.state.configurationOperations!.at(-1)!.phase, unknown ? 'unknown' : 'completed');
      assert.equal(f.sent.filter(request => request.method === 'prompt').length, 1, 'never replay');
    } finally { f.session.disconnect('fixture complete'); }
  }
});

test('busy /allow-all and subsequent commands queue FIFO until terminal root idle, without prompts or draft effects', async () => {
  const f = await fixture(undefined, [{ name: 'allow-all', aliases: ['allow'], kind: 'builtin' }, ...catalog]);
  try {
    f.session.receive({ kind: 'event', event: { id: 'working', type: 'assistant.turn_start', data: {} } });
    assert.equal(f.session.validatePrompt('/allow-all'), undefined);
    assert.match(f.session.validatePrompt('newer ordinary draft')!, /not idle/);
    assert.match(f.session.validatePrompt('/unknown')!, /not advertised/);
    const first = f.session.handle({ type: 'command', id: 'first', text: '/allow' });
    const second = f.session.handle({ type: 'command', id: 'second', text: '/permissions show  literal\nmore ' });
    assert.equal(f.sent.some(request => request.method === 'command'), false);
    const operations = f.session.state.configurationOperations!;
    assert.deepEqual(operations.map(operation => operation.phase), ['queued', 'queued']);
    f.session.receive({ kind: 'event', event: { id: 'child-idle', agentId: 'child', type: 'session.idle', data: {} } });
    f.session.receive({ kind: 'event', event: { id: 'autopilot-idle', type: 'session.idle', data: { mode: 'autopilot' } } });
    assert.equal(f.sent.some(request => request.method === 'command'), false);
    assert.equal(f.session.state.configurationOperations, operations, 'streaming/idle observations retain progress identity');
    f.session.receive({ kind: 'event', event: { id: 'terminal', type: 'session.idle', data: { mode: 'interactive' } } });
    assert.equal(f.sent.filter(request => request.method === 'command').length, 1);
    assert.equal(f.sent.filter(request => request.method === 'command').at(-1)!.name, 'allow');
    f.reply({ kind: 'completed' }); await first; await flush();
    assert.equal(f.sent.filter(request => request.method === 'command').length, 2);
    assert.equal(f.sent.filter(request => request.method === 'command').at(-1)!.input, 'show  literal\nmore ');
    f.reply({ kind: 'text', text: 'Report' }); await second;
    assert.deepEqual(f.session.state.configurationOperations!.map(operation => operation.phase), ['completed', 'completed']);
    assert.equal(f.sent.some(request => request.method === 'prompt'), false);
    assert.equal(f.published.some(message => message.type === 'setEditorText' || message.type === 'submissionMessage'), false);
    assert.deepEqual(f.completions, [false], 'only the actual agent turn announces completion');
  } finally { f.session.disconnect('fixture complete'); }
});

test('queued command choices wait for idle, and switching away, Stop or disconnect prevents dispatch', async () => {
  for (const cancel of ['hidden', 'stop', 'disconnect']) {
    let shown = 0;
    const f = await fixture(async () => { shown++; return 'show'; }, catalog.map(command => ({ ...command, allowDuringAgentExecution: false })));
    f.session.receive({ kind: 'event', event: { id: 'working', type: 'assistant.turn_start', data: {} } });
    const handling = f.session.handle({ type: 'command', id: cancel, text: '/permissions' });
    assert.equal(shown, 0);
    if (cancel === 'disconnect') f.session.disconnect('fixture closed');
    else if (cancel === 'hidden') f.session.cancelCommands();
    else {
      const stopping = f.session.handle({ type: 'stop' });
      f.reply(null, 'cancel'); await stopping;
    }
    await handling;
    if (cancel !== 'disconnect') f.session.receive({ kind: 'event', event: { id: 'terminal', type: 'session.idle', data: {} } });
    assert.equal(shown, 0);
    assert.equal(f.sent.some(request => request.method === 'command'), false);
    assert.equal(f.session.state.configurationOperations?.length, cancel === 'disconnect' ? 1 : 0);
    if (cancel === 'disconnect') assert.equal(f.session.state.configurationOperations![0].phase, 'not-applied');
    f.session.disconnect('fixture complete');
  }
});

test('queued commands revalidate revoked advertisement without invoking or replaying', async () => {
  const f = await fixture(undefined, catalog.map(command => ({ ...command, allowDuringAgentExecution: false })));
  try {
    f.session.receive({ kind: 'event', event: { id: 'working', type: 'assistant.turn_start', data: {} } });
    const handling = f.session.handle({ type: 'command', id: 'revoked', text: '/permissions show' });
    f.session.receive({ kind: 'commands', commands: [] });
    f.session.receive({ kind: 'event', event: { id: 'terminal', type: 'session.idle', data: {} } });
    await handling;
    assert.equal(f.sent.some(request => ['command', 'prompt'].includes(request.method)), false);
    assert.equal(f.session.state.configurationOperations![0].phase, 'failed');
    assert.match(f.session.state.configurationOperations![0].inlineError!, /not advertised/);
  } finally { f.session.disconnect('fixture complete'); }
});

test('known SDK command failures keep only the actionable harness message', async () => {
  const f = await fixture(undefined, [{ name: 'rename', description: 'Rename session', kind: 'builtin' }]);
  try {
    const handling = f.session.handle({ type: 'command', id: 'rename-error', text: '/rename' });
    const request = f.sent.at(-1)!;
    f.session.receive({ kind: 'result', id: request.id,
      error: 'Request session.commands.invoke failed with message: Usage: /rename <name>' });
    await handling;
    const operation = f.session.state.configurationOperations!.at(-1)!;
    assert.equal(operation.phase, 'failed');
    assert.equal(operation.inlineError, 'Usage: /rename <name>');
    assert.equal(operation.details, undefined);
  } finally { f.session.disconnect('fixture complete'); }
});
