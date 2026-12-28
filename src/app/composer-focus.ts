import { installTranscriptPointerSelection } from './transcript-pointer-selection';

const editable = 'input, textarea, select, label, [contenteditable]:not([contenteditable="false"])';

export function hasTranscriptSelection(root: HTMLElement): boolean {
  const selection = root.ownerDocument.getSelection();
  if (!selection || selection.isCollapsed) return false;
  const viewport = root.querySelector('[data-pi-id="transcript-viewport"]');
  return !!viewport && (viewport.contains(selection.anchorNode) || viewport.contains(selection.focusNode));
}

/** The project shell owns pointer-to-prompt handoff, not individual harness controls. */
export function installComposerFocus(window: Window, activeRoot: () => HTMLElement | undefined): void {
  const { document } = window;
  const restoreDraftCaret = installTranscriptPointerSelection(window, activeRoot);
  let inputRevision = 0;
  const inputStarted = () => { inputRevision++; };
  document.addEventListener('pointerdown', inputStarted, true);
  document.addEventListener('keydown', inputStarted, true);
  const restore = (root: HTMLElement, beforeFocus?: () => boolean) => {
    if (root !== activeRoot() || !document.hasFocus() || document.querySelector('dialog[open]') ||
      root.querySelector('.modal-overlay.open')) return;
    const prompt = root.querySelector<HTMLTextAreaElement>('[data-pi-id="prompt"]');
    if (prompt && (!beforeFocus || beforeFocus()) && document.activeElement !== prompt) prompt.focus({ preventScroll: true });
  };
  const afterDefault = (root: HTMLElement, beforeFocus?: () => boolean) => {
    const revision = inputRevision;
    // Run after native Copy has read the range or close listeners have handed off focus.
    window.setTimeout(() => { if (inputRevision === revision) restore(root, beforeFocus); }, 0);
  };
  document.addEventListener('click', event => {
    const root = activeRoot();
    if (!root || event.detail === 0 || event.button !== 0 || hasTranscriptSelection(root)) return;
    // The actual event path includes the modal even if the handler just closed it.
    const target = event.target as Element | null;
    if (!target?.closest || target.closest(editable) ||
      event.composedPath().some(node => (node as Element).matches?.('dialog, .modal-overlay')) ||
      document.activeElement?.matches(`:not([data-pi-id="prompt"]):is(${editable})`)) return;
    restore(root);
  });
  document.addEventListener('copy', event => {
    const root = activeRoot();
    const selection = document.getSelection();
    if (!root || !selection || !hasTranscriptSelection(root) ||
      document.activeElement?.matches(`:not([data-pi-id="prompt"]):is(${editable})`)) return;
    const { anchorNode, anchorOffset, focusNode, focusOffset } = selection;
    afterDefault(root, () => {
      if (event.defaultPrevented || selection.isCollapsed || selection.anchorNode !== anchorNode ||
        selection.anchorOffset !== anchorOffset || selection.focusNode !== focusNode || selection.focusOffset !== focusOffset) return false;
      selection.removeAllRanges();
      restoreDraftCaret();
      return true;
    });
  }, true);
  document.addEventListener('close', event => {
    const dialog = event.target as HTMLDialogElement;
    const root = activeRoot();
    if (root && dialog.localName === 'dialog' && !dialog.open && !document.querySelector('dialog[open]')) afterDefault(root);
  }, true);
}
