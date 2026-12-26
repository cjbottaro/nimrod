import assert from 'node:assert/strict';
import test from 'node:test';
import { JSDOM } from 'jsdom';
import { editSettings, installPreferences, legacyPreferences, parseProjectSettings, parseSettings } from '../src/preferences';
import { importTheme } from '../src/themes/theme';
import { MemoryPreferences } from './preferences-fixture';
import { DEFAULT_TYPOGRAPHY, TYPOGRAPHY_KEYS } from '../src/typography';

function fixture() {
  const dom = new JSDOM('', { url: 'https://nimrod.test/' });
  const host = new MemoryPreferences();
  const errors: (string | undefined)[] = [];
  return { dom, host, errors, install: () => installPreferences(host, dom.window.localStorage, error => errors.push(error)) };
}

test('diagnostic logging is independently opt-in and boolean-validated', async () => {
  const f = fixture(), p = await f.install();
  try {
    assert.equal(p.diagnosticLogEnabled(), false);
    await p.saveDiagnosticLog(true);
    assert.equal(p.diagnosticLogEnabled(), true); assert.equal(p.transcriptLogEnabled(), false);
    await p.saveTranscriptLog(true); await p.saveDiagnosticLog(false);
    assert.equal(p.diagnosticLogEnabled(), false); assert.equal(p.transcriptLogEnabled(), true);
    assert.throws(() => parseSettings('{"diagnostics.diagnosticLogs":"true"}'), /must be a boolean/);
  } finally { p.dispose(); f.dom.window.close(); }
});

test('default harness layers future-launch defaults without rewriting equal overrides or unrelated JSONC', async () => {
  const f = fixture(), p = await f.install();
  try {
    assert.equal(p.defaultHarness(), 'pi');
    f.host.external('// Keep global comments\n{"custom":true}');
    await p.saveDefaultHarness('copilot');
    assert.equal(p.defaultHarness(), 'copilot');
    f.host.value.projectPath = '/project/.nimrod/settings.json'; f.host.externalProject('// Project\n{}');
    await p.saveDefaultHarness('copilot');
    assert.equal(p.isOverridden('sessions.defaultHarness'), true);
    f.host.external('// Global\n{"sessions.defaultHarness":"codex","custom":true}');
    assert.equal(p.defaultHarness(), 'copilot');
    await p.useGlobal('sessions.defaultHarness');
    assert.equal(p.defaultHarness(), 'codex');
    assert.equal(p.isOverridden('sessions.defaultHarness'), false);
    assert.match(f.host.value.projectText!, /Project/);
    assert.equal(parseSettings(f.host.value.text).custom, true);
    f.host.externalProject('{"sessions.defaultHarness":false}');
    assert.equal(p.defaultHarness(), 'codex', 'invalid external values retain last valid settings');
    await p.saveDefaultHarness('pi');
    assert.equal(p.defaultHarness(), 'pi', 'replacing the invalid override repairs the file');
    f.host.externalProject('{}');
    await p.saveDefaultHarness('future-harness');
    assert.equal(p.defaultHarness(), 'future-harness', 'availability never rewrites the preference');
  } finally { p.dispose(); f.dom.window.close(); }
});

test('autocomplete acceptance defaults to Tab, layers project overrides and preserves JSONC and last valid values', async () => {
  const f = fixture(), p = await f.install();
  try {
    assert.equal(p.autocompleteAccept(), 'tab');
    f.host.external('// Global\n{"custom":true}');
    await p.saveAutocompleteAccept('tabOrEnter');
    assert.equal(p.autocompleteAccept(), 'tabOrEnter');
    assert.match(f.host.value.text, /Global/); assert.equal(parseSettings(f.host.value.text).custom, true);
    f.host.value.projectPath = '/project/.nimrod/settings.json'; f.host.externalProject('// Project\n{}');
    await p.saveAutocompleteAccept('tabOrEnter');
    assert.equal(p.isOverridden('interaction.autocompleteAccept'), true, 'equal-valued overrides stay explicit');
    f.host.external('// Global\n{"interaction.autocompleteAccept":"tab"}');
    assert.equal(p.autocompleteAccept(), 'tabOrEnter');
    await p.useGlobal('interaction.autocompleteAccept');
    assert.equal(p.autocompleteAccept(), 'tab');
    assert.equal(p.isOverridden('interaction.autocompleteAccept'), false);
    assert.equal(parseSettings(f.host.value.projectText!)['interaction.autocompleteAccept'], undefined);
    assert.match(f.host.value.projectText!, /Project/);
    await p.saveAutocompleteAccept('tabOrEnter');
    f.host.externalProject('{"interaction.autocompleteAccept":"enter"}');
    assert.equal(p.autocompleteAccept(), 'tabOrEnter');
    await p.saveAutocompleteAccept('tab');
    assert.equal(p.autocompleteAccept(), 'tab', 'replacing the invalid override repairs the file');
    f.host.externalProject('{}'); assert.equal(p.autocompleteAccept(), 'tab');
    for (const value of ['enter', '', true, null, 1, {}])
      assert.throws(() => parseSettings(JSON.stringify({ 'interaction.autocompleteAccept': value })));
  } finally { p.dispose(); f.dom.window.close(); }
});

test('desktop app identity only saves in the project and clears by deletion', async () => {
  const f = fixture(), p = await f.install();
  const key = 'window.desktopAppId';
  const id = 'nimrod-path-of-exile-ai';
  try {
    assert.equal(p.desktopAppId(), undefined);
    await assert.rejects(p.saveDesktopAppId(id));
    f.host.value.projectPath = '/project/.nimrod/settings.json';
    f.host.externalProject('// Project\n{}');
    await p.saveDesktopAppId(id);
    assert.equal(p.desktopAppId(), id);
    assert.equal(parseProjectSettings(f.host.value.projectText!, {})[key], id);
    assert.equal(parseSettings(f.host.value.text)[key], undefined);
    assert.throws(() => parseSettings(JSON.stringify({ [key]: id })));
    for (const bad of ['org.gnome.Nautilus', 'nimrod-', 'nimrod-other.desktop', 'nimrod-/other']) {
      await assert.rejects(p.saveDesktopAppId(bad));
      assert.equal(p.desktopAppId(), id);
    }
    await p.saveDesktopAppId('');
    assert.equal(p.desktopAppId(), undefined);
    assert.equal(Object.hasOwn(parseProjectSettings(f.host.value.projectText!, {}), key), false);
    assert.match(f.host.value.projectText!, /Project/);
  } finally { p.dispose(); f.dom.window.close(); }
});

test('typography saves globally, preserves JSONC/project settings, rejects malformed files and resets by deletion', async () => {
  const f = fixture(), p = await f.install();
  try {
    assert.deepEqual(p.typography(), DEFAULT_TYPOGRAPHY);
    f.host.external('// typography comment\n{"custom":true}');
    f.host.value.projectPath = '/project/.nimrod/settings.json';
    f.host.externalProject('{"appearance.theme":"dracula"}');
    await p.saveTypography({ conversationFont: 'Readable', conversationSize: 18, monospaceFont: 'Code Font', monospaceSize: 16 });
    assert.deepEqual(p.typography(), { conversationFont: 'Readable', conversationSize: 18, monospaceFont: 'Code Font', monospaceSize: 16 });
    assert.match(f.host.value.text, /typography comment/);
    assert.equal(f.host.value.projectText, '{"appearance.theme":"dracula"}');
    f.host.external('{"appearance.conversationFontSize":99}');
    assert.equal(p.typography().conversationSize, 18);
    await assert.rejects(p.saveTypography({ conversationSize: 20 }));
    f.host.external('// restored\n{"custom":true,"appearance.monospaceFontSize":16}');
    await p.resetTypography();
    assert.deepEqual(p.typography(), DEFAULT_TYPOGRAPHY);
    for (const key of Object.values(TYPOGRAPHY_KEYS)) assert.equal(parseSettings(f.host.value.text)[key], undefined);
    assert.match(f.host.value.text, /restored/);
    assert.equal(parseSettings(f.host.value.text).custom, true);
    for (const key of Object.values(TYPOGRAPHY_KEYS)) {
      f.host.externalProject(JSON.stringify({ [key]: key.endsWith('Size') ? 18 : 'Readable' }));
      assert.match(f.errors.at(-1) ?? '', /global-only/);
    }
  } finally { p.dispose(); f.dom.window.close(); }
});

test('transcript logging defaults off, saves globally and retains last valid settings', async () => {
  const f = fixture(), p = await f.install();
  try {
    assert.equal(p.transcriptLogEnabled(), false);
    f.host.external('// keep capture comment\n{"custom":true}');
    await p.saveTranscriptLog(true);
    assert.equal(p.transcriptLogEnabled(), true);
    assert.match(f.host.value.text, /keep capture comment/);
    assert.equal(parseSettings(f.host.value.text).custom, true);
    assert.throws(() => parseSettings('{"diagnostics.transcriptLogs":"true"}'));
    f.host.external('{"diagnostics.transcriptLogs":null}');
    assert.equal(p.transcriptLogEnabled(), true);
    f.host.external('{}'); assert.equal(p.transcriptLogEnabled(), false);
  } finally { p.dispose(); f.dom.window.close(); }
});

test('transcript logging reads the legacy opt-in, prefers the new key and migrates only on an explicit global save', async () => {
  const f = fixture(), p = await f.install();
  try {
    const legacy = '// keep logging comment\n{"custom":true,"diagnostics.toolCapture":true}';
    f.host.external(legacy);
    assert.equal(p.transcriptLogEnabled(), true);
    assert.equal(f.host.value.text, legacy, 'reading does not rewrite user settings');
    f.host.value.projectPath = '/project/.nimrod/settings.json';
    f.host.externalProject('{"appearance.theme":"dracula"}');
    await p.saveTranscriptLog(false);
    const saved = parseSettings(f.host.value.text);
    assert.equal(saved['diagnostics.transcriptLogs'], false);
    assert.equal(Object.hasOwn(saved, 'diagnostics.toolCapture'), false);
    assert.equal(saved.custom, true);
    assert.match(f.host.value.text, /keep logging comment/);
    assert.equal(f.host.value.projectText, '{"appearance.theme":"dracula"}');
    assert.equal(p.transcriptLogEnabled(), false);

    for (const [legacy, current] of [[true, false], [false, true]]) {
      f.host.external(JSON.stringify({ 'diagnostics.toolCapture': legacy, 'diagnostics.transcriptLogs': current }));
      assert.equal(p.transcriptLogEnabled(), current, 'new key wins, including explicit false');
    }
    for (const key of ['diagnostics.transcriptLogs', 'diagnostics.toolCapture']) {
      for (const value of ['true', null, 1]) assert.throws(() => parseSettings(JSON.stringify({ [key]: value })));
      f.host.externalProject(JSON.stringify({ [key]: true }));
      assert.match(f.errors.at(-1) ?? '', /global-only/);
    }
    f.host.externalProject('{"appearance.theme":"dracula"}');
    f.host.external('{"diagnostics.toolCapture":null}');
    await assert.rejects(p.saveTranscriptLog(false));
    assert.equal(f.host.value.text, '{"diagnostics.toolCapture":null}', 'malformed source is not overwritten');
  } finally { p.dispose(); f.dom.window.close(); }
});

test('modal animation defaults, global saves, JSONC preservation and external validation', async () => {
  const f = fixture(), p = await f.install();
  try {
    assert.deepEqual(p.modalAnimation(), { style: 'subtle', duration: 500 });
    await p.saveModalAnimation({ style: 'crt' });
    assert.deepEqual(p.modalAnimation(), { style: 'crt', duration: 300, scanSpeed: 500 });
    assert.equal(parseSettings(f.host.value.text)['appearance.modalAnimationDuration'], undefined);
    await p.saveModalAnimation({ style: 'hologram' });
    assert.deepEqual(p.modalAnimation(), { style: 'hologram', duration: 300, scanSpeed: 1000 });
    assert.equal(parseSettings(f.host.value.text)['appearance.modalAnimationDuration'], undefined);
    await p.saveModalAnimation({ style: 'subtle' });
    assert.deepEqual(p.modalAnimation(), { style: 'subtle', duration: 500 });
    f.host.external('// keep animation comment\n{"custom":true}');
    f.host.value.projectPath = '/project/.nimrod/settings.json';
    f.host.externalProject('{"appearance.theme":"dracula"}');
    await p.saveModalAnimation({ duration: 1200 });
    await p.saveModalAnimation({ style: 'none' });
    assert.deepEqual(p.modalAnimation(), { style: 'none', duration: 1200 });
    await p.saveModalAnimation({ style: 'crt' });
    assert.deepEqual(p.modalAnimation(), { style: 'crt', duration: 1200, scanSpeed: 500 });
    await p.saveModalAnimation({ style: 'hologram' });
    assert.deepEqual(p.modalAnimation(), { style: 'hologram', duration: 1200, scanSpeed: 1000 });
    await p.saveModalAnimation({ style: 'subtle', duration: 1200 });
    assert.deepEqual(p.modalAnimation(), { style: 'subtle', duration: 1200 });
    assert.match(f.host.value.text, /keep animation comment/);
    assert.equal(parseSettings(f.host.value.text).custom, true);
    assert.equal(f.host.value.projectText, '{"appearance.theme":"dracula"}');
    f.host.external('{"appearance.modalAnimation":"crt","appearance.modalAnimationDuration":800}');
    assert.deepEqual(p.modalAnimation(), { style: 'crt', duration: 800, scanSpeed: 500 });
    await p.saveModalAnimation({ style: 'subtle', duration: 1200 });
    for (const [key, values] of [
      ['appearance.modalAnimation', [null, true, 1, 'unknown', ['subtle']]],
      ['appearance.modalAnimationDuration', [null, true, -1, 2001, .5, '160']],
    ] as const) {
      for (const value of values) {
        const text = JSON.stringify({ [key]: value });
        assert.throws(() => parseSettings(text));
        f.host.external(text);
        assert.deepEqual(p.modalAnimation(), { style: 'subtle', duration: 1200 });
      }
    }
    f.host.external('{"appearance.modalAnimationDuration":0}');
    assert.equal(p.modalAnimation().duration, 100);
    f.host.external('{}');
    assert.deepEqual(p.modalAnimation(), { style: 'subtle', duration: 500 });
    f.host.externalProject('{"appearance.modalAnimation":"none"}');
    assert.match(f.errors.at(-1) ?? '', /global-only/);
    assert.deepEqual(p.modalAnimation(), { style: 'subtle', duration: 500 });
  } finally { p.dispose(); f.dom.window.close(); }
});

test('Pixel dissolve uses the existing global duration without touching scan speed', async () => {
  const f = fixture(), p = await f.install();
  try {
    await p.saveModalAnimation({ style: 'pixel', duration: 700, scanSpeed: 750, pixelSize: 72, pixelBlur: 4, pixelFade: false });
    assert.equal(p.modalAnimation().pixelSize, 72); assert.equal(p.modalAnimation().pixelBlur, 4); assert.equal(p.modalAnimation().pixelFade, false);
    assert.equal(p.modalAnimation().style, 'pixel');
    assert.equal(p.modalAnimation().duration, 700); assert.equal(p.modalAnimation().scanSpeed, 750);
    await p.saveModalAnimation({ style: 'subtle' }); assert.equal(p.modalAnimation().duration, 700);
    await p.saveModalAnimation({ style: 'hologram' }); assert.equal(p.modalAnimation().scanSpeed, 750);
  } finally { p.dispose(); f.dom.window.close(); }
});

test('scan speed is global, independent of duration, validated, and retained across styles', async () => {
  const f = fixture(), p = await f.install();
  try {
    f.host.external('// keep scan setting\n{"appearance.modalAnimationDuration":1200,"custom":true}');
    assert.equal(p.modalAnimation('crt').scanSpeed, 500);
    assert.equal(p.modalAnimation('hologram').scanSpeed, 1000);
    await p.saveModalAnimation({ scanSpeed: 750, style: 'hologram' });
    assert.equal(p.modalAnimation().scanSpeed, 750); assert.equal(p.modalAnimation().duration, 1200);
    await p.saveModalAnimation({ style: 'crt' }); assert.equal(p.modalAnimation().scanSpeed, 750);
    assert.match(f.host.value.text, /keep scan setting/);
    assert.equal(parseSettings(f.host.value.text).custom, true);
    for (const invalid of [null, true, '750', 99, 1501, 500.5]) assert.throws(() => parseSettings(JSON.stringify({ 'appearance.modalScanSpeed': invalid })));
  } finally { p.dispose(); f.dom.window.close(); }
});

test('legacy modal duration is normalized without a file write until slider commit', async () => {
  const f = fixture(), p = await f.install();
  try {
    const original = '// keep me\n{"appearance.modalAnimationDuration":2000,"custom":true}';
    f.host.external(original);
    assert.equal(p.modalAnimation().duration, 1500);
    assert.equal(f.host.value.text, original);
    await p.saveModalAnimation({ duration: 1500 });
    assert.equal(parseSettings(f.host.value.text)['appearance.modalAnimationDuration'], 1500);
    assert.match(f.host.value.text, /keep me/);
    assert.equal(parseSettings(f.host.value.text).custom, true);
  } finally { p.dispose(); f.dom.window.close(); }
});

test('JSONC edits preserve comments, unknown fields, and unrelated settings', () => {
  const text = '// Header\n{\n  // Keep this comment\n  "appearance.zoom": 125,\n  "future.option": { "url": "https://test/*text*/", },\n}\n';
  const changed = editSettings(text, { 'appearance.theme': 'dracula', 'runtime.piPath': '/bin/pi' });
  assert.match(changed, /Keep this comment/); assert.match(changed, /^\/\/ Header/);
  assert.equal(parseSettings(changed)['appearance.zoom'], 125);
  assert.deepEqual(parseSettings(changed)['future.option'], { url: 'https://test/*text*/' });
  for (const value of ['[]', '{bad}', '{"appearance.zoom":126}', '{"runtime.piPath":""}', '{"appearance.importedThemes":[{}]}']) assert.throws(() => parseSettings(value));
});

test('window appearance is global-only, preserves JSONC and retains last valid external settings', async () => {
  const f = fixture(), p = await f.install();
  try {
    assert.deepEqual(p.windowAppearance(), { opacity: 100, blur: 20 });
    f.host.external('// keep appearance comment\n{"custom":true,"appearance.translucencyArea":"chrome"}');
    f.host.value.projectPath = '/project/.nimrod/settings.json';
    f.host.externalProject('{"appearance.theme":"dracula"}');
    await p.saveWindowAppearance({ opacity: 65, blur: 0 });
    assert.deepEqual(p.windowAppearance(), { opacity: 65, blur: 0 });
    assert.match(f.host.value.text, /keep appearance comment/);
    assert.equal(parseSettings(f.host.value.text)['appearance.translucencyArea'], 'chrome'); // Retained, never applied.
    assert.equal(parseSettings(f.host.value.text).custom, true);
    assert.equal(f.host.value.projectText, '{"appearance.theme":"dracula"}');
    for (const [key, value] of [['appearance.backgroundOpacity', 101], ['appearance.frostedBackground', null]]) {
      const text = JSON.stringify({ [key as string]: value });
      assert.throws(() => parseSettings(text)); f.host.external(text);
      assert.equal(p.windowAppearance().opacity, 65);
    }
    f.host.external('{}'); assert.equal(p.windowAppearance().opacity, 100);
  } finally { p.dispose(); f.dom.window.close(); }
});

test('Omarchy built-ins persist and accept external settings updates', async () => {
  const f = fixture(); const p = await f.install();
  try {
    for (const selected of ['tokyo-night', 'osaka-jade']) {
      await p.saveTheme({ version: 1, selected, imports: [] });
      assert.equal(parseSettings(f.host.value.text)['appearance.theme'], selected);
      assert.equal(p.theme().selected, selected);
      f.host.external(JSON.stringify({ 'appearance.theme': selected === 'tokyo-night' ? 'osaka-jade' : 'tokyo-night' }));
      assert.notEqual(p.theme().selected, selected);
    }
    assert.throws(() => parseSettings('{"appearance.theme":"unknown"}'));
  } finally { p.dispose(); f.dom.window.close(); }
});

test('catalog acceptance preserves fresh external imports and never replaces an already-saved palette', async () => {
  const f = fixture(), p = await f.install();
  try {
    const theme = importTheme('{"colors":{"editor.background":"#102030"}}', 'fixture.json', 'import-fixture').theme;
    const other = { ...theme, id: 'import-other', name: 'Other' };
    f.host.external(JSON.stringify({ 'appearance.theme': 'nimrod', 'appearance.importedThemes': [other], custom: true }));
    await p.selectTheme(theme.id, theme);
    assert.equal(p.theme().imports.length, 2);
    assert.equal(parseSettings(f.host.value.text).custom, true);
    await p.selectTheme(theme.id, { ...theme, colors: { ...theme.colors, 'editor.background': '#445566' } });
    assert.equal(p.theme().imports.find(item => item.id === theme.id)!.colors['editor.background'], '#102030');
    await p.selectTheme('dracula');
    assert.equal(p.theme().imports.length, 2);
  } finally { p.dispose(); f.dom.window.close(); }
});

test('send auto-follow defaults to whenIdle, preserves JSONC and synchronizes valid modes', async () => {
  const f = fixture(), p = await f.install();
  try {
    assert.equal(p.sendAutoFollow(), 'whenIdle');
    f.host.external('// keep me\n{"custom":true}');
    for (const mode of ['always', 'never', 'whenIdle'] as const) {
      await p.saveSendAutoFollow(mode);
      assert.equal(p.sendAutoFollow(), mode);
      assert.equal(parseSettings(f.host.value.text)['appearance.autoFollowAfterSending'], mode);
      assert.match(f.host.value.text, /keep me/);
      assert.equal(parseSettings(f.host.value.text).custom, true);
    }
    f.host.external('{"appearance.autoFollowAfterSending":"never"}');
    assert.equal(p.sendAutoFollow(), 'never');
    for (const mode of [null, true, 1, 'idle', {}, ['always']]) {
      const text = JSON.stringify({ 'appearance.autoFollowAfterSending': mode });
      assert.throws(() => parseSettings(text));
      f.host.external(text);
      assert.equal(p.sendAutoFollow(), 'never');
    }
    f.host.external('{}');
    assert.equal(p.sendAutoFollow(), 'whenIdle');
  } finally { p.dispose(); f.dom.window.close(); }
});

test('notifications default on, persist through JSONC edits, and retain last valid values', async () => {
  const f = fixture(); const p = await f.install();
  try {
    assert.equal(p.notificationsEnabled(), true);
    f.host.external('// keep me\n{"custom":true}');
    await p.saveNotifications(false);
    assert.equal(p.notificationsEnabled(), false);
    assert.match(f.host.value.text, /keep me/);
    assert.equal(parseSettings(f.host.value.text).custom, true);
    f.host.external('{"notifications.enabled":"false"}');
    assert.equal(p.notificationsEnabled(), false);
    assert.throws(() => parseSettings('{"notifications.enabled":null}'));
    f.host.external('{}'); assert.equal(p.notificationsEnabled(), true);
  } finally { p.dispose(); f.dom.window.close(); }
});

test('transcript turn limit defaults to 100 and accepts zero but not fractional or negative values', async () => {
  const f = fixture(), p = await f.install();
  try {
    assert.equal(p.transcriptTurns(), 100);
    await p.saveTranscriptTurns(0); assert.equal(p.transcriptTurns(), 0);
    f.host.external('{"performance.transcriptTurns":25}'); assert.equal(p.transcriptTurns(), 25);
    for (const value of [-1, 1.5, '10', null]) assert.throws(() => parseSettings(JSON.stringify({ 'performance.transcriptTurns': value })));
  } finally { p.dispose(); f.dom.window.close(); }
});

test('performance diagnostics default off, preserve JSONC and synchronize only valid booleans', async () => {
  const f = fixture(), p = await f.install();
  try {
    assert.equal(p.performanceEnabled(), false);
    f.host.external('// retain comment\n{"custom":true}');
    await p.savePerformance(true);
    assert.equal(p.performanceEnabled(), true);
    assert.match(f.host.value.text, /retain comment/);
    assert.equal(parseSettings(f.host.value.text).custom, true);
    f.host.external('{"diagnostics.performance":"true"}');
    assert.equal(p.performanceEnabled(), true);
    assert.throws(() => parseSettings('{"diagnostics.performance":null}'));
    f.host.external('{}'); assert.equal(p.performanceEnabled(), false);
  } finally { p.dispose(); f.dom.window.close(); }
});

test('legacy migration excludes drafts and never deletes their recovery sources', () => {
  const f = fixture(); const storage = f.dom.window.localStorage;
  try {
    storage.setItem('nimrod.runtime.v1', JSON.stringify({ version: 1, pi: '/old/pi', node: '/old/node' }));
    storage.setItem('nimrod.zoomPercent', '150');
    storage.setItem('nimrod.workspaces.v1', '["/project"]');
    storage.setItem('nimrod.sessions.v1:/project', '{"draft":"keep"}');
    const legacy = legacyPreferences(storage);
    assert.equal(parseSettings(legacy.text)['runtime.piPath'], '/old/pi');
    assert.equal(parseSettings(legacy.text)['appearance.zoom'], 150);
    assert.deepEqual(legacy.entries['nimrod.workspaces.v1'], ['/project']);
    assert.equal(legacy.entries['nimrod.sessions.v1:/project'], undefined);
    assert.equal(storage.getItem('nimrod.sessions.v1:/project'), '{"draft":"keep"}');
  } finally { f.dom.window.close(); }
});

test('partial legacy runtime paths preserve valid overrides and leave missing paths to discovery', () => {
  const f = fixture();
  try {
    f.dom.window.localStorage.setItem('nimrod.poc.launch', '{"pi":"/legacy/pi"}');
    const settings = parseSettings(legacyPreferences(f.dom.window.localStorage).text);
    assert.equal(settings['runtime.piPath'], '/legacy/pi');
    assert.equal(settings['runtime.nodePath'], undefined);
  } finally { f.dom.window.close(); }
});

test('file broadcasts update settings, invalid edits retain last valid values, revisions reject stale snapshots', async () => {
  const f = fixture(); const p = await f.install();
  try {
    let changes = 0; p.subscribe(() => changes++);
    f.host.external('{"appearance.zoom":150,"appearance.theme":"dracula"}');
    assert.equal(p.zoom(), 150); assert.equal(p.theme().selected, 'dracula'); assert.equal(changes, 1);
    const valid = structuredClone(f.host.value);
    f.host.external('{bad}');
    assert.equal(p.zoom(), 150); assert.match(f.errors.at(-1)!, /Keeping the last valid/);
    f.host.receive?.({ ...valid, text: '{"appearance.zoom":75}', revision: 0 });
    assert.equal(p.zoom(), 150);
    await assert.rejects(p.saveZoom(125));
    f.host.external('{}'); assert.equal(p.zoom(), 125); assert.equal(f.errors.at(-1), undefined);
  } finally { p.dispose(); f.dom.window.close(); }
});

test('queued edits merge other-window changes and native write failures remain failures', async () => {
  const f = fixture(); const p = await f.install();
  try {
    f.host.value.text = '// External edit\n{"appearance.theme":"dracula","custom":true}';
    f.host.value.revision++;
    await Promise.all([p.saveZoom(150), p.saveRuntime({ pi: '/new/pi', node: '/new/node' })]);
    const settings = parseSettings(f.host.value.text);
    assert.equal(settings['appearance.theme'], 'dracula'); assert.equal(settings.custom, true);
    assert.equal(settings['appearance.zoom'], 150); assert.equal(settings['runtime.piPath'], '/new/pi');
    assert.match(f.host.value.text, /External edit/);
    f.host.settings = async () => { throw new Error('Disk full'); };
    await assert.rejects(p.saveZoom(175), /Disk full/); assert.equal(p.zoom(), 150);
  } finally { p.dispose(); f.dom.window.close(); }
});

test('compare-and-swap conflicts are not retried or reported as saved', async () => {
  const f = fixture(); const p = await f.install();
  try {
    const original = f.host.settings;
    f.host.settings = async (expected, text) => {
      f.host.external('{"appearance.zoom":90}');
      return original(expected, text);
    };
    await assert.rejects(p.saveZoom(175), /Settings changed/);
    assert.equal(p.zoom(), 90);
  } finally { p.dispose(); f.dom.window.close(); }
});

test('unchanged state requests skip IPC both while queued and after success', async () => {
  const f = fixture(), p = await f.install();
  try {
    const key = 'nimrod.tabs.v1:/project';
    let writes = 0;
    const state = f.host.state;
    f.host.state = async entries => { writes++; return state(entries); };
    const layout = { tabs: [{ path: '/session', sessionId: 'fixture', name: 'Session', lastUsed: 1 }], active: '/session' };
    const first = p.saveStateIfChanged(key, layout);
    assert.ok(first);
    for (let i = 0; i < 200; i++) assert.equal(p.saveStateIfChanged(key, structuredClone(layout)), undefined);
    await first;
    assert.equal(writes, 1);
    for (let i = 0; i < 200; i++) assert.equal(p.saveStateIfChanged(key, structuredClone(layout)), undefined);
    assert.equal(writes, 1);
    const changed = { ...layout, active: undefined };
    await p.saveStateIfChanged(key, changed);
    assert.equal(writes, 2);
    assert.equal(p.saveStateIfChanged(key, { tabs: layout.tabs }), undefined, 'equality uses persisted JSON, not undefined object fields');
    assert.deepEqual(p.readState(key), { tabs: layout.tabs });
  } finally { p.dispose(); f.dom.window.close(); }
});

test('state no-op suppression preserves A → B → A order and tracks explicit writes too', async () => {
  const f = fixture(), p = await f.install();
  try {
    await p.saveState('selected', 'A');
    const state = f.host.state;
    const writes: unknown[] = [];
    f.host.state = async entries => { writes.push(entries.selected); return state(entries); };
    const b = p.saveStateIfChanged('selected', 'B');
    const a = p.saveStateIfChanged('selected', 'A');
    assert.ok(b); assert.ok(a);
    assert.equal(p.saveStateIfChanged('selected', 'A'), undefined);
    await Promise.all([b, a]);
    assert.deepEqual(writes, ['B', 'A']);
    assert.equal(p.readState('selected'), 'A');
    writes.length = 0;
    const explicit = p.saveState('selected', 'B');
    const restore = p.saveStateIfChanged('selected', 'A');
    assert.ok(restore, 'a queued explicit B cannot be hidden by the old A snapshot');
    await Promise.all([explicit, restore]);
    assert.deepEqual(writes, ['B', 'A']);
  } finally { p.dispose(); f.dom.window.close(); }
});

test('failed state requests are not cached as successful and are not automatically retried', async () => {
  const f = fixture(), p = await f.install();
  try {
    let writes = 0;
    const state = f.host.state;
    f.host.state = async () => { writes++; throw new Error('fixture disk full'); };
    const failed = p.saveStateIfChanged('layout', { tabs: ['a'] });
    assert.ok(failed);
    assert.equal(p.saveStateIfChanged('layout', { tabs: ['a'] }), undefined);
    await assert.rejects(failed, /fixture disk full/);
    assert.equal(writes, 1);
    assert.equal(p.readState('layout'), undefined);
    f.host.state = async entries => { writes++; return state(entries); };
    const next = p.saveStateIfChanged('layout', { tabs: ['a'] });
    assert.ok(next, 'a later request can actually save the value that failed');
    await next;
    assert.equal(writes, 2);
    assert.deepEqual(p.readState('layout'), { tabs: ['a'] });
  } finally { p.dispose(); f.dom.window.close(); }
});

test('state comparisons follow external updates/deletion and queued values are captured before mutation', async () => {
  const f = fixture(), p = await f.install();
  try {
    const original = { tabs: ['a'] };
    const saving = p.saveStateIfChanged('layout', original);
    original.tabs.push('b');
    await saving;
    assert.deepEqual(p.readState('layout'), { tabs: ['a'] });
    await f.host.state({ layout: { tabs: ['external'] }, unrelated: true });
    const restoring = p.saveStateIfChanged('layout', { tabs: ['a'] });
    assert.ok(restoring); await restoring;
    assert.equal(p.readState('unrelated'), true);
    f.host.value.state = { version: 1 }; f.host.value.revision++;
    f.host.receive?.(await f.host.snapshot());
    const recreate = p.saveStateIfChanged('layout', { tabs: ['a'] });
    assert.ok(recreate); await recreate;
    assert.deepEqual(p.readState('layout'), { tabs: ['a'] });
  } finally { p.dispose(); f.dom.window.close(); }
});

test('state writes merge keys and do not alter settings or draft storage', async () => {
  const f = fixture(); const p = await f.install();
  try {
    const text = f.host.value.text;
    await Promise.all([p.saveState('nimrod.tabs.v1:/a', { tabs: ['a'] }), p.saveState('nimrod.tabs.v1:/b', { tabs: ['b'] })]);
    assert.deepEqual(p.readState('nimrod.tabs.v1:/a'), { tabs: ['a'] });
    assert.deepEqual(p.readState('nimrod.tabs.v1:/b'), { tabs: ['b'] });
    assert.equal(f.host.value.text, text); assert.equal(f.dom.window.localStorage.length, 0);
  } finally { p.dispose(); f.dom.window.close(); }
});

test('project overrides merge over global defaults and reset removes keys rather than copying values', async () => {
  const f = fixture();
  f.host.value.state.legacyMigrated = true;
  f.host.value.text = '// Global\n{"appearance.theme":"dracula","appearance.zoom":150,"appearance.autoFollowAfterSending":"never","runtime.nodePath":"/global/node"}';
  f.host.value.projectPath = '/fixture/project/.nimrod/settings.json';
  f.host.value.projectText = '// Project\n{}';
  const p = await f.install();
  try {
    assert.equal(p.zoom(), 150); assert.equal(p.isOverridden('appearance.theme'), false);
    await p.selectTheme('dracula');
    assert.equal(p.isOverridden('appearance.theme'), true, 'same-valued explicit choice remains an override');
    f.host.external('// Global\n{"appearance.theme":"tokyo-night","appearance.zoom":175,"appearance.autoFollowAfterSending":"always","runtime.nodePath":"/new/node"}');
    assert.equal(p.theme().selected, 'dracula'); assert.equal(p.zoom(), 175); assert.equal(p.sendAutoFollow(), 'always');
    await p.saveRuntime({ pi: '/project/pi', node: '/new/node' }, ['pi']);
    assert.deepEqual(p.runtime({ pi: 'pi', node: 'node' }), { version: 1, pi: '/project/pi', node: '/new/node', copilot: 'copilot', codex: 'codex', claude: 'claude' });
    assert.equal(p.isOverridden('runtime.nodePath'), false);
    assert.equal(p.runtime({ pi: 'discovered-pi', node: 'discovered-node' }, 'global').pi, 'discovered-pi');
    assert.equal(p.runtime({ pi: 'discovered-pi', node: 'discovered-node' }, 'global').node, '/new/node');
    const globalText = f.host.value.text;
    await p.useGlobal('runtime.piPath');
    assert.equal(p.isOverridden('runtime.piPath'), false);
    assert.equal(p.runtime({ pi: 'discovered-pi', node: 'discovered-node' }).pi, 'discovered-pi');
    assert.equal(f.host.value.text, globalText, 'clearing a project runtime field never edits globals');
    assert.equal(parseSettings(f.host.value.projectText!)['runtime.piPath'], undefined);
    await p.useGlobal('appearance.theme');
    assert.equal(p.theme().selected, 'tokyo-night'); assert.equal(p.isOverridden('appearance.theme'), false);
    assert.match(f.host.value.projectText!, /Project/); assert.match(f.host.value.text, /Global/);
    f.host.externalProject('{}');
    assert.equal(p.runtime({ pi: 'pi', node: 'node' }).pi, 'pi');
    assert.equal(p.isOverridden('runtime.piPath'), false);
  } finally { p.dispose(); f.dom.window.close(); }
});

test('global-only preferences stay global from a project and project revisions reject stale overrides', async () => {
  const f = fixture();
  f.host.value.state.legacyMigrated = true;
  f.host.value.projectPath = '/fixture/project/.nimrod/settings.json';
  f.host.value.projectText = '{"appearance.theme":"dracula","appearance.zoom":110,"appearance.autoFollowAfterSending":"always"}';
  const p = await f.install();
  try {
    const before = f.host.value.projectText;
    await p.saveNotifications(false); await p.savePerformance(true); await p.resetKeybindings();
    await p.saveZoom(175); await p.saveSendAutoFollow('never');
    assert.equal(f.host.value.projectText, before);
    assert.equal(parseSettings(f.host.value.text)['notifications.enabled'], false);
    assert.equal(p.zoom(), 175); assert.equal(p.sendAutoFollow(), 'never');
    const old = await f.host.snapshot();
    f.host.externalProject('{"appearance.theme":"tokyo-night"}');
    f.host.receive?.(old);
    assert.equal(p.theme().selected, 'tokyo-night');
    f.host.externalProject('{broken}');
    assert.equal(p.theme().selected, 'tokyo-night');
    await assert.rejects(p.selectTheme('nimrod'));
    await p.saveZoom(90);
    assert.equal(p.zoom(), 90, 'a malformed project cannot block an independent global edit');
    assert.equal(f.host.value.projectText, '{broken}');
    f.host.externalProject('{}');
    assert.equal(p.theme().selected, 'nimrod');
    await p.selectTheme('osaka-jade');
    const saved = f.host.value.projectText;
    f.host.projectSettings = async () => { throw new Error('Fixture conflict'); };
    await assert.rejects(p.selectTheme('dracula'), /Fixture conflict/);
    assert.equal(f.host.value.projectText, saved); assert.equal(p.theme().selected, 'osaka-jade');
  } finally { p.dispose(); f.dom.window.close(); }
});

test('obsolete project zoom and auto-follow entries are ignored without rewriting or promoting them', async () => {
  const f = fixture();
  f.host.value.state.legacyMigrated = true;
  f.host.value.projectPath = '/fixture/project/.nimrod/settings.json';
  const original = '// Retain comments and obsolete keys\n{"appearance.zoom":75,"appearance.autoFollowAfterSending":"always"}';
  f.host.value.projectText = original;
  const p = await f.install();
  try {
    assert.equal(p.zoom(), 125); assert.equal(p.sendAutoFollow(), 'whenIdle');
    assert.equal(f.host.value.projectText, original); assert.equal(f.host.value.text, '{}\n');
    f.host.external('{"appearance.zoom":150,"appearance.autoFollowAfterSending":"never"}');
    assert.equal(p.zoom(), 150); assert.equal(p.sendAutoFollow(), 'never');
    await p.selectTheme('dracula');
    assert.match(f.host.value.projectText!, /Retain comments/);
    assert.equal(parseSettings(f.host.value.projectText!)['appearance.zoom'], 75);
    f.host.externalProject('{"appearance.theme":"dracula","appearance.zoom":null,"appearance.autoFollowAfterSending":"obsolete"}');
    assert.equal(p.theme().selected, 'dracula'); assert.equal(p.zoom(), 150); assert.equal(p.sendAutoFollow(), 'never');
    assert.equal(f.errors.at(-1), undefined);
  } finally { p.dispose(); f.dom.window.close(); }
});

test('project theme selection uses the shared global library without duplicating imports', async () => {
  const f = fixture();
  const theme = importTheme('{"colors":{"editor.background":"#102030"}}', 'fixture.json', 'import-fixture').theme;
  f.host.value.state.legacyMigrated = true;
  f.host.value.text = JSON.stringify({ 'appearance.importedThemes': [theme] });
  f.host.value.projectPath = '/fixture/project/.nimrod/settings.json';
  f.host.value.projectText = '{}';
  const p = await f.install();
  try {
    await p.selectTheme(theme.id);
    assert.equal(p.theme().selected, theme.id); assert.equal(p.theme().imports.length, 1);
    assert.equal(JSON.parse(f.host.value.projectText!)['appearance.importedThemes'], undefined);
    await assert.rejects(p.saveTheme({ version: 1, selected: 'nimrod', imports: [] }), /global Settings/);
    f.host.external('{}');
    assert.equal(p.theme().selected, theme.id, 'removing a global import retains the last valid effective palette');
    await p.useGlobal('appearance.theme');
    assert.equal(p.theme().selected, 'nimrod');
  } finally { p.dispose(); f.dom.window.close(); }
});
