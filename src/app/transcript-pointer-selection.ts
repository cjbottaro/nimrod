import { showComposerCaret } from './composer-caret';

const viewportSelector = '[data-pi-id="transcript-viewport"]';
const nativeControl = 'a[href], button, input, textarea, select, label, summary, audio, video, img, [role="button"], [role="link"], [contenteditable], [draggable="true"]';

type Point = { node: Node; offset: number };
type Gesture = { viewport: HTMLElement; anchor: Point; x: number; y: number; moved: boolean };

/** WebKit's mouse-down default couples text selection to moving focus. Use a real
 * document Selection for the pointer gesture, without running that focus step. */
export function installTranscriptPointerSelection(window: Window, activeRoot: () => HTMLElement | undefined): void {
  const { document } = window;
  let gesture: Gesture | undefined;
  let frame = 0;
  let draft: { prompt: HTMLTextAreaElement; start: number; end: number; direction: 'forward' | 'backward' | 'none' } | undefined;
  let removeCaret: (() => void) | undefined;
  const paintCaret = () => {
    if (!removeCaret && draft && draft.start === draft.end && !draft.prompt.readOnly) {
      removeCaret = showComposerCaret(draft.prompt, draft.start);
    }
  };
  const stop = () => {
    gesture = undefined;
    if (frame) window.cancelAnimationFrame(frame);
    frame = 0;
  };
  const restoreDraftCaret = () => {
    stop();
    const saved = draft;
    draft = undefined;
    removeCaret?.(); removeCaret = undefined;
    // On blur, cache the old draft caret for re-entry. Do not refocus it.
    saved?.prompt.setSelectionRange(saved.start, saved.end, saved.direction);
  };
  const pointAt = (viewport: HTMLElement, x: number, y: number): Point | undefined => {
    const caret = document.caretPositionFromPoint?.(x, y);
    const range = caret ? undefined : document.caretRangeFromPoint?.(x, y);
    const node = caret?.offsetNode ?? range?.startContainer;
    if (node && viewport.contains(node)) return { node, offset: caret?.offset ?? range!.startOffset };
  };
  const extend = (current: Gesture) => {
    const { viewport, anchor, x, y } = current;
    const focused = draft?.prompt;
    if (!activeRoot()?.contains(viewport) || !viewport.contains(anchor.node) || document.activeElement !== focused) { stop(); return; }
    const box = viewport.getBoundingClientRect();
    const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
    const point = pointAt(viewport, clamp(x, box.left + 1, box.right - 1), clamp(y, box.top + 1, box.bottom - 1));
    const selection = document.getSelection();
    if (point && selection) {
      selection.setBaseAndExtent(anchor.node, anchor.offset, point.node, point.offset);
      paintCaret();
    }
  };
  const drag = () => {
    frame = 0;
    if (!gesture?.moved) return;
    const current = gesture;
    extend(current);
    if (gesture !== current) return;
    // Continue an explicit selection past the vertical pane edge, using its
    // normal scroll event path (including reader intent and virtualization).
    const { viewport, y } = current;
    const box = viewport.getBoundingClientRect();
    const outside = y < box.top ? y - box.top : y > box.bottom ? y - box.bottom : 0;
    if (!outside) return;
    const before = viewport.scrollTop;
    viewport.scrollTop += Math.sign(outside) * Math.min(20, 2 + Math.abs(outside) / 4);
    if (viewport.scrollTop !== before) frame = window.requestAnimationFrame(drag);
  };
  document.addEventListener('mousedown', event => {
    if (event.button !== 0 || event.defaultPrevented) return;
    const root = activeRoot();
    const target = event.target as Element | null;
    const viewport = target?.closest?.<HTMLElement>(viewportSelector);
    const prompt = root?.querySelector<HTMLTextAreaElement>('[data-pi-id="prompt"]');
    if (!viewport || !root?.contains(viewport) || !prompt || document.activeElement !== prompt ||
      target?.closest(nativeControl) || event.altKey || event.metaKey || event.ctrlKey ||
      window.getComputedStyle(target!).userSelect === 'none' || document.querySelector('dialog[open], .session-view:not([hidden]) .modal-overlay.open')) {
      restoreDraftCaret();
      return;
    }
    const point = pointAt(viewport, event.clientX, event.clientY);
    const selection = document.getSelection();
    if (!point || !selection) return;
    event.preventDefault();
    const previousAnchor = selection.anchorNode;
    const extending = event.shiftKey && previousAnchor && viewport.contains(previousAnchor);
    const anchor = extending ? { node: previousAnchor, offset: selection.anchorOffset } : point;
    if (!extending) restoreDraftCaret();
    draft ??= { prompt, start: prompt.selectionStart, end: prompt.selectionEnd, direction: prompt.selectionDirection };
    gesture = { viewport, anchor, x: event.clientX, y: event.clientY, moved: false };
    if (extending) {
      selection.setBaseAndExtent(anchor.node, anchor.offset, point.node, point.offset);
      paintCaret();
    } else if (event.detail >= 2) {
      selection.collapse(point.node, point.offset);
      const unit = event.detail === 2 ? 'word' : 'paragraphboundary';
      selection.modify('move', 'backward', unit);
      selection.modify('extend', 'forward', unit);
      if (selection.anchorNode && viewport.contains(selection.anchorNode) && viewport.contains(selection.focusNode)) {
        gesture.anchor = { node: selection.anchorNode, offset: selection.anchorOffset };
        paintCaret();
      } else restoreDraftCaret();
    }
  });
  document.addEventListener('mousemove', event => {
    if (!gesture) return;
    if (!(event.buttons & 1)) { stop(); return; }
    if (!gesture.moved && Math.hypot(gesture.x - event.clientX, gesture.y - event.clientY) < 3) return;
    gesture.moved = true;
    gesture.x = event.clientX; gesture.y = event.clientY;
    if (!frame) frame = window.requestAnimationFrame(drag);
  });
  document.addEventListener('mouseup', event => {
    if (event.button !== 0 || !gesture) return;
    event.preventDefault();
    if (gesture.moved) {
      gesture.x = event.clientX; gesture.y = event.clientY;
      extend(gesture);
    }
    stop();
  }, true);
  document.addEventListener('scroll', () => { if (gesture?.moved && !frame) frame = window.requestAnimationFrame(drag); }, { capture: true, passive: true });
  window.addEventListener('blur', stop);
  document.addEventListener('blur', event => { if (event.target === draft?.prompt) restoreDraftCaret(); }, true);
  document.addEventListener('keydown', event => {
    if (!draft || event.target !== draft.prompt || ['Control', 'Meta', 'Shift', 'Alt', 'AltGraph'].includes(event.key)) return;
    if (!event.altKey && !event.shiftKey && ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'c' ||
      event.ctrlKey && event.key === 'Insert')) return; // Native Copy reads the document range.
    restoreDraftCaret();
  }, true);
  for (const type of ['compositionstart', 'beforeinput', 'paste', 'cut']) {
    document.addEventListener(type, event => { if (event.target === draft?.prompt) restoreDraftCaret(); }, true);
  }
}
