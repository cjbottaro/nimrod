import { createMemo, createRenderEffect, createRoot, createSignal, onCleanup } from 'solid-js';
import type { ResponseTrim } from './response-markdown';

type Edge = keyof ResponseTrim;

interface TrimOptions {
  initial: ResponseTrim;
  full: ResponseTrim;
  preview(range: ResponseTrim, reveal: Edge): void;
  save(trim: ResponseTrim | null): Promise<void>;
  report(error: unknown): void;
}

export function createPopoutTrim(win: Window, { initial, full, preview, save, report }: TrimOptions) {
  return createRoot(dispose => {
    const document = win.document;
    const listeners = new (win as Window & typeof globalThis).AbortController();
    const events = { signal: listeners.signal };
    const track = document.createElement('div');
    track.className = 'popout-trim-control';
    track.dir = 'ltr';
    track.setAttribute('role', 'group');
    track.setAttribute('aria-label', 'Response trim');
    const rail = document.createElement('div');
    rail.className = 'popout-trim-rail';
    rail.setAttribute('aria-hidden', 'true');
    const overlay = document.createElement('div');
    overlay.className = 'popout-trim-handles';
    track.append(rail, overlay);
    const createHandle = (edge: Edge, label: string) => {
      const handle = document.createElement('div');
      handle.className = `popout-trim-handle popout-trim-${edge}`;
      const input = document.createElement('input');
      input.type = 'range';
      input.min = '0'; input.max = String(full.end); input.step = '1';
      input.tabIndex = 0;
      input.setAttribute('aria-label', label);
      // Keep native keyboard/AT behavior, but own the pointer target outside the native thumb's shadow DOM.
      const thumb = document.createElement('span');
      thumb.className = 'popout-trim-thumb';
      thumb.setAttribute('aria-hidden', 'true');
      thumb.title = label;
      handle.append(input, thumb);
      overlay.append(handle);
      return { input, thumb };
    };
    const edges = ['start', 'end'] as const;
    const handles = { start: createHandle('start', 'Trim start'), end: createHandle('end', 'Trim end') };

    const same = (a: ResponseTrim, b: ResponseTrim) => a.start === b.start && a.end === b.end;
    const [range, setRange] = createSignal(initial, { equals: same });
    let saved = initial, requested = initial;
    let reveal: Edge = 'start', frame: number | undefined;
    let saving = false, disposed = false;
    const empty = createMemo(() => range().start === range().end);
    for (const edge of edges) {
      const boundary = createMemo(() => range()[edge]);
      const { input } = handles[edge];
      createRenderEffect(() => {
        input.value = String(boundary());
        track.style.setProperty(`--trim-${edge}`, `${boundary() / full.end * 100}%`);
      });
      createRenderEffect(() => {
        const label = boundary() === full.end ? 'After last block' : `Before block ${boundary() + 1} of ${full.end}`;
        input.setAttribute('aria-valuetext', empty() ? `${label}, no blocks kept` : label);
      });
    }
    function move(edge: Edge, value: number) {
      const current = range();
      const clamped = edge === 'start' ? Math.max(0, Math.min(value, current.end)) : Math.min(full.end, Math.max(value, current.start));
      if (clamped === current[edge]) {
        // A native input can cross the other boundary before dispatching input.
        handles[edge].input.value = String(clamped);
        return;
      }
      setRange({ ...current, [edge]: clamped });
      reveal = edge;
      frame ??= win.requestAnimationFrame(() => { frame = undefined; preview(range(), reveal); });
    }
    async function commit() {
      requested = range();
      if (saving) return;
      saving = true;
      try {
        while (!disposed && !same(saved, requested)) {
          const pending = requested;
          try {
            await save(same(pending, full) ? null : pending);
            saved = pending;
          } catch (error) {
            if (!disposed) report(error);
            if (same(pending, requested)) break;
          }
        }
      } finally { saving = false; }
    }
    let drag: { edge: Edge; pointer: number; x: number; boundary: number; width: number } | undefined;
    function endDrag() {
      if (!drag) return;
      const { edge, pointer } = drag;
      drag = undefined;
      track.removeAttribute('data-dragging');
      const { thumb } = handles[edge];
      if (thumb.hasPointerCapture(pointer)) thumb.releasePointerCapture(pointer);
      if (!disposed) void commit();
    }
    win.addEventListener('blur', endDrag, events);
    for (const edge of edges) {
      const { input, thumb } = handles[edge];
      const focus = () => input.focus({ preventScroll: true });
      const owns = (event: PointerEvent) => drag?.pointer === event.pointerId && drag.edge === edge;
      thumb.addEventListener('pointerdown', event => {
        if (!event.isPrimary || event.button !== 0 || drag) return;
        event.preventDefault(); // Suppress pointer focus default so the range keeps focus on release.
        focus();
        const { width } = rail.getBoundingClientRect();
        if (!width) return;
        thumb.setPointerCapture(event.pointerId);
        drag = { edge, pointer: event.pointerId, x: event.clientX, boundary: range()[edge], width };
        track.setAttribute('data-dragging', '');
      }, events);
      thumb.addEventListener('pointermove', event => {
        if (!owns(event) || !drag) return;
        if (event.pointerType === 'mouse' && !(event.buttons & 1)) { endDrag(); return; }
        move(edge, drag.boundary + Math.round((event.clientX - drag.x) / drag.width * full.end));
      }, events);
      for (const event of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) {
        thumb.addEventListener(event, event => { if (owns(event)) endDrag(); }, events);
      }
      thumb.addEventListener('click', focus, events);
      input.addEventListener('keydown', event => {
        // WebKit can skip native sliders in sequential focus. Preserve Tab within
        // the pair; leave Tab out of the pair and all other keys to the browser.
        if (event.defaultPrevented || event.key !== 'Tab' || event.altKey || event.ctrlKey || event.metaKey
          || event.shiftKey !== (edge === 'end')) return;
        const other = handles[edge === 'start' ? 'end' : 'start'].input;
        other.focus({ preventScroll: true });
        if (document.activeElement === other) event.preventDefault();
      }, events);
      input.addEventListener('input', () => move(edge, input.valueAsNumber), events);
      input.addEventListener('change', () => { void commit(); }, events);
    }
    rail.addEventListener('click', event => {
      const { left, width } = rail.getBoundingClientRect();
      if (!width) return;
      const value = Math.round(Math.max(0, Math.min(1, (event.clientX - left) / width)) * full.end);
      const { start, end } = range();
      const distanceToStart = Math.abs(value - start), distanceToEnd = Math.abs(value - end);
      const edge = distanceToStart === distanceToEnd
        ? (value <= start ? 'start' : 'end') : distanceToStart < distanceToEnd ? 'start' : 'end';
      handles[edge].input.focus({ preventScroll: true });
      move(edge, value);
      void commit();
    }, events);
    onCleanup(() => {
      disposed = true;
      listeners.abort();
      endDrag();
      if (frame !== undefined) win.cancelAnimationFrame(frame);
    });
    return { track, range, dispose };
  });
}
