import assert from 'node:assert/strict';
import test from 'node:test';
import { readdirSync, readFileSync } from 'node:fs';
import catalog from '../src/themes/catalog.json' with { type: 'json' };
import { renderThemeCatalog } from '../scripts/generate-theme-catalog';
import { CATALOG_THEMES, selectedTheme } from '../src/themes/builtins';
import { importTheme, readLibrary } from '../src/themes/theme';
import { parseSettings } from '../src/preferences';

test('checked-in catalog has resolved themes, pinned provenance/licenses, and shared selection registry', () => {
  assert.equal(catalog.version, 1); assert.ok(CATALOG_THEMES.length > 200);
  assert.deepEqual(CATALOG_THEMES.map(entry => entry.id), catalog.themes.map(entry => entry.id));
  assert.equal(new Set(CATALOG_THEMES.map(entry => entry.id)).size, CATALOG_THEMES.length);
  for (const [index, entry] of catalog.themes.entries()) {
    assert.match(entry.id, /^catalog-/);
    assert.equal('include' in entry.theme, false); assert.ok(Array.isArray(entry.theme.tokenColors));
    const parsed = importTheme(JSON.stringify(entry.theme), `${entry.id}.json`, entry.id).theme;
    const library = readLibrary({ version: 1, selected: entry.id, imports: [] });
    const runtime = CATALOG_THEMES[index];
    const source = catalog.sources[entry.source as keyof typeof catalog.sources];
    assert.equal(library.selected, entry.id);
    assert.equal(runtime.name, parsed.name);
    assert.equal(runtime.mode, parsed.mode);
    assert.equal(runtime.author, source.author);
    assert.equal(selectedTheme(library), runtime.theme);
    // Compare serialized order too: applyTheme publishes an ordered palette signature.
    assert.equal(JSON.stringify(runtime.theme), JSON.stringify(parsed));
    assert.equal(parseSettings(JSON.stringify({ 'appearance.theme': entry.id }))['appearance.theme'], entry.id);
    if ('registry' in source) {
      assert.match(source.registry.sha256, /^[a-f0-9]{64}$/);
      assert.equal(source.revision, source.registry.version);
    } else assert.match(source.revision, /^[a-f0-9]{40}$/);
    assert.ok(source.licenseText.length > 100);
    for (const digest of Object.values(source.files)) assert.match(digest, /^[a-f0-9]{64}$/);
  }
  assert.throws(() => parseSettings('{"appearance.theme":"catalog-unknown"}'));
});

test('local catalog generation is deterministic and emits only validated renderer data', () => {
  const entry = {
    id: 'catalog-fixture-light', source: 'fixture',
    theme: {
      name: ' Fixture\u0000 Light ', type: 'hcLight',
      colors: { 'editor.background': '#abc', 'editor.fontFamily': 'Ignored' },
      tokenColors: [{ scope: 'keyword.control', settings: { foreground: '#aabbcc' } }],
      semanticTokenColors: { variable: '#ff00ff' },
    },
  };
  const manifest = { version: 1, sources: { fixture: { author: 'Fixture' } }, themes: [entry] };
  const generated = renderThemeCatalog(manifest);
  assert.equal(generated, renderThemeCatalog(structuredClone(manifest)));
  assert.match(generated, /"name":"Fixture Light","mode":"light","author":"Fixture"/);
  assert.match(generated, /"syntax":\{"keyword":"#aabbcc"\}/);
  assert.doesNotMatch(generated, /fontFamily|tokenColors|semanticTokenColors|#ff00ff/);
  assert.throws(() => renderThemeCatalog({ ...manifest, themes: [entry, entry] }), /duplicate catalog theme ID/);
  assert.throws(() => renderThemeCatalog({ ...manifest, sources: {} }), /Missing source author/);
  const external = { ...entry, theme: { ...entry.theme, include: 'external.json' } };
  assert.throws(() => renderThemeCatalog({ ...manifest, themes: [external] }), (error: unknown) =>
    error instanceof Error && error.message === 'Could not normalize catalog-fixture-light'
      && error.cause instanceof Error && /references other files/.test(error.cause.message));
});

test('normal development/build tasks never run theme collection and app has no Gogh network command', () => {
  const tasks = readFileSync('mise.toml', 'utf8');
  for (const task of ['build', 'dev', 'check']) {
    const section = tasks.split(`[tasks.${task}]`)[1].split('[tasks.')[0];
    assert.doesNotMatch(section, /themes-update|cargo run|theme-bundler/);
  }
  assert.doesNotMatch(readFileSync('src/main.ts', 'utf8'), /fetch_gogh_catalog|createGoghCatalog/);
  // The app ships reqwest for explicit remote image previews, not theme collection.
  for (const file of readdirSync('src-tauri/src', { recursive: true, encoding: 'utf8' })) {
    if (!file.endsWith('.rs')) continue;
    const source = readFileSync('src-tauri/src/' + file, 'utf8');
    assert.doesNotMatch(source, /fetch_gogh_catalog|create_gogh_catalog/i, file);
    if (file !== 'tool_image_preview.rs') assert.doesNotMatch(source, /\breqwest\b/, file);
  }
});
