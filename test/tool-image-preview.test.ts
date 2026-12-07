import assert from 'node:assert/strict';
import test from 'node:test';
import { JSDOM } from 'jsdom';
import { antigravityImagePath } from '../src/antigravity/card-plugins';
import { codexImagePath } from '../src/codex/card-plugins';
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
  await Promise.resolve();
  assert.match(thumb.textContent!, /Image unavailable/);
  assert.equal(details.querySelector('.tool-raw-output pre')?.textContent, data.resultOutput);
  assert.equal(details.open, false);
  updateToolCard(doc, details, { ...data, native: { ...codex } });
  assert.equal(details.querySelector('.tool-image-thumbnail'), thumb);
  assert.deepEqual(reads, [codex.path]);
  disposeToolCard(details);
  assert.equal(details.querySelector('.tool-image-thumbnail'), null);
});
