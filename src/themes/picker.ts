import { batch, createMemo, createRenderEffect, createRoot, createSignal, onCleanup, untrack } from 'solid-js';
import { BUILTIN_THEMES, CATALOG_THEMES, selectedTheme } from './builtins';
import { extensionTheme, isExtensionThemeId, subscribeExtensionThemes } from './extension-themes';
import { applyTheme, importTheme, MAX_IMPORTED_THEMES, MAX_THEME_BYTES, readLibrary, type ColorTheme, type ThemeLibrary } from './theme';

interface ThemeHost {
  read(): unknown;
  save(library: ThemeLibrary): void | Promise<void>;
  newId(): string;
  libraryEdits?: boolean;
  selectTheme(): void;
  error?(message?: string): void;
}
interface ThemeElements {
  root: HTMLElement;
  select: HTMLButtonElement;
  current: HTMLElement;
  importButton: HTMLButtonElement;
  removeButton: HTMLButtonElement;
  file: HTMLInputElement;
  notice: HTMLElement;
  noticeText: HTMLElement;
  dismiss: HTMLButtonElement;
}

export function installThemes(elements: ThemeElements, host: ThemeHost): {
  importFile(file: Pick<File, 'name' | 'size' | 'text'>): Promise<void>;
  reload(): void;
  preview(theme?: ColorTheme): void;
  restore(): void;
  dispose(): void;
} {
  return createRoot(dispose => mountThemePicker(elements, host, dispose));
}

function mountThemePicker(elements: ThemeElements, host: ThemeHost, dispose: () => void) {
  const { root, select, current, importButton, removeButton, file, notice, noticeText, dismiss } = elements;
  let disposed = false;
  let generation = 0;
  const [state, setState] = createSignal<ThemeLibrary>({ version: 1, selected: 'nimrod', imports: [] });
  const [preview, setPreview] = createSignal<{ theme?: ColorTheme }>();
  const [extensionRevision, setExtensionRevision] = createSignal(0);
  onCleanup(subscribeExtensionThemes(() => setExtensionRevision(revision => revision + 1)));
  const [reading, setReading] = createSignal(false);
  const [message, setMessage] = createSignal('');
  function tell(text: string, failed = false) {
    if (disposed) return;
    if (failed && host.error) { host.error(text); setMessage(''); }
    else setMessage(text);
  }
  try { setState(readLibrary(host.read())); }
  catch (error) { tell(`Could not restore themes: ${String(error)}`, true); }

  const selection = createMemo(() => state().selected);
  const saved = createMemo(() => {
    if (isExtensionThemeId(selection())) extensionRevision();
    return selectedTheme(state());
  });
  const name = createMemo(() => saved()?.name ?? (isExtensionThemeId(selection())
    ? 'Nimrod (system) · extension theme unavailable' : 'Nimrod (system)'));
  const removable = createMemo(() => host.libraryEdits !== false && state().imports.some(theme => theme.id === selection()));
  const palette = createMemo(() => {
    const live = preview();
    if (!live) return saved();
    if (!live.theme || !isExtensionThemeId(live.theme.id)) return live.theme;
    // Never paint a revoked palette captured by a pending selection or preview.
    extensionRevision();
    return extensionTheme(live.theme.id) ?? saved();
  });
  importButton.hidden = host.libraryEdits === false;
  createRenderEffect(() => { removeButton.hidden = !removable(); });
  createRenderEffect(() => { select.disabled = reading(); });
  createRenderEffect(() => {
    select.title = `Color theme: ${selection() === 'nimrod' ? 'Nimrod scheme (follows system appearance)' : name()}`;
    select.dataset.theme = saved()?.id ?? 'nimrod';
    current.textContent = name();
  });
  createRenderEffect(() => { noticeText.textContent = message(); notice.hidden = !message(); });
  createRenderEffect(() => {
    const theme = palette();
    untrack(() => applyTheme(root, theme));
  });

  async function commit(next: ThemeLibrary): Promise<void> {
    // Persist first; quota/privacy failures must not pretend the choice survives relaunch.
    const saving = host.save(next);
    if (saving) await saving;
    if (disposed) return;
    batch(() => { setState(next); setMessage(''); setReading(false); });
    host.error?.();
  }

  async function importFile(input: Pick<File, 'name' | 'size' | 'text'>): Promise<void> {
    if (disposed || host.libraryEdits === false) return;
    const request = ++generation;
    setReading(true);
    try {
      if (state().imports.length >= MAX_IMPORTED_THEMES) throw new Error(`At most ${MAX_IMPORTED_THEMES} imported themes can be saved. Select an imported theme and remove it first.`);
      if (input.size > MAX_THEME_BYTES) throw new Error('Theme files must be 512 KiB or smaller.');
      const text = await input.text();
      if (disposed || request !== generation) return;
      const { theme, warnings } = importTheme(text, input.name, host.newId());
      // Distinguish repeated imports without overwriting a saved theme or colliding with built-ins.
      const base = theme.name;
      const names = new Set(['Nimrod', 'Nimrod (system)', ...BUILTIN_THEMES.map(theme => theme.name), ...CATALOG_THEMES.map(entry => entry.name), ...state().imports.map(t => t.name)]);
      let suffix = 2;
      while (names.has(theme.name)) theme.name = `${base.slice(0, 70)} (${suffix++})`;
      await commit({ ...state(), selected: theme.id, imports: [...state().imports, theme] });
      tell(`Imported ${theme.name}. ${warnings.join(' ')}`.trim());
    } catch (error) {
      if (!disposed && request === generation) { tell(`Theme not imported: ${String(error)}`, true); }
    } finally { if (!disposed && request === generation) setReading(false); }
  }
  const onSelect = () => { ++generation; setReading(false); host.selectTheme(); };
  const onImport = () => { if (disposed || host.libraryEdits === false) return; file.value = ''; file.click(); };
  const onRemove = async () => {
    if (disposed || !removable()) return;
    ++generation;
    try { await commit({ ...state(), selected: 'nimrod', imports: state().imports.filter(theme => theme.id !== selection()) }); }
    catch (error) { tell(`Could not save theme settings: ${String(error)}`, true); }
  };
  const onFile = () => { const input = file.files?.[0]; file.value = ''; if (input) void importFile(input); };
  const onDismiss = () => setMessage('');
  select.addEventListener('click', onSelect);
  importButton.addEventListener('click', onImport);
  removeButton.addEventListener('click', onRemove);
  file.addEventListener('change', onFile);
  dismiss.addEventListener('click', onDismiss);
  onCleanup(() => {
    disposed = true; ++generation;
    select.removeEventListener('click', onSelect);
    importButton.removeEventListener('click', onImport);
    removeButton.removeEventListener('click', onRemove);
    file.removeEventListener('change', onFile);
    dismiss.removeEventListener('click', onDismiss);
  });
  return {
    importFile, dispose,
    preview(theme?: ColorTheme) { if (!disposed) setPreview({ theme }); },
    restore() {
      if (disposed) return;
      batch(() => { setState(readLibrary(host.read())); setPreview(undefined); setReading(false); });
    },
    reload() {
      if (disposed) return;
      const next = readLibrary(host.read());
      if (JSON.stringify(next) === JSON.stringify(state())) return;
      ++generation;
      batch(() => { setState(next); setReading(false); });
    },
  };
}
