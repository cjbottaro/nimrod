export const KEYBINDINGS_SETTING = 'keybindings';
const BUILTIN_ACTIONS = [
  { id: 'open-project', label: 'Open project…', scope: 'app', context: 'application', platform: 'linux', defaults: ['ctrl+o'] },
  { id: 'quit', label: 'Quit Nimrod', scope: 'app', context: 'application', platform: 'linux', defaults: ['ctrl+q'] },
  { id: 'minimize-window', label: 'Minimize window', scope: 'app', context: 'application', platform: 'linux', defaults: [] },
  { id: 'toggle-maximize-window', label: 'Maximize / Restore window', scope: 'app', context: 'application', platform: 'linux', defaults: [] },
  { id: 'close-window', label: 'Close window', scope: 'app', context: 'application', platform: 'linux', defaults: [] },
  { id: 'about', label: 'About Nimrod', scope: 'app', context: 'application', platform: 'linux', defaults: [] },
  { id: 'switch-project', label: 'Switch project…', scope: 'project', context: 'project', defaults: ['primary+shift+t'] },
  { id: 'previous-project', label: 'Previous project', scope: 'project', context: 'project', defaults: ['primary+alt+['] },
  { id: 'next-project', label: 'Next project', scope: 'project', context: 'project', defaults: ['primary+alt+]'] },
  { id: 'project-sidebar', label: 'Toggle project sidebar', scope: 'project', context: 'project', defaults: ['primary+shift+b'] },
  { id: 'close-project', label: 'Close project', scope: 'project', context: 'project', defaults: ['primary+shift+w'] },
  { id: 'close-other-projects', label: 'Close other projects', scope: 'project', context: 'project', defaults: [] },
  { id: 'close-projects-below', label: 'Close projects below', scope: 'project', context: 'project', defaults: [] },
  { id: 'open-recent-project', label: 'Open recent project…', scope: 'project', context: 'project', defaults: ['primary+shift+o'] },
  { id: 'new', label: 'New session', scope: 'project', context: 'project', defaults: ['primary+n'] },
  { id: 'new-with-harness', label: 'New session with harness…', scope: 'project', context: 'project', defaults: [] },
  { id: 'temporary-with-harness', label: 'New temporary session with harness…', scope: 'project', context: 'project', defaults: [] },
  { id: 'temporary', label: 'New temporary session', scope: 'project', context: 'project', defaults: ['primary+shift+n'] },
  { id: 'delete', label: 'Delete session…', scope: 'project', context: 'session', defaults: ['primary+backspace'] },
  { id: 'delete-sessions', label: 'Delete sessions…', scope: 'project', context: 'project', defaults: ['primary+shift+backspace'] },
  { id: 'capture-performance', label: 'Capture performance report', scope: 'project', context: 'project', defaults: [] },
  { id: 'customize-nimrod', label: 'Customize Nimrod…', keywords: 'ui layout templates cards plugins', scope: 'project', context: 'session', defaults: [] },
  { id: 'reload-customizations', label: 'Reload customizations', keywords: 'ui templates layout project bar cards plugins extensions', scope: 'project', context: 'application', defaults: [] },
  { id: 'select-theme', label: 'Select theme…', scope: 'app', context: 'application', defaults: [] },
  { id: 'mcp', label: 'MCP servers…', scope: 'project', context: 'session', defaults: [] },
  { id: 'browse-skills', label: 'Browse skills…', scope: 'project', context: 'session', defaults: [] },
  { id: 'model', label: 'Select model…', scope: 'project', context: 'session', defaults: ['primary+shift+m'] },
  { id: 'thinking', label: 'Select thinking level…', keywords: 'effort reasoning', scope: 'project', context: 'session', defaults: ['primary+shift+e'] },
  { id: 'mode', label: 'Select mode…', keywords: 'interactive plan autopilot', scope: 'project', context: 'session', defaults: [] },
  { id: 'permissions', label: 'Set permissions…', scope: 'project', context: 'session', defaults: [] },
  { id: 'cancel-configuration', label: 'Cancel pending configuration change', scope: 'project', context: 'session', defaults: [] },
  { id: 'context-window', label: 'Select context window…', keywords: 'limit tier long context', scope: 'project', context: 'session', defaults: [] },
  { id: 'palette', label: 'Command palette', scope: 'project', context: 'application', defaults: ['primary+shift+p'] },
  { id: 'pin', label: 'Pin / Unpin session', scope: 'project', context: 'session', defaults: [] },
  { id: 'close', label: 'Close session', scope: 'project', context: 'session', defaults: ['primary+w'] },
  { id: 'sidebar', label: 'Toggle session sidebar', scope: 'project', context: 'project', defaults: ['primary+b'] },
  { id: 'previous', label: 'Previous open session', scope: 'project', context: 'project', defaults: ['primary+shift+['] },
  { id: 'next', label: 'Next open session', scope: 'project', context: 'project', defaults: ['primary+shift+]'] },
  { id: 'settings', label: 'Global Settings…', scope: 'app', context: 'application', defaults: ['primary+,'] },
  { id: 'project-settings', label: 'Project settings…', scope: 'app', context: 'project', defaults: ['primary+shift+,'] },
  { id: 'keybindings', label: 'Edit keybindings…', scope: 'app', context: 'application', defaults: [] },
  { id: 'zoom-in', label: 'Zoom in', scope: 'app', context: 'application', defaults: ['primary+plus'] },
  { id: 'zoom-out', label: 'Zoom out', scope: 'app', context: 'application', defaults: ['primary+-'] },
  { id: 'zoom-reset', label: 'Reset zoom to 100%', scope: 'app', context: 'application', defaults: ['primary+0'] },
  { id: 'recover-draft', label: 'Recover draft…', scope: 'project', context: 'project', defaults: [] },
  { id: 'resume', label: 'Resume session…', scope: 'project', context: 'project', defaults: ['primary+k'] },
  { id: 'switch-session', label: 'Switch session…', scope: 'project', context: 'project', defaults: ['primary+t'] },
  { id: 'new-named', label: 'New named session…', scope: 'project', context: 'project', defaults: ['primary+alt+n'] },
  { id: 'enable-project-extension', label: 'Enable project extension…', scope: 'project', context: 'project', defaults: [] },
  { id: 'disable-project-extension', label: 'Disable project extension', scope: 'project', context: 'project', defaults: [] },
  { id: 'project-extension-keybindings', label: 'Edit project extension keybindings…', scope: 'project', context: 'project', defaults: [] },
  { id: 'rename', label: 'Rename session…', scope: 'project', context: 'session', defaults: ['primary+shift+r'] },
  { id: 'session-notes', label: 'Session notes…', scope: 'project', context: 'session', defaults: [] },
  { id: 'reload', label: 'Reload session', scope: 'project', context: 'session', defaults: ['primary+r'] },
] as const;
export type BuiltinActionDefinition = typeof BUILTIN_ACTIONS[number];
export type ExtensionActionId = `extension-${string}:${string}`;
export type ActionId = BuiltinActionDefinition['id'] | `harness-${string}` | ExtensionActionId;
export type ActionContext = typeof BUILTIN_ACTIONS[number]['context'];
export interface ActionDefinition {
  id: ActionId; label: string; keywords?: string; scope: 'app' | 'project';
  context: ActionContext; defaults: readonly string[]; platform?: 'linux';
}
const actionRegistry: ActionDefinition[] = [...BUILTIN_ACTIONS];
export const ACTIONS: readonly ActionDefinition[] = actionRegistry;
/** Bundled/registered integrations contribute commands through the same bindable registry. */
export function registerHarnessAction(action: Omit<ActionDefinition, 'scope'>): void {
  const existing = actionRegistry.find(candidate => candidate.id === action.id);
  if (existing) {
    if (existing.context !== action.context) throw new Error(`Conflicting action context: ${action.id}`);
    return;
  }
  if (!/^harness-[a-z0-9-]{1,72}$/.test(action.id)) throw new Error('New integration actions must use the harness- namespace');
  actionRegistry.push({ ...action, scope: 'project' });
}
export function registerExtensionAction(action: Omit<ActionDefinition, 'scope'>): () => void {
  if (!/^extension-[a-z0-9-]{1,40}:[a-z0-9-]{1,40}$/.test(action.id) || ACTIONS.some(item => item.id === action.id)) throw new Error('Invalid or duplicate extension action: ' + action.id);
  const entry: ActionDefinition = { ...action, scope: 'project' };
  actionRegistry.push(entry);
  return () => { const index = actionRegistry.indexOf(entry); if (index !== -1) actionRegistry.splice(index, 1); };
}
export function actionsForWindow(window: Window) {
  return ACTIONS.filter(action => !('platform' in action) || /Linux/i.test(window.navigator.platform));
}
export function actionDefinition(id: ActionId) { return ACTIONS.find(action => action.id === id)!; }
export function actionContextAvailable(id: ActionId, context: { project: boolean; sessionActions?: ReadonlySet<string> }): boolean {
  const required = actionDefinition(id).context;
  return required === 'application' || required === 'project' && context.project || required === 'session' && !!context.sessionActions?.has(id);
}
export type KeyOverrides = Record<string, string[]>;
export type KeyChanges = Record<string, string[] | undefined>;
const modifiers = ['primary', 'cmd', 'ctrl', 'alt', 'shift'];
const named = ['backspace', 'delete', 'enter', 'tab', 'space', 'escape', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright', 'home', 'end', 'pageup', 'pagedown', 'plus', '-'];
const reserved = new Set(['q', 'h', 'a', 'c', 'v', 'x', 'z', 'tab']);

/** Stable, layout-aware single keystrokes. Chords and native editing/menu bindings are not editable. */
export function validateBinding(binding: unknown): string {
  if (typeof binding !== 'string' || binding.length > 80 || binding !== binding.toLowerCase()) throw new Error('Use a lowercase shortcut such as primary+shift+n.');
  const parts = binding.split('+'), key = parts.pop()!;
  if (!key || !(key.length === 1 && !/[\s\u0000-\u001f\u007f]/.test(key) || named.includes(key) || /^f([1-9]|1[0-9]|2[0-4])$/.test(key))) throw new Error('Unsupported shortcut key.');
  if (parts.some(part => !modifiers.includes(part)) || new Set(parts).size !== parts.length || parts.join('+') !== modifiers.filter(modifier => parts.includes(modifier)).join('+')) throw new Error('Modifiers must be primary, cmd, ctrl, alt, shift in that order.');
  if (parts.includes('primary') && (parts.includes('cmd') || parts.includes('ctrl'))) throw new Error('Use primary or explicit cmd/ctrl, not both.');
  if (!parts.some(part => ['primary', 'cmd', 'ctrl'].includes(part)) && !/^f\d+$/.test(key)) throw new Error('Use Cmd/Ctrl for application shortcuts; plain typing and Option/Alt text entry are reserved.');
  if (key === '=' || key === 'plus' && parts.includes('shift')) throw new Error('Use plus without Shift for the + / = key.');
  if (!['ctrl+o', 'ctrl+q'].includes(binding) && (reserved.has(key) || key === 'o' && !parts.includes('shift'))) throw new Error('This key is reserved for native menus or text editing.');
  return binding;
}
export function readKeyOverrides(value: unknown): KeyOverrides {
  if (value === undefined) return {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('keybindings must be an object mapping action IDs to shortcut arrays.');
  const result: KeyOverrides = {};
  if (Object.keys(value).length > 256) throw new Error('Too many keybinding actions.');
  for (const [id, bindings] of Object.entries(value)) {
    if (!/^(?:[a-z][a-z0-9-]{0,79}|extension-[a-z0-9-]{1,40}:[a-z0-9-]{1,40})$/.test(id) || !Array.isArray(bindings) || bindings.length > 8) throw new Error('Each action needs an array of up to eight shortcuts.');
    result[id] = bindings.map(validateBinding);
    if (new Set(result[id]).size !== bindings.length) throw new Error(`Duplicate shortcut for ${id}.`);
  }
  // Read compatibility only; do not rewrite settings until this action is edited.
  if (result.reload === undefined && result.restart !== undefined) result.reload = [...result.restart];
  return result;
}
export function bindingsFor(id: ActionId, overrides: KeyOverrides): readonly string[] {
  return overrides[id] ?? (id === 'reload' ? overrides.restart : undefined) ?? actionDefinition(id).defaults;
}
export function isMac(window: Window): boolean { return /Mac|iPhone|iPad/i.test(window.navigator.platform); }
export function shortcutLabel(binding: string, mac: boolean): string {
  return binding.split('+').map(part => ({ primary: mac ? '⌘' : 'Ctrl', cmd: '⌘', ctrl: 'Ctrl', alt: mac ? 'Option' : 'Alt', shift: mac ? '⇧' : 'Shift', backspace: 'Backspace', plus: '+', arrowup: '↑', arrowdown: '↓', arrowleft: '←', arrowright: '→' }[part] ?? (part.length === 1 ? part.toUpperCase() : part[0].toUpperCase() + part.slice(1)))).join('+');
}
function optionBaseKey(event: KeyboardEvent, mac?: boolean): string | undefined {
  // macOS Option changes event.key (Option-N commonly reports Dead/˜), even
  // with Command held. Use the letter/digit code only for that transformed
  // Command-Option case; retain readable layout characters and plain typing.
  if (mac === false || !event.metaKey || !event.altKey || !(event.key === 'Dead' || event.key.length === 1 && !/^[a-z0-9]$/i.test(event.key))) return;
  const code = /^(?:Key([A-Z])|Digit([0-9]))$/.exec(event.code);
  return code ? (code[1] ?? code[2]).toLowerCase() : undefined;
}
function eventKey(event: KeyboardEvent, mac?: boolean): string {
  const optionKey = optionBaseKey(event, mac);
  if (optionKey) return optionKey;
  if (event.code === 'Comma' && [',', '<'].includes(event.key)) return ',';
  if (event.code === 'BracketLeft') return '[';
  if (event.code === 'BracketRight') return ']';
  // Some webviews omit physical codes for shifted punctuation. Normalize only
  // the existing bracket/comma shortcut forms, not plain typing or AltGr input.
  if ((!event.code || event.code === 'Unidentified') && event.shiftKey && !event.altKey && (event.ctrlKey || event.metaKey)) {
    if (event.key === '{') return '[';
    if (event.key === '}') return ']';
    if (event.key === '<') return ',';
  }
  if (event.key === '+' || event.key === '=') return 'plus';
  return event.key === ' ' ? 'space' : event.key.toLowerCase();
}
export function matchesBinding(event: KeyboardEvent, binding: string, mac?: boolean): boolean {
  const parts = binding.split('+'), key = parts.pop()!;
  if (eventKey(event, mac) !== key) return false;
  const primary = parts.includes('primary');
  const primaryMatches = mac === undefined ? event.metaKey !== event.ctrlKey : mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
  if (primary ? !primaryMatches : event.metaKey !== parts.includes('cmd') || event.ctrlKey !== parts.includes('ctrl')) return false;
  // '+' and '=' are the same zoom key, regardless of the Shift used by the layout.
  return event.altKey === parts.includes('alt') && (key === 'plus' || event.shiftKey === parts.includes('shift'));
}
export function recordBinding(event: KeyboardEvent, mac: boolean): string | undefined {
  if (event.isComposing || event.keyCode === 229 || event.repeat || ['Meta', 'Control', 'Shift', 'Alt', 'Unidentified'].includes(event.key)) return;
  if (event.key === 'Dead' && !optionBaseKey(event, mac)) return;
  const parts: string[] = [];
  if (mac ? event.metaKey : event.ctrlKey) parts.push('primary');
  if (!mac && event.metaKey) parts.push('cmd');
  if (mac && event.ctrlKey) parts.push('ctrl');
  if (event.altKey) parts.push('alt');
  if (event.shiftKey && eventKey(event, mac) !== 'plus') parts.push('shift');
  parts.push(eventKey(event, mac));
  const binding = parts.join('+');
  // Persist the explicit Linux exceptions, not the reserved native macOS aliases.
  return validateBinding(!mac && ['primary+o', 'primary+q'].includes(binding) ? binding.replace('primary', 'ctrl') : binding);
}
function equivalent(a: string, b: string, mac: boolean): boolean {
  const normalize = (value: string) => value.replace('primary', mac ? 'cmd' : 'ctrl');
  return normalize(a) === normalize(b);
}
export function bindingConflicts(id: ActionId, bindings: readonly string[], overrides: KeyOverrides, mac: boolean): { id: ActionId; binding: string }[] {
  return ACTIONS.filter(action => action.id !== id && (!mac || !('platform' in action))).flatMap(action => bindingsFor(action.id, overrides).filter(binding => bindings.some(candidate => equivalent(candidate, binding, mac))).map(binding => ({ id: action.id, binding })));
}
export function changeBinding(overrides: KeyOverrides, id: ActionId, bindings: readonly string[] | undefined, reassign: boolean, mac: boolean): KeyChanges {
  const next = bindings ?? ACTIONS.find(action => action.id === id)!.defaults;
  const conflicts = bindingConflicts(id, next, overrides, mac);
  if (conflicts.length && !reassign) throw new Error(`Conflicts with ${[...new Set(conflicts.map(conflict => ACTIONS.find(action => action.id === conflict.id)!.label))].join(', ')}. Choose Reassign to remove the competing bindings.`);
  const changes: KeyChanges = { [id]: bindings === undefined ? undefined : [...bindings] };
  for (const conflict of conflicts) changes[conflict.id] = bindingsFor(conflict.id, overrides).filter(binding => !next.some(candidate => equivalent(candidate, binding, mac)));
  // Editing/resetting Reload retires its legacy key so Reset cannot revive it.
  if ('reload' in changes && overrides.restart !== undefined) changes.restart = undefined;
  return changes;
}

export function installKeybindingDispatch(window: Window, host: {
  read(): KeyOverrides;
  settingsWindow?: boolean;
  actions?: readonly ActionId[];
  enabled(id: ActionId): boolean;
  run(id: ActionId): void | Promise<unknown>;
  error(error: unknown): void;
}) {
  const mac = window.navigator.platform ? isMac(window) : undefined;
  const keydown = (event: KeyboardEvent) => {
    if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
    if (!event.metaKey && !event.ctrlKey && !/^f\d+$/i.test(event.key)) return;
    const overrides = host.read();
    const dialogs = [...window.document.querySelectorAll('dialog[open], #dialog.open')];
    const candidates = actionsForWindow(window).filter(action => (!host.actions || host.actions.includes(action.id)) && (!dialogs.length || (action.scope === 'app' || host.settingsWindow && action.id === 'close') && dialogs.every(dialog => dialog.id === 'settings-page')) && bindingsFor(action.id, overrides).some(binding => matchesBinding(event, binding, mac)));
    if (!candidates.length) return;
    // Consume a configured shortcut even when unavailable/repeated; never fall
    // through to a destructive native editing default such as Cmd-Backspace.
    event.preventDefault(); event.stopImmediatePropagation();
    if (event.repeat) return;
    if (candidates.length > 1) { host.error(new Error('Conflicting keybindings. Review Settings → Keybindings.')); return; }
    const action = candidates[0];
    if (host.enabled(action.id)) {
      try { void Promise.resolve(host.run(action.id)).catch(host.error); } catch (error) { host.error(error); }
    }
  };
  window.addEventListener('keydown', keydown, true);
  return { dispose() { window.removeEventListener('keydown', keydown, true); } };
}
