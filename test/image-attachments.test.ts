import assert from 'node:assert/strict';
import test from 'node:test';
import { temporaryAttachmentStore } from '../src/attachment-store';
import { DEFAULT_IMAGE_INPUT, pastedImageBudget } from '../src/session-message-input';
import { attachmentArray, fitPastedImage, referencedAttachments, validateImageBlob, validateImageContents, validateAttachments, MAX_IMAGE_BYTES, type ImageAttachment } from '../src/image-attachments';
import { clearDraft, initialComposerState } from '../src/pi/composer-state';
import { persistWebviewState, restoreComposerState } from '../src/pi/webview-state';
import { SteeringTranscript } from '../src/pi/steering-transcript';

const image = (id: string): ImageAttachment => ({ id, name: 'Screenshot.png', mimeType: 'image/png', size: 3 });
const wire = { type: 'image' as const, mimeType: 'image/png', data: 'YWJj' };

test('image validation bounds formats, encoding, count and total bytes', () => {
  assert.deepEqual(validateImageContents([wire]), [wire]);
  for (const invalid of [{ ...wire, mimeType: 'image/svg+xml' }, { ...wire, data: 'javascript:alert(1)' }, { ...wire, data: 'a' }, Array(9).fill(wire), { images: [wire] }]) assert.throws(() => validateImageContents(Array.isArray(invalid) ? invalid : [invalid]));
  assert.throws(() => validateImageBlob(new Blob(['svg'], { type: 'image/svg+xml' })));
  assert.throws(() => validateImageBlob(new Blob([new Uint8Array(MAX_IMAGE_BYTES + 1)], { type: 'image/png' })));
  assert.throws(() => validateAttachments(Array(3).fill({ ...image('large'), size: MAX_IMAGE_BYTES })));
  assert.deepEqual(attachmentArray([{ ...image('bad'), id: '../file' }]), []);
});

test('paste uses the remaining bounded draft budget and keeps fitting bytes intact', async () => {
  const capabilities = { images: { ...DEFAULT_IMAGE_INPUT, maxImageBytes: 100, maxTotalBytes: 120, maxImages: 2 } };
  const existing = [{ mimeType: 'image/png', size: 80 }];
  assert.equal(pastedImageBudget('image/jpeg', existing, capabilities), 40);
  assert.throws(() => pastedImageBudget('image/jpeg', [...existing, ...existing], capabilities), /Attach at most 2/);
  assert.throws(() => pastedImageBudget('image/svg+xml', [], capabilities), /format/);
  const blob = new Blob(['animation'], { type: 'image/gif' });
  assert.equal(await fitPastedImage(blob, 10), blob);
  await assert.rejects(fitPastedImage(blob, 1), /without losing animation/);
  await assert.rejects(fitPastedImage(blob, 0), /No image space remains/);
});

test('temporary attachment retirement releases only its own bytes and preserves a started Send read', async () => {
  const images = new Map<string, Blob>();
  const blob = new Blob(['abc'], { type: 'image/png' });
  const sibling = temporaryAttachmentStore(images, async () => {});
  const kept = await sibling.put(blob, 'sibling');
  for (let i = 0; i < 3; i++) {
    const store = temporaryAttachmentStore(images, async () => {});
    const sent = await store.put(blob, 'sent');
    const draft = await store.put(blob, 'unsent');
    const reading = store.get(sent);
    store.retainDraft({ attachments: [draft] });
    assert.equal(images.has(sent.id), false);
    assert.ok(images.has(draft.id));
    store.dispose();
    assert.equal(await reading, blob);
    assert.deepEqual([...images.keys()], [kept.id]);
    await assert.rejects(store.get(draft), /missing/);
  }
  assert.equal(await sibling.get(kept), blob);
  sibling.dispose();
  assert.equal(images.size, 0);
});

test('a paste still decoding when its temporary session closes cannot register a late blob', async () => {
  const images = new Map<string, Blob>();
  let finish!: () => void;
  const decoding = new Promise<void>(resolve => { finish = resolve; });
  const store = temporaryAttachmentStore(images, () => decoding);
  const pending = store.put(new Blob(['abc'], { type: 'image/png' }), 'late');
  store.dispose();
  finish();
  await assert.rejects(pending, /session closed/);
  assert.equal(images.size, 0);
});

test('image-only sends clear editable attachments without changing a captured payload', () => {
  const original = { ...initialComposerState(), attachments: [image('a')] };
  const captured = original.attachments;
  const cleared = clearDraft(original);
  assert.deepEqual(cleared.attachments, []);
  assert.deepEqual(captured, [image('a')]);
  assert.deepEqual(cleared.recovered, []);
  assert.equal(Object.hasOwn(cleared, 'submission'), false);
});

test('reload never restores submitted images or an in-flight request', () => {
  const sending = clearDraft({ ...initialComposerState(), attachments: [image('a')] });
  const saved = persistWebviewState({ restore: { path: '/fixture' } }, sending);
  assert.equal(JSON.stringify(saved).includes(wire.data), false);
  const restored = restoreComposerState(JSON.parse(JSON.stringify(saved)));
  assert.equal(Object.hasOwn(restored, 'submission'), false);
  assert.deepEqual(restored.attachments, []);
  assert.deepEqual([...referencedAttachments(saved)], []);
});

test('image steering never reconciles against caption-only user messages or text-only recovery', () => {
  const projection = new SteeringTranscript();
  projection.begin('one', 'caption', 'sending', [wire]);
  projection.snapshot([{ key: 'text', role: 'user', content: 'caption' }]);
  projection.recover(['caption']);
  assert.equal(projection.project([]).length, 1);
  projection.snapshot([{ key: 'image', role: 'user', content: [{ type: 'text', text: 'caption' }, wire] }]);
  assert.equal(projection.project([]).length, 0);
  assert.equal(projection.project([{ key: 'image', role: 'user' }])[0].key, 'steering:one');
});
