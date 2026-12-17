import { batch, createMemo, createRenderEffect, createRoot, createSignal, indexArray, onCleanup } from 'solid-js';
import { reconcileRetainedChildren } from './solid-retained-dom';

/** Presentation metadata only; each integration still owns keyboard delivery. */
export type ComposerModifier = 'shift' | 'alt' | 'control' | 'meta';
export interface ComposerHint {
  text: string;
  /** Exact held modifiers. Omit for status text or unmodified shortcuts. */
  modifiers?: readonly ComposerModifier[];
}
export type ComposerHints = string | readonly ComposerHint[];

export const sendHint: ComposerHint = { text: 'Enter to send' };
export const newlineHint: ComposerHint = { text: 'Shift+Enter for newline', modifiers: ['shift'] };

const modifierBit = { shift: 1, alt: 2, control: 4, meta: 8 } as const;

/** Shared by all mounted conversations, without interpreting hint text or harness identity. */
export function installComposerHints(prompt: HTMLTextAreaElement, container: HTMLElement, options: {
  enabled(): boolean;
  signal: AbortSignal;
}): { render(hints: ComposerHints): void; reset(): void } {
  const document = prompt.ownerDocument;
  const window = document.defaultView!;
  let composing = false;
  let windowFocused = true;
  let disposed = options.signal.aborted;

  const eligible = () => options.enabled() && document.activeElement === prompt && windowFocused && !document.hidden && !composing;
  return createRoot(dispose => {
    const [hints, setHints] = createSignal<ComposerHints>();
    const [held, setHeld] = createSignal(0);
    const plain = createMemo(() => {
      const value = hints();
      return typeof value === 'string' ? value : undefined;
    });
    const plainText = document.createTextNode('');
    createRenderEffect(() => { plainText.data = plain() ?? ''; });
    const entries = indexArray(() => {
      const value = hints();
      return typeof value === 'string' ? undefined : value;
    }, (hint, index) => {
      const node = document.createElement('span');
      const label = document.createTextNode('');
      node.append(label);
      const text = createMemo(() => hint().text);
      const modifiers = createMemo(() => hint().modifiers?.reduce((mask, modifier) => mask | modifierBit[modifier], 0) ?? 0);
      const highlighted = createMemo(() => held() !== 0 && held() === modifiers());
      createRenderEffect(() => { label.data = text(); });
      createRenderEffect(() => { node.classList.toggle('composer-hint-active', highlighted()); });
      onCleanup(() => { node.classList.remove('composer-hint-active'); });
      return index ? [document.createTextNode(' · '), node] : [node];
    });
    // Only the list's shape changes placement; a hint updates its own label
    // and modifier class. Key repeat never invalidates the list.
    const nodes = createMemo<readonly Node[] | undefined>(() => {
      const value = hints();
      const spans = entries(); // Dispose the indexed scopes when switching to status text.
      return value === undefined ? undefined : typeof value === 'string' ? [plainText] : spans.flat();
    }, undefined, { equals: (a, b) => a === b || (!!a && !!b && a.length === b.length && a.every((node, i) => node === b[i])) });
    createRenderEffect(() => {
      const next = nodes();
      if (next) reconcileRetainedChildren(container, next);
    });

    function reset(): void { setHeld(0); }
    function keyboard(event: KeyboardEvent): void {
      if (event.isComposing || event.keyCode === 229 || !eligible()) { reset(); return; }
      setHeld((event.shiftKey ? modifierBit.shift : 0) | (event.altKey ? modifierBit.alt : 0)
        | (event.ctrlKey ? modifierBit.control : 0) | (event.metaKey ? modifierBit.meta : 0));
    }
    if (!disposed) {
      const listenerOptions = { signal: options.signal };
      window.addEventListener('keydown', keyboard, { ...listenerOptions, capture: true });
      window.addEventListener('keyup', keyboard, { ...listenerOptions, capture: true });
      window.addEventListener('blur', () => { windowFocused = false; reset(); }, listenerOptions);
      window.addEventListener('focus', () => { windowFocused = true; reset(); }, listenerOptions);
      prompt.addEventListener('blur', reset, listenerOptions);
      prompt.addEventListener('compositionstart', () => { composing = true; reset(); }, listenerOptions);
      prompt.addEventListener('compositionend', () => { composing = false; reset(); }, listenerOptions);
      document.addEventListener('visibilitychange', reset, listenerOptions);
      const abort = () => { disposed = true; dispose(); };
      options.signal.addEventListener('abort', abort, { once: true });
      onCleanup(() => { options.signal.removeEventListener('abort', abort); });
    } else dispose();

    return {
      reset() { if (!disposed) reset(); },
      render(value) {
        if (disposed) return;
        batch(() => {
          if (!eligible()) reset();
          setHints(value);
        });
      },
    };
  }, null);
}
