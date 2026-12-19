import { applicationActions, isApplicationAction, runApplicationAction } from './application-actions';
import { installApplicationNotices } from './application-notices';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { writeText } from '@tauri-apps/plugin-clipboard-manager';
import { parseSettings, parseProjectSettings, type PreferencesSnapshot } from './preferences';
import { applyTheme, readLibrary } from './themes/theme';
import { selectedTheme } from './themes/builtins';
import { DEFAULT_ZOOM } from './zoom';
import { readWindowAppearance } from './window-appearance';
import { installNativeWindowAppearance } from './native-window-appearance';
import { installKeybindingDispatch, readKeyOverrides } from './keybindings';
import { createPopoutPresentation, type PopoutViewSnapshot } from './popout-presentation';
import { applyTypography, readTypography } from './typography';
import './popout.css';
import './utility-button.css';

export async function mountPopout(): Promise<void> {
  const win = window, document = win.document;
  document.body.className = 'code-popout-window';
  document.body.replaceChildren();

  let disposed = false;
  const cleanups = new Set<() => void>();
  const own = (dispose: () => void): boolean => {
    if (disposed) { dispose(); return false; }
    cleanups.add(dispose); return true;
  };
  win.addEventListener('unload', () => {
    disposed = true;
    for (const dispose of cleanups) dispose();
    cleanups.clear();
  }, { once: true });
  let noticeSequence = 0;
  let revision = -1, projectRevision = -1;
  let globalSettings: Record<string, unknown> = {};
  let zoomTask = Promise.resolve();
  const report = (message: unknown) => {
    if (!disposed) notices.report({ id: `reference:${++noticeSequence}`, operation: 'Reference window', message: String(message) });
  };
  const presentation = createPopoutPresentation(win, {
    title: title => { void getCurrentWindow().setTitle(title).catch(report); },
    copy: writeText,
    openLink: href => invoke('open_popout_link', { href }),
    saveTrim: trim => invoke('set_response_popout_trim', { trim }),
    report,
  });
  const notices = installApplicationNotices(win);
  own(presentation.dispose); own(notices.dispose);
  const appearance = installNativeWindowAppearance({
    read: () => readWindowAppearance(globalSettings),
    report: (message, cause = 'native') => { const id = 'window-appearance:' + cause; if (message) notices.report({ id, operation: 'Window appearance', message }); else notices.resolve(id); },
  });
  own(appearance.dispose);
  const settingsDispatch = installKeybindingDispatch(window, {
    actions: ['settings', ...applicationActions(window).map(action => action.id)], read: () => readKeyOverrides(globalSettings.keybindings), enabled: () => true,
    run: id => isApplicationAction(window, id) ? runApplicationAction(id) : invoke('open_global_settings'), error: report,
  });
  own(settingsDispatch.dispose);
  const applyPreferences = (snapshot: PreferencesSnapshot) => {
    if (disposed || snapshot.revision < revision || (snapshot.projectRevision ?? 0) < projectRevision) return;
    try {
      const global = parseSettings(snapshot.text); globalSettings = global;
      applyTypography(document.documentElement, readTypography(global));
      appearance.reload(); // Global appearance still updates if the project's theme is invalid.
      const scale = (global['appearance.zoom'] as number | undefined ?? DEFAULT_ZOOM) / 100;
      zoomTask = zoomTask.then(() => { if (!disposed) return getCurrentWebview().setZoom(scale); }).catch(report);
      revision = snapshot.revision; projectRevision = snapshot.projectRevision ?? 0;
      const settings = { ...global, ...(snapshot.projectText ? parseProjectSettings(snapshot.projectText, global) : {}) };
      const library = readLibrary({ version: 1, selected: settings['appearance.theme'] ?? 'nimrod', imports: settings['appearance.importedThemes'] ?? [] });
      applyTheme(document.documentElement, selectedTheme(library));
    } catch (e) { report(e); }
  };
  try {
    const refreshPreferences = () => invoke<PreferencesSnapshot>('scoped_preferences_snapshot').then(applyPreferences).catch(report);
    if (!own(await listen('nimrod-preferences', () => { if (!disposed) void refreshPreferences(); }))) return;
    if (!own(await listen<string>('nimrod-popout-error', event => report(event.payload)))) return;
    if (!own(await listen<string>('nimrod-link-error', event => {
      if (!disposed) notices.report({ id: `link:${++noticeSequence}`, operation: 'Open link', message: event.payload });
    }, { target: { kind: 'WebviewWindow', label: getCurrentWindow().label } }))) return;
    await refreshPreferences();
    if (disposed) return;
    const snapshot = await invoke<PopoutViewSnapshot>('code_popout_snapshot');
    if (disposed) return;
    presentation.show(snapshot);
    const close = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && !event.shiftKey && event.key.toLowerCase() === 'w') {
        event.preventDefault(); void getCurrentWindow().close().catch(report);
      }
    };
    win.addEventListener('keydown', close);
    own(() => win.removeEventListener('keydown', close));
  } catch (e) { report(`Could not open snapshot: ${e}`); }
}
