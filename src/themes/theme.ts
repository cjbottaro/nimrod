import { catalogEntry } from './catalog';
import { isExtensionThemeId } from './extension-themes';
import { publishAppliedTheme } from './applied-theme';
import { cleanName, colorEntries, COLOR_KEYS, isColor, record, rgb, SYNTAX_SCOPES, type ColorTheme, type SyntaxKey, type ThemeMode } from './theme-import';

export { CATALOG_THEME_IDS } from './catalog';
export { COLOR_KEYS, importTheme, isColor, MAX_THEME_BYTES, SYNTAX_SCOPES, type ColorTheme, type SyntaxKey, type ThemeMode } from './theme-import';
export const THEME_STORAGE_KEY = 'nimrod.themes.v1';
export const MAX_IMPORTED_THEMES = 50;
export const BUILTIN_THEME_IDS = ['nimrod', 'dracula', 'tokyo-night', 'osaka-jade'] as const;
export interface ThemeLibrary { version: 1; selected: string; imports: ColorTheme[]; }

function rgbaHex(hex: string): string {
  const value = hex.slice(1).toLowerCase();
  const expanded = value.length <= 4 ? [...value].map(c => c + c).join('') : value;
  return expanded.length === 6 ? expanded + 'ff' : expanded;
}
function mix(background: string, foreground: string, amount: number): string {
  const bg = rgb(background), fg = rgb(foreground);
  return '#' + bg.map((v, i) => Math.round(v * (1 - amount) + fg[i] * amount).toString(16).padStart(2, '0')).join('');
}

/** Fill absent UI roles from the imported palette, rather than leaking the previous theme. */
export function themeProperties(theme: ColorTheme): Record<string, string> {
  const c = theme.colors, bg = c['editor.background'];
  const fg = c['editor.foreground'] || c.foreground || (theme.mode === 'dark' ? '#f8f8f2' : '#23343d');
  const border = c['panel.border'] || c['widget.border'] || mix(bg, fg, .2);
  const accent = c.focusBorder || c['textLink.foreground'] || fg;
  const muted = c.descriptionForeground || mix(bg, fg, .65);
  const surface = c['editorWidget.background'] || mix(bg, fg, .035);
  const selection = c['list.focusBackground'] || c['editor.selectionBackground'] || c['selection.background'] || mix(bg, fg, .18);
  const textSelection = c['selection.background'] || c['editor.selectionBackground'] || mix(bg, accent, .35);
  const button = c['button.background'] || selection;
  const error = c.errorForeground || c['editorError.foreground'] || c['terminal.ansiRed'] || (theme.mode === 'dark' ? '#ff9d9d' : '#a32d38');
  const success = c['testing.iconPassed'] || c['terminal.ansiGreen'] || (theme.mode === 'dark' ? '#77d8bd' : '#287c69');
  const warning = c['editorWarning.foreground'] || c['terminal.ansiYellow'] || (theme.mode === 'dark' ? '#e8bc79' : '#805316');
  const defaults: Record<string, string> = {
    foreground: fg, descriptionForeground: muted, focusBorder: accent, errorForeground: error,
    'editor.background': bg, 'editor.foreground': fg, 'editor.selectionBackground': textSelection, 'editor.selectionForeground': fg, 'selection.background': textSelection,
    'editorWidget.background': surface, 'editorGroupHeader.tabsBackground': surface,
    'editorCodeLens.foreground': muted, 'editorIndentGuide.background1': border,
    'editorWarning.foreground': warning, 'editorError.foreground': error,
    'input.background': bg, 'input.foreground': fg, 'input.border': border,
    'button.background': button, 'button.foreground': fg, 'button.hoverBackground': mix(button, fg, .12),
    'button.secondaryBackground': surface, 'button.secondaryForeground': fg, 'button.secondaryHoverBackground': selection,
    'panel.border': border, 'widget.border': border, 'widget.shadow': theme.mode === 'dark' ? '#0007' : '#0002',
    'progressBar.background': accent, 'textLink.foreground': accent, 'textLink.activeForeground': accent,
    'textBlockQuote.background': surface, 'textBlockQuote.border': border, 'textCodeBlock.background': surface,
    'toolbar.hoverBackground': selection, 'list.hoverBackground': selection,
    'list.focusBackground': selection, 'list.focusForeground': fg, 'list.focusOutline': accent,
    'list.activeSelectionBackground': selection, 'list.activeSelectionForeground': fg,
    'quickInput.background': surface, 'quickInput.foreground': fg,
    'quickInputList.focusBackground': selection, 'quickInputList.focusForeground': fg, 'quickInputList.focusOutline': accent,
    'editorSuggestWidget.background': surface, 'editorSuggestWidget.foreground': fg, 'editorSuggestWidget.border': border,
    'editorSuggestWidget.selectedBackground': selection, 'editorSuggestWidget.selectedForeground': fg,
    'symbolIcon.keywordForeground': fg, 'symbolIcon.stringForeground': fg, 'symbolIcon.numberForeground': fg,
    'symbolIcon.functionForeground': fg, 'symbolIcon.classForeground': fg, 'symbolIcon.regexpForeground': fg,
    'testing.iconPassed': success, 'testing.iconFailed': error,
    'terminal.ansiGreen': success, 'terminal.ansiRed': error, 'terminal.ansiYellow': warning,
  };
  const properties = Object.fromEntries(Object.entries({ ...defaults, ...c }).map(([key, value]) => [cssColorKey(key), value]));
  for (const key of Object.keys(SYNTAX_SCOPES) as SyntaxKey[]) {
    properties[`--nimrod-syntax-${key}`] = theme.syntax[key] || (key === 'comment' ? muted : fg);
  }
  properties['--nimrod-brand-accent'] = warning;
  const quoteBorder = c['textBlockQuote.border'];
  properties['--nimrod-blockquote-border'] = quoteBorder && rgbaHex(quoteBorder) !== rgbaHex(border) ? quoteBorder : muted;
  return properties;
}
export const cssColorKey = (key: string): string => `--vscode-${key.replaceAll('.', '-')}`;
export const MANAGED_PROPERTIES = [...COLOR_KEYS.map(cssColorKey), ...Object.keys(SYNTAX_SCOPES).map(key => `--nimrod-syntax-${key}`), '--nimrod-brand-accent', '--nimrod-blockquote-border'];

export function applyTheme(root: HTMLElement, theme?: ColorTheme): void {
  for (const key of MANAGED_PROPERTIES) root.style.removeProperty(key);
  if (!theme) {
    root.style.removeProperty('color-scheme');
    delete root.dataset.themeMode;
    root.dataset.theme = 'nimrod';
    publishAppliedTheme(root, { id: 'nimrod', mode: null });
    return;
  }
  root.dataset.theme = theme.id;
  root.dataset.themeMode = theme.mode;
  root.style.colorScheme = theme.mode;
  const properties = themeProperties(theme);
  for (const [key, color] of Object.entries(properties)) root.style.setProperty(key, color);
  publishAppliedTheme(root, { id: theme.id, mode: theme.mode, background: properties['--vscode-editor-background'], paletteSignature: JSON.stringify(properties) });
}

export function readLibrary(raw: unknown): ThemeLibrary {
  if (raw == null) return { version: 1, selected: 'nimrod', imports: [] };
  if (!record(raw) || raw.version !== 1 || !Array.isArray(raw.imports) || raw.imports.length > MAX_IMPORTED_THEMES || typeof raw.selected !== 'string') throw new Error('Saved theme settings are invalid. Nimrod is active; import your themes again.');
  const ids = new Set<string>();
  const imports = raw.imports.map((item): ColorTheme => {
    if (!record(item) || typeof item.id !== 'string' || !/^import-[a-z0-9-]{1,80}$/.test(item.id) || ids.has(item.id) || !['dark', 'light'].includes(String(item.mode)) || !record(item.colors) || !record(item.syntax)) throw new Error('An imported theme in local storage is invalid.');
    ids.add(item.id);
    const colors = colorEntries(item.colors);
    const syntax: ColorTheme['syntax'] = {};
    for (const key of Object.keys(SYNTAX_SCOPES) as SyntaxKey[]) {
      if (item.syntax[key] === undefined) continue;
      if (!isColor(item.syntax[key])) throw new Error('Invalid saved syntax color.');
      syntax[key] = item.syntax[key];
    }
    const source = record(item.source) && item.source.provider === 'gogh' && typeof item.source.author === 'string'
      ? { provider: 'gogh' as const, author: item.source.author.replace(/[\u0000-\u001f\u007f-\u009f]/g, '').slice(0, 160) } : undefined;
    return { id: item.id, name: cleanName(item.name, 'Imported theme'), mode: item.mode as ThemeMode, colors, syntax, ...(source ? { source } : {}) };
  });
  // Keep a well-formed extension reference even while its package is absent.
  // Resolution separately requires a palette from this window's activation.
  const selected = BUILTIN_THEME_IDS.some(id => id === raw.selected) || catalogEntry(raw.selected) !== undefined || ids.has(raw.selected)
    || isExtensionThemeId(raw.selected) ? raw.selected : 'nimrod';
  return { version: 1, selected, imports };
}
