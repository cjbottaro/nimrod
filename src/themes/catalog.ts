import { catalog } from './.vite/catalog';
import type { ColorTheme } from './theme-import';

type Metadata = Pick<ColorTheme, 'id' | 'name' | 'mode'> & { author: string };
export type CatalogThemeData = Readonly<Metadata & { palette(): Omit<ColorTheme, 'id' | 'name' | 'mode'> }>;
type CatalogEntry = Readonly<Metadata & { theme: ColorTheme }>;

// Browsing and name collision checks only touch metadata. The generated
// factories allocate normalized palette objects synchronously on first use.
export const CATALOG_THEMES: readonly CatalogEntry[] = catalog.map(({ id, name, mode, author, palette }) => {
  let theme: ColorTheme | undefined;
  return { id, name, mode, author, get theme() { return theme ??= { id, name, mode, ...palette() }; } };
});
const byId = new Map(CATALOG_THEMES.map(entry => [entry.id, entry]));
export const CATALOG_THEME_IDS = [...byId.keys()];
export const catalogEntry = (id: string): CatalogEntry | undefined => byId.get(id);
