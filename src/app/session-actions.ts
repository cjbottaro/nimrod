import type { HarnessAction as SessionAction } from '../harness-contract';
import type { installCommandPalette } from '../command-palette';
import { ACTIONS } from '../keybindings';
import { availableSessionActions } from '../session-actions';
import { invocableSkillCommands } from '../session-commands';
import { withNimrodExtensionSkill } from '../nimrod-extension-skill';
import { mcpAction } from '../mcp-inspector';
import { pickConfiguration } from '../configuration-picker';
import { blocked, isConnected, locked, type ProjectWindow, type Tab, type WindowNotices } from './project-session';

/** Palette, shortcuts and conversation controls dispatch the same live
 * contributions. Pending selections are held by the originating session. */
export function sessionActionDispatch(scope: ProjectWindow, notices: WindowNotices,
  palette: Pick<ReturnType<typeof installCommandPalette>, 'startSelection'>) {
  const { tabs } = scope;
  function sessionCommands(tab: Tab) {
    return sessionActions(tab).filter(action => ACTIONS.some(registered => registered.id === action.id))
      // A permission command owns its own argument picker. Release the palette
      // before dispatch, just as for a shortcut or a bare slash command.
      .map(action => ({ ...action, next: action.id !== 'cancel-configuration' && (action.id !== 'permissions' || !!action.configurationSetting),
        run: () => runSessionAction(tab, action.id) }));
  }

  function cancelConfiguration(tab: Tab, key?: string): void {
    if (!tabs.includes(tab) || tab.ended || tab.closing || tab.reloading || tab.deleting || blocked(tab)) return;
    const configuration = sessionConfiguration(tab);
    const target = key ?? configuration?.operations.find(operation => operation.cancellable)?.key;
    if (target) {
      if (tab.integration.commands.operations.some(operation => operation.key === target)) tab.integration.commands.cancel(target);
      else configuration?.cancel?.(target);
    }
  }

  async function pickConfigurationCancellation(tab: Tab): Promise<void> {
    const configuration = sessionConfiguration(tab);
    const operations = configuration?.operations.filter(operation => operation.cancellable) || [];
    if (operations.length <= 1) { if (operations[0]) cancelConfiguration(tab, operations[0].key); return; }
    const request = palette.startSelection('Cancel pending configuration change', () => { void pickConfigurationCancellation(tab); });
    if (!request) return;
    tab.cancelPreference?.(); tab.cancelPreference = request.cancel;
    try {
      const key = await request.chooseItems(operations.map(operation => ({ id: operation.key, label: operation.title, detail: operation.text })));
      if (key && tab.cancelPreference === request.cancel && sessionConfiguration(tab) === configuration) cancelConfiguration(tab, key);
    } finally { request.finish(); if (tab.cancelPreference === request.cancel) tab.cancelPreference = undefined; }
  }

  function sessionConfiguration(tab: Tab) { return tab.integration.configuration.current(); }

  function sessionActions(tab: Tab): readonly SessionAction[] {
    if (!tab.project.availability.available()) return [];
    const actions = availableSessionActions(tab.integration, () => pickConfigurationCancellation(tab));
    if (!isConnected(tab)) return actions;
    const mcp = tab.integration.mcp;
    return [...actions,
      ...(mcp && !locked(tab) ? [{ ...mcpAction, run: mcp.run }] : []),
      ...(invocableSkills(tab).length ? [{ id: 'browse-skills' as const, label: 'Browse skills…', detail: 'Find a skill and insert it before your draft text', run: () => browseSkills(tab) }] : []),
    ];
  }

  function invocableSkills(tab: Tab) {
    return invocableSkillCommands(withNimrodExtensionSkill(tab.integration.commands.catalog()));
  }

  async function browseSkills(tab: Tab): Promise<void> {
    const token = tab.token, lifetime = tab.view.userTextLifetime;
    const valid = () => !scope.unloading && scope.presented === tab && tabs.includes(tab) && isConnected(tab)
      && !scope.settingsOpen && !locked(tab) && token === tab.token && lifetime === tab.view.userTextLifetime;
    if (!valid()) return;
    const request = palette.startSelection('Browse skills', () => { void browseSkills(tab); }, message => {
      if (valid()) notices.report({ id: notices.nextId(`${tab.id}:browse-skills`), owner: tab.id, operation: 'Browse skills', message });
    });
    if (!request) return;
    tab.cancelPreference?.(); tab.cancelPreference = request.cancel;
    try {
      const skills = invocableSkills(tab).sort((a, b) => a.name.localeCompare(b.name));
      const name = await request.chooseItems(skills.map(skill => ({ id: skill.name, label: `/${skill.name}`, detail: skill.description })),
        undefined, skills.length ? undefined : 'No invocable skills are currently reported by this session.');
      if (!name || !valid() || tab.cancelPreference !== request.cancel) return;
      if (!invocableSkills(tab).some(skill => skill.name === name)) {
        request.error('This skill is no longer available. Your draft was kept.');
        return;
      }
      const error = tab.view.stageSlashCommand(`/${name}`);
      if (error) request.error(error);
    } finally {
      request.finish();
      if (tab.cancelPreference === request.cancel) tab.cancelPreference = undefined;
    }
  }

  async function runSessionAction(tab: Tab, id: SessionAction['id']): Promise<void> {
    if (!tabs.includes(tab) || tab.closing || tab.reloading || tab.deleting) return;
    const action = sessionActions(tab).find(action => action.id === id);
    if (!action) return;
    if (action.run) return action.run();
    if (typeof action.configurationSetting === 'string') return pickConfigurationSetting(tab, action.configurationSetting, action.label.replace(/…$/, ''));
    throw new Error('Advertised session action has no implementation');
  }

  async function pickConfigurationSetting(tab: Tab, setting: string, operation: string): Promise<void> {
    const request = palette.startSelection(operation, () => { void pickConfigurationSetting(tab, setting, operation); }, message => {
      if (tabs.includes(tab) && !tab.closing) notices.report({ id: notices.nextId(`${tab.id}:preference`), owner: tab.id, operation, message });
    });
    if (!request) return;
    const configuration = sessionConfiguration(tab);
    if (!configuration || tab.ended || tab.closing || tab.reloading || tab.deleting || blocked(tab)) { request.error('Resume this session before changing its configuration.'); return; }
    tab.cancelPreference?.(); tab.cancelPreference = request.cancel;
    const valid = () => tabs.includes(tab) && sessionConfiguration(tab) === configuration && tab.cancelPreference === request.cancel
      && !tab.ended && !tab.closing && !tab.reloading && !tab.deleting;
    try {
      await pickConfiguration(configuration, setting,
        (options, current) => request.chooseItems(options.map(option => ({ id: option.value, label: option.label, detail: option.detail, keywords: option.keywords })), current), valid);
    } catch (error) { if (valid()) request.error(String(error)); }
    finally { request.finish(); if (tab.cancelPreference === request.cancel) tab.cancelPreference = undefined; }
  }

  return { sessionCommands, sessionActions, runSessionAction, cancelConfiguration };
}
