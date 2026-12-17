import { batch, createMemo, createRenderEffect, createRoot, createSignal } from 'solid-js';
import { newlineHint, sendHint, type ComposerHint } from '../composer-hints';

export interface PrimaryActionState {
  mainBusy: boolean;
  preparing: boolean;
  sessionUnavailable: boolean;
  stopLabel?: string;
}

export type KeyboardSubmissionMode = "normal" | "steer" | "followUp";

export interface ComposerKeyboardEvent {
  key: string;
  shiftKey: boolean;
  altKey: boolean;
  isComposing: boolean;
  keyCode: number;
}

/** Maps Enter/Option-Enter to delivery in the current main-agent state. */
export function keyboardSubmissionMode(event: ComposerKeyboardEvent, mainBusy: boolean): KeyboardSubmissionMode | undefined {
  if (event.key !== "Enter" || event.shiftKey || event.isComposing || event.keyCode === 229) return undefined;
  if (!mainBusy) return "normal";
  return event.altKey ? "followUp" : "steer";
}

export function keyboardHints(mainBusy: boolean): readonly ComposerHint[] {
  return mainBusy
    ? [{ text: 'Enter to steer' }, { text: 'Option-Enter to queue', modifiers: ['alt'] }, newlineHint]
    : [sendHint, newlineHint];
}

export function keyboardHint(mainBusy: boolean): string {
  return keyboardHints(mainBusy).map(hint => hint.text).join(' · ');
}

const primaryActions = new WeakMap<HTMLButtonElement, (state: PrimaryActionState) => void>();

function mountPrimaryAction(button: HTMLButtonElement, initial: PrimaryActionState): (state: PrimaryActionState) => void {
  // The graph is local to this weakly keyed button; it has no external listeners.
  return createRoot(_dispose => {
    const [busy, setBusy] = createSignal(initial.mainBusy);
    const [preparing, setPreparing] = createSignal(initial.preparing);
    const [unavailable, setUnavailable] = createSignal(initial.sessionUnavailable);
    const action = createMemo(() => busy() ? 'stop' : 'send');
    const disabled = createMemo(() => !busy() && (preparing() || unavailable()));
    createRenderEffect(() => {
      const name = action();
      if (button.dataset.action !== name) {
        button.dataset.action = name;
        button.replaceChildren(icon(button.ownerDocument, name));
      }
    });
    createRenderEffect(() => { button.disabled = disabled(); });
    return (state: PrimaryActionState) => batch(() => {
      setBusy(state.mainBusy); setPreparing(state.preparing); setUnavailable(state.sessionUnavailable);
    });
  }, null);
}

/** Keep the primary composer affordance stable while its main-agent action changes. */
export function renderPrimaryAction(button: HTMLButtonElement, state: PrimaryActionState): void {
  const update = primaryActions.get(button);
  if (update) update(state);
  else primaryActions.set(button, mountPrimaryAction(button, state));
  // The host can override the title for input locks directly after this call.
  // Reassert the default so unlocking restores it even with an unchanged action.
  const label = state.mainBusy ? state.stopLabel || 'Stop Pi' : 'Send message';
  if (button.title !== label) button.title = label;
  if (button.getAttribute('aria-label') !== label) button.setAttribute('aria-label', label);
}

/** Size the draft field to its contents without allowing it to take over the editor. */
export function resizeComposer(textarea: HTMLTextAreaElement, minHeight = 40, maxHeight = 160): void {
  if (textarea.ownerDocument.defaultView?.CSS?.supports('field-sizing', 'content')) return;
  // Measuring the content forces layout. Hold the shell at its current
  // height so that measurement cannot briefly enlarge the transcript pane and
  // clamp its scrollTop (even when the final composer height is unchanged).
  const shell = textarea.parentElement?.closest<HTMLElement>('#composer-shell, [data-pi-id="composer-shell"]');
  const shellHeight = shell?.style.height ?? "";
  if (shell) shell.style.height = `${shell.offsetHeight}px`;
  try {
    // An auto-height flex child stretches to the held shell height, preventing
    // scrollHeight from shrinking after content is removed. Measure at the floor.
    textarea.style.height = `${minHeight}px`;
    const contentHeight = textarea.scrollHeight;
    const height = Math.min(Math.max(contentHeight, minHeight), maxHeight);
    textarea.style.height = `${height}px`;
    textarea.style.overflowY = contentHeight > maxHeight ? "auto" : "hidden";
  } finally {
    if (shell) shell.style.height = shellHeight;
  }
}

function icon(document: Document, name: "send" | "stop"): SVGSVGElement {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("width", "16");
  svg.setAttribute("height", "16");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("fill", "currentColor");
  path.setAttribute("d", name === "send" ? "M1.3 1.2 15 8 1.3 14.8l2.2-5.3H9V6.5H3.5z" : "M3 3h10v10H3z");
  svg.append(path);
  return svg;
}
