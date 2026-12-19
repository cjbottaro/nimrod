import { importTheme, type ColorTheme } from './theme-import';

const PREFIX = 'extension:';
const MAX_PACKAGE_THEMES = 128;

// Match the extension snapshot's portable ID and normalized path syntax. These
// strings are references only: nothing opens a file from a saved theme ID.
function validExtensionId(id: string): boolean {
  return id.length > 0 && id.length <= 40 && !/[^a-z0-9-]/.test(id);
}
function validThemePath(path: string): boolean {
  if (path.length > 512 || !path.endsWith('.theme.json')) return false;
  const parts = path.split('/');
  return parts.length <= 13 && parts.every(part => part.length > 0 && part !== 'node_modules'
    && !part.startsWith('.') && !part.endsWith('.') && !/[^a-zA-Z0-9._-]/.test(part));
}
export function isExtensionThemeId(id: string): boolean {
  if (!id.startsWith(PREFIX)) return false;
  const separator = id.indexOf(':', PREFIX.length);
  return separator !== -1 && validExtensionId(id.slice(PREFIX.length, separator)) && validThemePath(id.slice(separator + 1));
}

/** Validate a whole package before activation, using only its approved snapshot bytes. */
export function prepareExtensionThemes(id: string, paths: readonly string[], files: Readonly<Record<string, string>>): readonly ColorTheme[] {
  if (!validExtensionId(id)) throw new Error('Invalid theme extension ID.');
  if (paths.length > MAX_PACKAGE_THEMES) throw new Error(`An extension can contribute at most ${MAX_PACKAGE_THEMES} themes.`);
  const seen = new Set<string>();
  return Object.freeze(paths.map(path => {
    if (!validThemePath(path)) throw new Error(`Expected a normalized relative .theme.json path: ${JSON.stringify(path)}`);
    const folded = path.toLowerCase();
    if (seen.has(folded)) throw new Error(`Duplicate theme path: ${path}`);
    seen.add(folded);
    if (!Object.hasOwn(files, path) || typeof files[path] !== 'string') throw new Error(`Missing theme file: ${path}`);
    try {
      const filename = path.slice(path.lastIndexOf('/') + 1).replace(/\.theme\.json$/, '.json');
      const { theme } = importTheme(files[path], filename, `${PREFIX}${id}:${path}`);
      Object.freeze(theme.colors);
      Object.freeze(theme.syntax);
      return Object.freeze(theme);
    } catch (error) {
      throw new Error(`${path}: ${String(error)}`);
    }
  }));
}

let active = new Map<string, ColorTheme>();
const listeners = new Set<() => void>();

/** Replace this project webview's active themes with prepared palettes, highest precedence first. */
export function setExtensionThemes(themes: readonly ColorTheme[]): void {
  const next = new Map<string, ColorTheme>();
  for (const theme of themes) if (!next.has(theme.id)) next.set(theme.id, theme);
  const previous = active.values();
  if (next.size === active.size && [...next.values()].every(theme => theme === previous.next().value)) return;
  active = next;
  for (const listener of listeners) listener();
}

export function extensionTheme(id: string): ColorTheme | undefined { return active.get(id); }
export function extensionThemes(): Iterable<ColorTheme> { return active.values(); }
export function subscribeExtensionThemes(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
