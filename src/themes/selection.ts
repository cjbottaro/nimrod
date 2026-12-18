import { BUILTIN_THEMES, CATALOG_THEMES } from './builtins';
import type { ColorTheme } from './theme';
import type { installThemes } from './picker';
import type { installPreferences } from '../preferences';
import type { installCommandPalette, PalettePage } from '../command-palette';

export function createThemeSelection(palette: Pick<ReturnType<typeof installCommandPalette>, 'startPreviewSelection'>, preferences: Pick<Awaited<ReturnType<typeof installPreferences>>, 'theme' | 'selectTheme'>, themes: Pick<ReturnType<typeof installThemes>, 'preview' | 'restore'>) {
  let themePreviewGeneration = 0;
  return function pickTheme(): void {
    const choices = new Map<string, (() => ColorTheme) | undefined>();
    const request = palette.startPreviewSelection('Select theme', undefined, item => {
      if (item) themes.preview(choices.get(item.id)?.());
      else themes.restore();
    }, () => themes.restore(), document.getElementById('settings-page') as HTMLDialogElement);

    if (!request) return;
    const previewGeneration = ++themePreviewGeneration;
    const library = preferences.theme();
    const items: PalettePage['items'] = [];
    function add(id: string, label: string, detail: string, resolveTheme?: () => ColorTheme) {
      if (choices.has(id)) return;
      choices.set(id, resolveTheme);
      items.push({ id, label, detail, current: id === library.selected,
        keywords: id === library.selected ? 'Current' : undefined,
        run: async () => {
          try { await preferences.selectTheme(id, id.startsWith('import-') ? resolveTheme?.() : undefined); }
          finally { if (themePreviewGeneration === previewGeneration) themes.restore(); }
        },
      });
    }
    add('nimrod', 'Nimrod (system)', 'Built-in · follows system appearance');
    for (const theme of BUILTIN_THEMES) add(theme.id, theme.name, `Built-in · ${theme.mode}`, () => theme);
    for (const theme of library.imports) add(theme.id, theme.name, `${theme.source?.provider === 'gogh' ? 'Saved Gogh' : 'Imported'} · ${theme.mode}${theme.source?.author ? ` · ${theme.source.author}` : ''}`, () => theme);
    for (const entry of CATALOG_THEMES) add(entry.id, entry.name, `VS Code · ${entry.mode} · ${entry.author}`, () => entry.theme);
    request.show({ items, notice: 'Arrow keys or hover to preview · Enter to apply · Esc to restore' }, library.selected);
  }
}
