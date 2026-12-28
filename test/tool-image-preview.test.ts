import assert from 'node:assert/strict';
import test from 'node:test';
import { JSDOM } from 'jsdom';
import { antigravityImagePath, codexImagePath } from '../src/tool-image-source';
import { codexCards } from '../src/codex/card-plugins';
import { definePresentationPlugin, rawToolPresentation } from '../src/card-plugin-ui';
import { createToolDetails } from '../src/pi/card-shell';
import { disposeToolCard, renderToolCard, updateToolCard } from '../src/pi/tool-card';
import { toolImagePreview } from '../src/tool-image-preview';
import type { ToolCardData } from '../src/card-plugin-api';

const codex = { type: 'imageView', path: '/tmp/screenshot.png', completedAtMs: 1 };
const antigravity = { name: 'read_file', kind: 'read', status: 'completed',
  rawInput: { Path: '/home/fixture/scratch/screenshot.jpg' }, rawOutput: 'Showing binary file of type image/jpeg' };

test('recognizes structured successful image results, not paths in text or incomplete views', () => {
  assert.equal(codexImagePath({ toolStatus: 'result', native: codex }), codex.path);
  assert.equal(codexImagePath({ toolStatus: 'result', native: { ...codex, completedAtMs: null } }), undefined);
  assert.equal(codexImagePath({ toolStatus: 'running', native: codex }), undefined);
  assert.equal(codexImagePath({ toolStatus: 'result', native: codex, isError: true }), undefined);
  assert.equal(antigravityImagePath({ native: antigravity }), antigravity.rawInput.Path);
  assert.equal(antigravityImagePath({ native: { ...antigravity, status: 'in_progress' } }), undefined);
  assert.equal(antigravityImagePath({ native: { ...antigravity, rawOutput: 'text file named screenshot.jpg' } }), undefined);
});

test('keeps one preview per path and retains exact raw details on read failure or disposal', async () => {
  const doc = new JSDOM().window.document;
  const reads: string[] = [];
  const plugin = definePresentationPlugin<ToolCardData>({ id: 'fixture.preview', supports: () => true, mount(context) {
    const preview = toolImagePreview(context, async path => { reads.push(path); throw new Error('missing'); });
    return { update: data => preview.update(codexImagePath(data)) ?? rawToolPresentation(data), dispose: preview.dispose };
  } });
  const data: ToolCardData = { toolStatus: 'result', native: codex, resultOutput: JSON.stringify(codex) };
  const details = renderToolCard(doc, data, createToolDetails(doc, new Map(), 'image'), plugin);
  doc.body.append(details);
  const thumb = details.querySelector('.tool-image-thumbnail')!;
  const summary = details.querySelector('summary')!;
  assert.equal(thumb.parentElement, summary);
  assert.ok(thumb.previousElementSibling?.classList.contains('tool-card-summary'));
  await Promise.resolve();
  assert.match(thumb.textContent!, /Image unavailable/);
  assert.equal(details.querySelector('.tool-raw-output pre')?.textContent, data.resultOutput);
  assert.equal(details.open, false);
  updateToolCard(doc, details, { ...data, native: { ...codex } });
  assert.equal(details.querySelector('.tool-image-thumbnail'), thumb);
  assert.deepEqual(reads, [codex.path]);
  disposeToolCard(details);
  assert.equal(details.querySelector('.tool-image-thumbnail'), null);
  assert.ok(!summary.classList.contains('tool-image-summary'));
});

test('Codex generation upgrades the same card to an inline preview without opening details', async () => {
  const { window } = new JSDOM();
  const doc = window.document;
  const start: ToolCardData = { source: { backend: 'codex' }, name: 'imageGeneration', toolStatus: 'running',
    native: { type: 'imageGeneration', status: 'in_progress', result: '' } };
  const resultOutput = '{"status":"completed","savedPath":"/fixture/output.png"}';
  const done: ToolCardData = { ...start, toolStatus: 'result', resultOutput,
    native: { type: 'imageGeneration', status: 'completed', savedPath: '/fixture/output.png',
      result: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==' } };
  const details = renderToolCard(doc, start, createToolDetails(doc, new Map(), 'generated'), codexCards(start));
  doc.body.append(details);
  const summary = details.querySelector('summary')!;
  assert.match(summary.textContent!, /Generate image/);
  assert.equal(summary.querySelector('.tool-image-thumbnail'), null);
  updateToolCard(doc, details, done);
  const thumbnail = summary.querySelector('.tool-image-thumbnail')!;
  const image = thumbnail.querySelector('img')!;
  await Promise.resolve();
  assert.match(image.src, /^blob:/);
  Object.defineProperties(image, { naturalWidth: { value: 1 }, naturalHeight: { value: 1 } });
  image.dispatchEvent(new window.Event('load'));
  const open = thumbnail.querySelector<HTMLButtonElement>('.image-thumbnail-open')!;
  assert.equal(open.hidden, false);
  assert.equal(details.open, false);
  assert.equal(details.querySelector('.tool-raw-output pre')?.textContent, resultOutput);
  updateToolCard(doc, details, { ...done, native: { ...(done.native as object) } });
  assert.equal(summary.querySelector('.image-thumbnail-open'), open);

  updateToolCard(doc, details, { ...done, native: { type: 'imageGeneration', status: 'completed', fileId: 'fixture' } });
  assert.equal(summary.querySelector('.tool-image-thumbnail'), null);
  assert.match(summary.textContent!, /Preview unavailable/);

  updateToolCard(doc, details, { ...done, native: { type: 'imageGeneration', status: 'completed', result: 'PHN2Zz4=' } });
  await Promise.resolve();
  assert.match(summary.querySelector('.tool-image-thumbnail')?.textContent ?? '', /Image unavailable/);
  updateToolCard(doc, details, { ...done, isError: true });
  assert.equal(summary.querySelector('.tool-image-thumbnail'), null);
  disposeToolCard(details);
});

test('thumbnail sizing uses the tighter axis and does not upscale small images', async () => {
  const { window } = new JSDOM();
  const doc = window.document;
  const plugin = definePresentationPlugin<ToolCardData>({ id: 'fixture.sizing', supports: () => true, mount(context) {
    const preview = toolImagePreview(context, async () => new Blob(['fixture']));
    return { update: data => preview.update(codexImagePath(data)) ?? rawToolPresentation(data), dispose: preview.dispose };
  } });
  for (const [naturalWidth, naturalHeight, width] of [[440, 80, 220], [400, 800, 72], [40, 30, 40]]) {
    const data: ToolCardData = { toolStatus: 'result', native: codex };
    const details = renderToolCard(doc, data, createToolDetails(doc, new Map(), 'image'), plugin);
    doc.body.append(details);
    await Promise.resolve();
    const thumbnail = details.querySelector<HTMLButtonElement>('.tool-image-thumbnail button')!;
    const image = thumbnail.querySelector('img')!;
    Object.defineProperties(image, { naturalWidth: { value: naturalWidth }, naturalHeight: { value: naturalHeight } });
    assert.equal(thumbnail.hidden, true);
    image.dispatchEvent(new window.Event('load'));
    assert.equal(thumbnail.hidden, false);
    assert.equal(thumbnail.style.width, `${width}px`);
    assert.equal(details.open, false);
    disposeToolCard(details);
    details.remove();
  }
});
