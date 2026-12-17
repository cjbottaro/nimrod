import { batch, createMemo, createRenderEffect, createRoot, createSignal, on, onCleanup } from 'solid-js';
import { writeText } from '@tauri-apps/plugin-clipboard-manager';
import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { installApplicationNotices } from './application-notices';
import { installPreferences, type ProjectSettingKey } from './preferences';
import { installSettings, installRuntimeSettings, type RuntimeField } from './settings';
import { installSettingsNavigation } from './settings-navigation';
import { installSidebarResize } from './sidebar-resize';
import { installKeybindingEditor } from './keybinding-editor';
import { isMac } from './keybindings';
import { installThemes } from './themes/picker';
import { installZoom } from './zoom';
import { installSettingsChoiceControls, type ChooseSetting } from './settings-choice-controls';
import { installModalMotion, showModal, closeModal } from './modal-motion';
import { applyModalAnimation, type ModalAnimationStyle } from './modal-animation';
import { updateRangeFill } from './range-input';
import { pixelCapabilities } from './modal-pixel-surface';
import { DEFAULT_MODAL_DURATIONS, DEFAULT_PIXEL_OPTIONS, DEFAULT_SCAN_SPEEDS, isScanStyle } from './modal-animation-defaults';
import { installNativeWindowAppearance } from './native-window-appearance';
import { installPerformanceDiagnostics } from './performance-diagnostics';
import { createTranscriptLog } from './transcript-logs';
import { createDiagnosticLog } from './diagnostic-logs';
import type { NotificationDispatch } from './notifications';
import { installTypography } from './typography-controls';
import type { InstalledFont } from './font-picker';

export function installSettingsSurface(preferences: Awaited<ReturnType<typeof installPreferences>>, notices: ReturnType<typeof installApplicationNotices>, global = false, harnesses: readonly { id: string; label: string }[] = [], openButton?: HTMLButtonElement) {
  return createRoot(dispose => {
    try { return mountSettingsSurface(preferences, notices, global, harnesses, openButton, dispose); }
    catch (error) { dispose(); throw error; }
  });
}

function mountSettingsSurface(
  preferences: Awaited<ReturnType<typeof installPreferences>>,
  notices: ReturnType<typeof installApplicationNotices>,
  global: boolean, harnesses: readonly { id: string; label: string }[],
  openButton: HTMLButtonElement | undefined, dispose: () => void,
) {
  const events = new document.defaultView!.AbortController();
  const { signal } = events;
  // Native snapshots include bookkeeping as well as Settings. Fan out through
  // value projections so unrelated broadcasts never repaint or cancel a draft.
  const [revision, invalidate] = createSignal(0);
  const preference = <T>(read: () => T) => createMemo<T, undefined>(() => {
    revision();
    return read();
  }, undefined, {
    equals: (a, b) => Object.is(a, b) || typeof a === 'object' && JSON.stringify(a) === JSON.stringify(b),
  });
  const watch = <T>(read: () => T, reload: () => void) => {
    createRenderEffect(on(preference(read), reload, { defer: true }));
  };
  const required = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
  let unloading = false, noticeSequence = 0;
  onCleanup(() => { unloading = true; events.abort(); });
  let chooseSetting: ChooseSetting = async () => undefined;
  let choiceControls: ReturnType<typeof installSettingsChoiceControls> | undefined;
  const feedback = (id: string, operation: string) => (message?: string) => {
    if (message) notices.report({ id, operation, message }); else notices.resolve(id);
  };
  const persistenceError = feedback('settings-storage', 'Save Settings layout');
  const settings = installSettings(window, required<HTMLDialogElement>('settings-page'), openButton ?? required<HTMLButtonElement>('open-settings'), required<HTMLButtonElement>('settings-back'), false, {
    canOpen: () => global || !!preferences.projectPath,
    unavailable: () => { void invoke('open_global_settings').catch(error => feedback('open-settings', 'Open Settings')(String(error))); },
    closeWindow: global ? () => { void getCurrentWindow().close().catch(error => feedback('close-settings', 'Close Settings')(String(error))); } : undefined,
  });
  onCleanup(() => settings.dispose());
  const keybindingEditor = installKeybindingEditor(window, required('settings-page').querySelector<HTMLElement>('.settings-content')!, {
    read: () => preferences.keybindings(),
    save: (id, bindings, reassign) => preferences.saveKeybinding(id, bindings, reassign, isMac(window)),
    resetAll: global ? () => preferences.resetKeybindings() : undefined,
    error: feedback('keybindings', 'Edit keybindings'),
  }, global ? undefined : action => action.id.startsWith('extension-'));
  onCleanup(() => keybindingEditor.dispose());
  if (!global) {
    for (const category of ['notifications', 'diagnostics', 'keybindings']) required('settings-category-' + category).hidden = true;
    required('settings-translucency').hidden = true;
    required('settings-zoom').hidden = true;
    required('settings-typography').hidden = true;
    required('settings-send-auto-follow').hidden = true;
    required('settings-modal-animation').hidden = true;
  }
  required('settings-category-extensions').hidden = global;
  required('card-plugin-status').hidden = !global;
  required('settings-project-inheritance').hidden = global;
  required('settings-project-file').hidden = global;
  required('settings-state-file').hidden = !global;
  const settingsNavigation = installSettingsNavigation(required<HTMLDialogElement>('settings-page'));
  onCleanup(() => settingsNavigation.dispose());
  const typography = installTypography(document.documentElement, {
    read: () => preferences.typography(),
    save: values => preferences.saveTypography(values),
    reset: () => preferences.resetTypography(),
    fonts: () => invoke<InstalledFont[]>('installed_fonts'),
    report: (cause, message) => feedback('typography:' + cause, 'Typography')(message),
  }, global);
  onCleanup(() => typography.dispose());
  const settingsSidebarWidthKey = 'nimrod.settings.sidebar.width';
  const settingsSidebarResize = installSidebarResize(window, {
    layout: required('settings-layout'), sidebar: required('settings-sidebar'),
    handle: required('settings-resizer'), toggle: required('settings-back'),
  }, {
    read: () => preferences.readState(settingsSidebarWidthKey),
    save: width => { void preferences.saveState(settingsSidebarWidthKey, width).catch(persistenceError); },
  }, {
    widthProperty: '--settings-sidebar-width', minWidth: 160, maxWidth: 360,
    defaultWidth: () => 220, maxAvailableWidth: available => Math.min(available * .45, Math.max(0, available - 240)),
    active: () => settings.isOpen, allowedDialog: required<HTMLDialogElement>('settings-page'),
  });
  onCleanup(() => settingsSidebarResize.dispose());
  const runtimeKeys: Record<RuntimeField, ProjectSettingKey> = { pi: 'runtime.piPath', node: 'runtime.nodePath', copilot: 'runtime.copilotPath', codex: 'runtime.codexPath', claude: 'runtime.claudePath' };
  required('runtime-inheritance-hint').hidden = global;
  if (!global) for (const id of ['pi-path', 'node-path', 'copilot-path', 'codex-path', 'claude-path']) {
    const field = required<HTMLInputElement>(id);
    field.required = false;
    field.setAttribute('aria-describedby', 'runtime-inheritance-hint');
  }
  const [runtimeDefaults, setRuntimeDefaults] = createSignal<{ pi: string; node: string }>();
  const runtime = installRuntimeSettings({
    form: required<HTMLFormElement>('runtime-settings'), fields: required<HTMLFieldSetElement>('runtime-fields'),
    pi: required<HTMLInputElement>('pi-path'), node: required<HTMLInputElement>('node-path'), copilot: required<HTMLInputElement>('copilot-path'), codex: required<HTMLInputElement>('codex-path'), claude: required<HTMLInputElement>('claude-path'), status: required('runtime-status'),
  }, {
    read: () => runtimeDefaults() ? preferences.runtime(runtimeDefaults()!) : null,
    save: async (paths, fields) => {
      await preferences.saveRuntime(paths, fields);
      return preferences.runtime(runtimeDefaults() ?? paths);
    },
    project: global ? undefined : {
      overridden: key => preferences.isOverridden(runtimeKeys[key]),
      inherited: () => preferences.runtime(runtimeDefaults()!, 'global'),
      clear: async key => {
        await preferences.useGlobal(runtimeKeys[key]);
        return preferences.runtime(runtimeDefaults()!);
      },
    },
    error: (message, field) => feedback(field ? 'runtime:' + field : 'runtime', 'Save runtime paths')(message),
  });
  onCleanup(() => runtime.dispose());
  let selectTheme = () => {};
  const themePicker = required<HTMLButtonElement>('theme-picker');
  const themes = installThemes({
    root: document.documentElement,
    select: themePicker, current: required('theme-current'),
    importButton: required<HTMLButtonElement>('theme-import'), removeButton: required<HTMLButtonElement>('theme-remove'), file: required<HTMLInputElement>('theme-file'),
    notice: required('theme-notice'), noticeText: required('theme-notice-text'), dismiss: required<HTMLButtonElement>('theme-notice-dismiss'),
  }, {
    read: () => preferences.theme(),
    save: library => preferences.saveTheme(library), newId: () => `import-${crypto.randomUUID()}`,
    error: feedback('themes', 'Color theme'),
    libraryEdits: global,
    selectTheme: () => {
      // WebKit need not focus buttons on pointer activation. The nested
      // palette captures its opener from the active element.
      themePicker.focus({ preventScroll: true });
      selectTheme();
    },
  });
  onCleanup(() => themes.dispose());
  if (!global) required('theme-library-actions').hidden = true;
  if (!global) required('theme-hint').hidden = true;
  const appearance = installNativeWindowAppearance({
    read: () => preferences.windowAppearance(),
    save: patch => preferences.saveWindowAppearance(patch),
    report: (message, cause = 'native') => feedback('window-appearance:' + cause, 'Window appearance')(message),
  }, global ? {
    opacity: required<HTMLInputElement>('background-opacity'), value: required<HTMLOutputElement>('background-opacity-value'),
    blur: required<HTMLInputElement>('background-blur'),
    blurValue: required<HTMLOutputElement>('background-blur-value'),
    blurGroup: required('settings-background-blur'), hint: required('translucency-hint'),
  } : undefined);
  onCleanup(() => appearance.dispose());
  const zoom = installZoom(window, required<HTMLButtonElement>('zoom-level'), required('zoom-error'), {
    read: () => preferences.zoom(), save: percent => preferences.saveZoom(percent),
    apply: scale => getCurrentWebview().setZoom(scale),
    error: feedback('zoom', 'App zoom'), present: () => choiceControls?.paint(),
  }, false);
  onCleanup(() => zoom.dispose());
  function bindToggle(
    input: HTMLInputElement, read: () => boolean, save: (value: boolean) => Promise<void>,
    id: string, operation: string, report?: (success: boolean) => void,
  ) {
    const enabled = preference(read);
    const [pending, setPending] = createSignal<boolean>();
    createRenderEffect(() => { input.checked = pending() ?? enabled(); });
    createRenderEffect(() => { input.disabled = pending() !== undefined; });
    input.addEventListener('change', () => {
      if (pending() !== undefined) return;
      setPending(input.checked);
      void save(input.checked).then(() => {
        if (!unloading) { notices.resolve(id); report?.(true); }
      }).catch(error => {
        if (!unloading) { notices.report({ id, operation, message: String(error) }); report?.(false); }
      }).finally(() => setPending(undefined));
    }, { signal });
    return enabled;
  }
  const transcriptLogPicker = required<HTMLInputElement>('transcript-logs-mode');
  const transcriptLogStatus = required('transcript-logs-status');
  const [transcriptLogPath, setTranscriptLogPath] = createSignal('');
  const [transcriptLogFailure, setTranscriptLogFailure] = createSignal('');
  const [transcriptLogLoss, setTranscriptLogLoss] = createSignal('');
  const transcriptLog = createTranscriptLog({
    write: (lines, captureId) => invoke('append_transcript_logs', { lines, captureId }),
    failure: message => {
      if (unloading) return;
      setTranscriptLogFailure(message);
      notices.report({ id: 'transcript-logs', operation: 'Record transcript debug logs', message });
    },
    recovered: () => { if (unloading) return; batch(() => { setTranscriptLogFailure(''); setTranscriptLogLoss(''); }); notices.resolve('transcript-logs'); notices.resolve('transcript-log-loss'); },
    dropped: count => {
      if (unloading) return;
      setTranscriptLogLoss(`Transcript logging dropped ${count} diagnostic records. Capture is incomplete; session processing is unaffected.`);
      notices.report({ id: 'transcript-log-loss', operation: 'Transcript debug logs', severity: 'warning', message: transcriptLogLoss() });
    },
  });
  let unlistenLogErrors: UnlistenFn | undefined;
  onCleanup(() => { transcriptLog.dispose(); unlistenLogErrors?.(); });
  void listen<{ captureId: string; message: string }>('transcript-log-error', event => {
    if (!unloading) transcriptLog.writeFailed(event.payload.captureId, event.payload.message);
  }).then(unlisten => {
    if (unloading) unlisten(); else unlistenLogErrors = unlisten;
  }).catch(error => {
    if (!unloading) notices.report({ id: 'transcript-log-monitor', operation: 'Monitor transcript logging', message: String(error) });
  });
  const transcriptLogEnabled = bindToggle(transcriptLogPicker, () => preferences.transcriptLogEnabled(), value => preferences.saveTranscriptLog(value),
    'transcript-logs-settings', 'Save transcript debug logging setting');
  createRenderEffect(on(transcriptLogEnabled, enabled => transcriptLog.setEnabled(enabled && !global)));
  createRenderEffect(() => {
    const enabled = transcriptLogEnabled();
    transcriptLogStatus.textContent = transcriptLogFailure() || transcriptLogLoss() || `${enabled ? 'Transcript debug logging enabled for project windows.' : 'Transcript debug logging is off; existing logs are retained.'}${transcriptLogPath() ? ` Logs: ${transcriptLogPath()}` : ''}`;
  });
  void invoke<string>('transcript_logs_directory').then(path => {
    if (!unloading) setTranscriptLogPath(path);
  }).catch(error => {
    if (!unloading) notices.report({ id: 'transcript-logs-path', operation: 'Locate transcript debug logs', message: String(error) });
  });
  const diagnosticLogPicker = required<HTMLInputElement>('diagnostic-logs-mode');
  const diagnosticLogStatus = required('diagnostic-logs-status');
  const [diagnosticLogPath, setDiagnosticLogPath] = createSignal('');
  const [diagnosticLogFailure, setDiagnosticLogFailure] = createSignal('');
  const [diagnosticLogLoss, setDiagnosticLogLoss] = createSignal('');
  const diagnosticLog = createDiagnosticLog({
    write: (lines, captureId) => invoke('append_diagnostic_logs', { lines, captureId }),
    failure: message => {
      if (unloading) return;
      setDiagnosticLogFailure(message);
      notices.report({ id: 'diagnostic-logs', operation: 'Record diagnostic logs', message });
    },
    recovered: () => { if (unloading) return; batch(() => { setDiagnosticLogFailure(''); setDiagnosticLogLoss(''); }); notices.resolve('diagnostic-logs'); notices.resolve('diagnostic-log-loss'); },
    dropped: count => {
      if (unloading) return;
      setDiagnosticLogLoss(`Diagnostic logging dropped ${count} records. Capture is incomplete; session processing is unaffected.`);
      notices.report({ id: 'diagnostic-log-loss', operation: 'Diagnostic logs', severity: 'warning', message: diagnosticLogLoss() });
    },
  });
  let unlistenDiagnosticErrors: UnlistenFn | undefined;
  onCleanup(() => { diagnosticLog.dispose(); unlistenDiagnosticErrors?.(); });
  void listen<{ captureId: string; message: string }>('diagnostic-log-error', event => {
    if (!unloading) diagnosticLog.writeFailed(event.payload.captureId, event.payload.message);
  }).then(unlisten => {
    if (unloading) unlisten(); else unlistenDiagnosticErrors = unlisten;
  }).catch(error => {
    if (!unloading) notices.report({ id: 'diagnostic-log-monitor', operation: 'Monitor diagnostic logging', message: String(error) });
  });
  const diagnosticLogEnabled = bindToggle(diagnosticLogPicker, () => preferences.diagnosticLogEnabled(), value => preferences.saveDiagnosticLog(value),
    'diagnostic-logs-settings', 'Save diagnostic logging setting');
  createRenderEffect(on(diagnosticLogEnabled, enabled => diagnosticLog.setEnabled(enabled && !global)));
  createRenderEffect(() => {
    const enabled = diagnosticLogEnabled();
    diagnosticLogStatus.textContent = diagnosticLogFailure() || diagnosticLogLoss() || `${enabled ? 'Diagnostic logging enabled for project windows. Resume or Reload to capture a complete connection.' : 'Diagnostic logging is off; existing logs are retained.'}${diagnosticLogPath() ? ` Logs: ${diagnosticLogPath()}` : ''}`;
  });
  void invoke<string>('diagnostic_logs_directory').then(path => {
    if (!unloading) setDiagnosticLogPath(path);
  }).catch(error => {
    if (!unloading) notices.report({ id: 'diagnostic-logs-path', operation: 'Locate diagnostic logs', message: String(error) });
  });
  const performanceDiagnostics = installPerformanceDiagnostics(window, () => ({
    userAgent: navigator.userAgent.slice(0, 512), fieldSizing: window.CSS?.supports('field-sizing', 'content') ?? false,
    zoom: Number(preferences.zoom()), devicePixelRatio: window.devicePixelRatio, hardwareConcurrency: navigator.hardwareConcurrency || 0,
    appearance: {
      backgroundOpacity: preferences.windowAppearance().opacity,
      frostedBackground: preferences.windowAppearance().blur > 0,
      backgroundBlur: preferences.windowAppearance().blur,
      area: 'window',
      ...appearance.diagnostics(),
    },
  }));
  onCleanup(() => performanceDiagnostics.dispose());
  const performancePicker = required<HTMLInputElement>('performance-mode');
  const performanceCapture = required<HTMLButtonElement>('performance-capture');
  const performanceStatus = required('performance-status');
  const [capturingPerformance, setCapturingPerformance] = createSignal(false);
  let performancePath: string | undefined;
  const performanceEnabled = bindToggle(performancePicker, () => preferences.performanceEnabled(), value => preferences.savePerformance(value),
    'performance-settings', 'Save performance diagnostics setting');
  createRenderEffect(on(performanceEnabled, enabled => {
    performanceDiagnostics.setEnabled(enabled && !global);
    performanceStatus.textContent = enabled ? 'Timing diagnostics enabled. Capture when the app feels slow.' : 'Performance diagnostics are off.';
  }));
  createRenderEffect(() => { performanceCapture.disabled = !performanceEnabled() || capturingPerformance(); });
  async function capturePerformance(copyPath = false): Promise<void> {
    if (capturingPerformance()) return;
    setCapturingPerformance(true);
    performanceStatus.textContent = 'Capturing five more seconds of timing data…';
    if (!global) notices.report({ id: 'performance-capture', operation: 'Capture performance report', message: performanceStatus.textContent, severity: 'info' });
    try {
      const report = await performanceDiagnostics.capture();
      if (unloading) return;
      if (!report) { performanceStatus.textContent = 'Capture cancelled; timing buffer cleared.'; notices.resolve('performance-capture'); return; }
      performanceStatus.textContent = 'Saving performance report…';
      const path = await invoke<string>('write_performance_report', { report });
      if (unloading) return;
      performancePath = path;
      performanceStatus.textContent = `Report saved: ${path}`;
      notices.report({ id: 'performance-capture', operation: 'Capture performance report', message: `Report saved: ${path}`, severity: 'info' });
      if (copyPath) {
        try {
          await writeText(path);
          if (!unloading) {
            notices.resolve('performance-copy');
            performanceStatus.textContent = `Report saved: ${path} · Path copied to clipboard.`;
            notices.report({ id: 'performance-capture', operation: 'Capture performance report', message: performanceStatus.textContent, severity: 'info' });
          }
        } catch (error) {
          if (!unloading) notices.report({ id: 'performance-copy', operation: 'Copy performance report path',
            message: `Report saved: ${path}. Could not copy its path: ${String(error)}` });
        }
      }
    } catch (error) {
      if (!unloading) {
        performanceStatus.textContent = '';
        notices.report({ id: 'performance-capture', operation: 'Capture performance report', message: String(error) });
      }
    } finally { setCapturingPerformance(false); }
  }
  performanceCapture.addEventListener('click', () => { void capturePerformance(); }, { signal });
  const modalMotion = installModalMotion(document);
  onCleanup(() => modalMotion.dispose());
  const animationStyle = required<HTMLButtonElement>('modal-animation-style');
  const animationDuration = required<HTMLInputElement>('modal-animation-duration');
  const animationDurationValue = required<HTMLOutputElement>('modal-animation-duration-value');
  const animationPreview = required<HTMLDialogElement>('modal-animation-preview-dialog');
  onCleanup(() => { if (animationPreview.open) closeModal(animationPreview); });
  const [savingAnimation, setSavingAnimation] = createSignal(0);
  const [pendingStyle, setPendingStyle] = createSignal<ModalAnimationStyle>();
  const animation = preference(() => preferences.modalAnimation(pendingStyle()));
  const style = createMemo(() => animation().style);
  const scan = createMemo(() => isScanStyle(style()));
  const pixelInputs = { pixelSize: required<HTMLInputElement>('modal-pixel-size'), pixelBlur: required<HTMLInputElement>('modal-pixel-blur') };
  const pixelFade = required<HTMLInputElement>('modal-pixel-fade');
  const pixelSupport = pixelCapabilities(window.CSS);
  pixelInputs.pixelBlur.disabled = !pixelSupport.blur; pixelFade.disabled = !pixelSupport.fade;
  required('modal-pixel-hint').textContent = 'Text and content inside each hard-edged tile sharpen and fade in. Larger panels may coarsen the grid to keep at most 96 tiles.'
    + (!pixelSupport.blur ? ' Content blur is unavailable in this renderer.' : '')
    + (!pixelSupport.fade ? ' Per-tile fading is unavailable in this renderer.' : '');
  createRenderEffect(on(animation, value => applyModalAnimation(document.documentElement, value)));
  createRenderEffect(() => { animationStyle.disabled = savingAnimation() > 0; });
  createRenderEffect(on(style, style => {
    animationStyle.value = style; choiceControls?.paint();
    const scan = isScanStyle(style);
    required('modal-animation-options').hidden = style === 'none';
    required('modal-pixel-options').hidden = style !== 'pixel';
    required('modal-animation-hint').textContent = (style === 'crt'
      ? 'A theme-accent horizontal line expands up and down like a CRT powering on.'
      : style === 'hologram' ? 'A glowing scan line reveals the panel from top to bottom, with a soft trailing glow and no flicker.'
      : style === 'pixel' ? 'Chunky shuffled tiles assemble into the panel, then dissolve away on close.'
      : style === 'subtle' ? 'A short fade, lift and gentle scale.' : 'Dialogs appear and disappear instantly; your duration is remembered.')
      + (style === 'crt' || style === 'hologram'
        ? ' Speed is independent of modal size; closing scans 25% faster. Filtering retargets the reveal without restarting it.'
        : style === 'pixel' ? ' Closing reverses the tiles without fading the panel and takes 20% less time.'
        : style === 'subtle' ? ' Dismissal is 25% faster.' : '')
      + (scan ? ` Default scan speed: ${DEFAULT_SCAN_SPEEDS[style as 'crt' | 'hologram']} px/s.` : ` Default duration: ${DEFAULT_MODAL_DURATIONS[style]} ms.`)
      + ' Reduced motion disables animations.';
  }));
  createRenderEffect(() => {
    animationDuration.step = scan() ? '50' : '10';
    required('modal-animation-value-label').textContent = scan() ? 'Scan speed (pixels/second)' : 'Duration (milliseconds)';
  });

  async function saveModalAnimation(values: Parameters<typeof preferences.saveModalAnimation>[0]): Promise<void> {
    const noticeId = 'modal-animation-settings:' + Object.keys(values).sort().join('+');
    setSavingAnimation(n => n + 1);
    try {
      await preferences.saveModalAnimation(values);
      if (!unloading) notices.resolve(noticeId);
    } catch (error) {
      if (!unloading) notices.report({ id: noticeId, operation: 'Save modal animation', message: String(error) });
    } finally {
      setSavingAnimation(n => n - 1);
    }
  }
  const changeAnimationStyle = () => {
    const next = animationStyle.value as ModalAnimationStyle;
    setPendingStyle(next);
    void saveModalAnimation({ style: next }).finally(() => setPendingStyle(undefined));
  };
  animationStyle.addEventListener('change', changeAnimationStyle, { signal });

  // Range widgets retain their native drag/keyboard behavior. A local draft
  // owns only its field until change settles; newer input supersedes a save.
  type RangeKey = 'duration' | 'scanSpeed' | 'pixelSize' | 'pixelBlur';
  function range(input: HTMLInputElement, key: () => RangeKey, read: () => number, paint: () => void) {
    const saved = createMemo(() => read());
    const [draft, setDraft] = createSignal<{ key: RangeKey; value: number }>();
    createRenderEffect(() => {
      const edit = draft();
      const next = String(edit && edit.key === key() ? edit.value : saved());
      if (input.value !== next) input.value = next;
      updateRangeFill(input);
      paint();
    });
    input.addEventListener('input', () => setDraft({ key: key(), value: input.valueAsNumber }), { signal });
    input.addEventListener('change', () => {
      if (input === animationDuration && !input.reportValidity()) return;
      const edit = { key: key(), value: input.valueAsNumber };
      setDraft(edit);
      void saveModalAnimation({ [edit.key]: edit.value }).finally(() => {
        if (draft() === edit) setDraft(undefined);
      });
    }, { signal });
  }
  range(animationDuration, () => scan() ? 'scanSpeed' : 'duration',
    () => scan() ? animation().scanSpeed! : animation().duration, () => {
      animationDurationValue.value = `${animationDuration.value} ${scan() ? 'px/s' : 'ms'}`;
      animationDuration.setAttribute('aria-valuetext', `${animationDuration.value} ${scan() ? 'pixels per second' : 'milliseconds'}`);
    });
  range(pixelInputs.pixelSize, () => 'pixelSize', () => animation().pixelSize ?? DEFAULT_PIXEL_OPTIONS.pixelSize, () => {
    required<HTMLOutputElement>('modal-pixel-size-value').value = `${pixelInputs.pixelSize.value} px target`;
    pixelInputs.pixelSize.setAttribute('aria-valuetext', `${pixelInputs.pixelSize.value} pixels target`);
  });
  range(pixelInputs.pixelBlur, () => 'pixelBlur', () => animation().pixelBlur ?? DEFAULT_PIXEL_OPTIONS.pixelBlur, () => {
    required<HTMLOutputElement>('modal-pixel-blur-value').value = Number(pixelInputs.pixelBlur.value) === 0 ? 'Off' : `${pixelInputs.pixelBlur.value} px`;
    pixelInputs.pixelBlur.setAttribute('aria-valuetext', `${pixelInputs.pixelBlur.value} pixels content blur`);
  });
  const [fadeDraft, setFadeDraft] = createSignal<{ value: boolean }>();
  const fade = createMemo(() => fadeDraft()?.value ?? animation().pixelFade ?? DEFAULT_PIXEL_OPTIONS.pixelFade);
  createRenderEffect(() => { pixelFade.checked = fade(); });
  pixelFade.addEventListener('change', () => {
    const edit = { value: pixelFade.checked };
    setFadeDraft(edit);
    void saveModalAnimation({ pixelFade: edit.value }).finally(() => { if (fadeDraft() === edit) setFadeDraft(undefined); });
  }, { signal });
  required('modal-animation-preview').addEventListener('click', () => {
    if (!animationPreview.open) showModal(animationPreview);
  }, { signal });

  function bindChoice<T extends string>(
    id: string, read: () => T, save: (value: T) => Promise<void>, noticeId: string, operation: string,
  ) {
    const button = required<HTMLButtonElement>(id);
    const saved = preference(read);
    const [draft, setDraft] = createSignal<{ value: T }>();
    createRenderEffect(() => {
      button.value = draft()?.value ?? saved();
      choiceControls?.paint();
    });
    if (id !== 'default-harness') createRenderEffect(() => { button.disabled = !!draft(); });
    const change = () => {
      const edit = { value: button.value as T };
      setDraft(edit);
      void save(edit.value).then(() => {
        if (!unloading) notices.resolve(noticeId);
      }).catch(error => {
        if (!unloading) notices.report({ id: noticeId, operation, message: String(error) });
      }).finally(() => { if (draft() === edit) setDraft(undefined); });
    };
    button.addEventListener('change', change, { signal });
    return change;
  }
  const changeSendAutoFollow = bindChoice('send-auto-follow', () => preferences.sendAutoFollow(), value => preferences.saveSendAutoFollow(value),
    'send-auto-follow-settings', 'Save auto-follow setting');
  const changeDefaultHarness = bindChoice('default-harness', () => preferences.defaultHarness(), value => preferences.saveDefaultHarness(value),
    'default-harness-settings', 'Save default harness');
  const changeAutocomplete = bindChoice('autocomplete-accept', () => preferences.autocompleteAccept(), value => preferences.saveAutocompleteAccept(value),
    'autocomplete-settings', 'Save autocomplete setting');
  const notificationPicker = required<HTMLInputElement>('notification-mode');
  const notificationStatus = required('notification-status');
  const notificationTest = required<HTMLButtonElement>('notification-test');
  const notificationDiagnostics = required<HTMLButtonElement>('notification-diagnostics');
  const [notifying, setNotifying] = createSignal(false);
  const [notificationMessage, setNotificationMessage] = createSignal(notificationStatus.textContent ?? '');
  const notificationsEnabled = bindToggle(notificationPicker, () => preferences.notificationsEnabled(), value => preferences.saveNotifications(value),
    'notification-settings', 'Save notification settings', saved => setNotificationMessage(saved ? 'Saved. System notification settings still apply.' : ''));
  createRenderEffect(() => { notificationTest.disabled = notifying() || !notificationsEnabled(); });
  createRenderEffect(() => { notificationDiagnostics.disabled = notifying(); });
  createRenderEffect(() => { notificationStatus.textContent = notificationMessage(); });
  const notificationProgress = (message: string) => { setNotificationMessage(message); };
  const notificationError = (message: string) => {
    if (unloading) return;
    setNotificationMessage('');
    notices.report({ id: `notifications:${++noticeSequence}`, cause: 'notifications', operation: 'Desktop notifications', message });
  };
  async function refreshNotificationDiagnostics(prefix = 'Notification diagnostics.') {
    try { notificationProgress(`${prefix} ${await invoke<string>('notification_diagnostics')}`); }
    catch (error) { notificationError(`${prefix} Could not read diagnostics: ${String(error)}`); }
  }
  notificationDiagnostics.addEventListener('click', () => {
    if (notifying()) return;
    setNotifying(true);
    notificationProgress('Reading notification diagnostics…');
    void refreshNotificationDiagnostics().finally(() => setNotifying(false));
  }, { signal });
  notificationTest.addEventListener('click', () => {
    if (notifying() || !notificationsEnabled()) return;
    setNotifying(true);
    notificationProgress('Test notification: checking OS authorization and submitting…');
    void invoke<NotificationDispatch>('test_notification').then(async outcome => {
      if (unloading) return;
      if (outcome === 'suppressed') notificationProgress('Test notification was suppressed because the app is closing or alerts were disabled.');
      else {
        if (outcome === 'submitted') notices.store.resolveCause('notifications');
        await refreshNotificationDiagnostics('Test notification submitted to the OS.');
      }
    }).catch(error => notificationError(`Notifications: ${String(error)}`)).finally(() => {
      setNotifying(false);
    });
  }, { signal });

  choiceControls = installSettingsChoiceControls(document, {
    choose: (...args) => chooseSetting(...args),
    harnesses,
    apply: { 'default-harness': changeDefaultHarness, 'zoom-level': value => zoom.select(Number(value)), 'modal-animation-style': changeAnimationStyle,
      'send-auto-follow': changeSendAutoFollow, 'autocomplete-accept': changeAutocomplete },
    error: (id, error) => feedback('settings-choice:' + id, 'Change setting')(String(error)),
  });

  onCleanup(() => choiceControls?.dispose());

  if (!global) {
    const controls: [ProjectSettingKey, string][] = [
      ['appearance.theme', 'theme-picker'],
      ['interaction.autocompleteAccept', 'autocomplete-accept'],
      ['sessions.defaultHarness', 'default-harness'],
    ];
    for (const [key, id] of controls) {
      const row = document.createElement('div'); row.className = 'settings-source';
      const status = document.createElement('span'); status.id = id + '-source';
      const reset = document.createElement('button'); reset.type = 'button'; reset.className = 'settings-reset secondary utility-button'; reset.textContent = 'Remove override';
      reset.id = id + '-reset';
      reset.setAttribute('aria-label', 'Remove override for ' + (document.querySelector('label[for="' + id + '"]')?.textContent ?? id));
      const control = required(id);
      const description = control.getAttribute('aria-describedby');
      control.setAttribute('aria-describedby', [description, status.id].filter(Boolean).join(' '));
      const setting = required(id).closest<HTMLElement>('.settings-row')!;
      setting.classList.add('settings-column-row', 'settings-provenance-row');
      const field = setting.querySelector<HTMLElement>('.settings-field')!;
      let actions = setting.querySelector<HTMLElement>('.settings-control-actions');
      if (!actions) {
        actions = document.createElement('div'); actions.className = 'settings-control-actions';
      }
      row.append(status); actions.append(reset);
      field.after(row); row.after(actions);
      const overridden = preference(() => preferences.isOverridden(key));
      const [resetting, setResetting] = createSignal(false);
      createRenderEffect(() => {
        status.textContent = overridden() ? 'Project override' : 'Inherited';
        status.dataset.source = overridden() ? 'project' : 'inherited';
        reset.hidden = !overridden();
      });
      createRenderEffect(() => { reset.disabled = resetting(); });
      onCleanup(() => {
        row.remove(); reset.remove();
        if (description === null) control.removeAttribute('aria-describedby');
        else control.setAttribute('aria-describedby', description);
      });
      reset.addEventListener('click', () => {
        const restoreFocus = document.activeElement === reset;
        setResetting(true);
        void preferences.useGlobal(key).then(() => {
          if (unloading) return;
          const nested = [...document.querySelectorAll('dialog[open], #dialog.open')].some(dialog => dialog !== required('settings-page'));
          if (restoreFocus && settings.isOpen && !nested && !required(id).closest<HTMLElement>('.settings-panel')?.hidden && (document.activeElement === reset || document.activeElement === document.body)) required(id).focus({ preventScroll: true });
          feedback('settings-reset', 'Remove override')();
        }).catch(error => { if (!unloading) feedback('settings-reset', 'Remove override')(String(error)); }).finally(() => setResetting(false));
      }, { signal });
    }
  }
  const projectPath = preference(() => preferences.projectPath);
  createRenderEffect(() => {
    const project = projectPath()?.replace(/[\\/]\.nimrod[\\/]settings\.json$/, '');
    required('settings-title').textContent = global ? 'Settings' : 'Project settings' + (project ? ' — ' + project.split(/[\\/]/).pop() : '');
    required('settings-scope-description').textContent = global
      ? 'Global defaults for all projects. Project overrides take precedence.'
      : 'Changes here apply only to this project directory and override Global Settings.';
    required('settings-scope-description').title = project ?? '';
    required('settings-title').title = project ?? 'Global Settings';
    required('project-settings-file-path').title = preferences.projectPath ?? '';
    required('copy-project-settings-path').title = preferences.projectPath ?? '';
  });
  const paths = preference(() => preferences.paths);
  createRenderEffect(() => {
    required('settings-file-path').textContent = paths().settings;
    required('state-file-path').textContent = paths().state;
  });
  let copyRevision = 0;
  [
    { id: 'copy-project-settings-path', path: () => preferences.projectPath ?? '', label: 'project settings' },
    { id: 'copy-global-settings-path', path: () => preferences.paths.settings, label: 'global settings' },
    { id: 'copy-state-path', path: () => preferences.paths.state, label: 'app-managed state' },
  ].forEach(({ id, path, label }) => {
    const button = required<HTMLButtonElement>(id);
    const copy = () => {
      const value = path();
      if (unloading || !value) return;
      const revision = ++copyRevision;
      required('settings-file-copy-status').textContent = '';
      void writeText(value).then(() => {
        if (unloading || revision !== copyRevision) return;
        required('settings-file-copy-status').textContent = `Copied ${label} path.`;
        feedback('settings-file-copy', 'Copy settings path')();
      }).catch(error => {
        if (!unloading && revision === copyRevision) feedback('settings-file-copy', 'Copy settings path')(String(error));
      });
    };
    button.addEventListener('click', copy, { signal });
  });
  required('settings-global-link').hidden = global;
  required('settings-global-link').addEventListener('click', () => {
    void invoke('open_global_settings').catch(error => feedback('open-settings', 'Open Settings')(String(error)));
  }, { signal });
  if (global) {
    required('settings-back').textContent = 'Close'; required('settings-back').title = 'Close · Escape';
    required('performance-capture').hidden = true;
    required('performance-capture').nextElementSibling!.textContent = 'Capture a project window through its command palette → Capture performance report.';
  }
  watch(() => preferences.readState(settingsSidebarWidthKey), () => settingsSidebarResize.reload());
  watch(() => {
    const defaults = runtimeDefaults();
    if (!defaults) return;
    const effective = preferences.runtime(defaults);
    if (global) return effective;
    return {
      effective, inherited: preferences.runtime(defaults, 'global'),
      overrides: Object.values(runtimeKeys).map(key => preferences.isOverridden(key)),
    };
  }, () => runtime.reload());
  watch(() => preferences.theme(), () => themes.reload());
  watch(() => preferences.typography(), () => typography.reload());
  watch(() => preferences.windowAppearance(), () => appearance.reload());
  watch(() => preferences.zoom(), () => { void zoom.reload(); });
  watch(() => preferences.keybindings(), () => keybindingEditor.reload());
  const unsubscribe = preferences.subscribe(() => invalidate(value => value + 1));
  onCleanup(() => { unloading = true; unsubscribe(); });
  return {
    settings, settingsNavigation, themes, zoom, runtime,
    onSelectTheme(action: () => void) { selectTheme = action; },
    onChooseSetting(choose: ChooseSetting) { chooseSetting = choose; },
    ready: Promise.all([appearance.ready, zoom.ready]).then(() => {}),
    async settled() { await appearance.ready; await zoom.reload(); await appearance.settled(); },
    initializeRuntime(defaults: { pi: string; node: string }) { batch(() => { setRuntimeDefaults(defaults); runtime.initialize(defaults); }); },
    notificationError, notificationProgress, capturePerformance,
    performanceProbe: performanceDiagnostics.probe,
    transcriptLog, diagnosticLog,
    get capturingPerformance() { return capturingPerformance(); },
    get performancePath() { return performancePath; },
    reloadExtensionKeybindings(enabled: boolean) {
      if (global) return;
      const category = required('settings-category-keybindings');
      if (!enabled && category.getAttribute('aria-selected') === 'true') settingsNavigation.select('interaction');
      category.hidden = !enabled;
      keybindingEditor.reload(true);
    },
    openKeybindings() { settings.open(); if (settings.isOpen && settingsNavigation.select('keybindings')) keybindingEditor?.focus(); },
    dispose,
  };
}
