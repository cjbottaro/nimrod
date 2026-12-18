import { createSignal, Index } from 'solid-js';
import { render } from 'solid-js/web';
import { labelDialogAction } from './dialog-actions';

interface HostDialogPage { title: string; options?: string[]; message?: string; action: string; }
const noOptions: readonly string[] = [];

function setText(element: HTMLElement, value: string) {
  if (element.textContent !== value) element.textContent = value;
}

function setAction(button: HTMLButtonElement, label: string, shortcut?: 'Enter' | 'Escape') {
  if (button.textContent !== label || button.getAttribute('aria-keyshortcuts') !== (shortcut ?? null))
    labelDialogAction(button, label, shortcut);
}

/** Bind the retained HTML shell; Solid owns only the generated native options. */
export function mountHostDialog(doc: Document) {
  const dialog = doc.querySelector<HTMLDialogElement>('#host-dialog')!;
  const title = dialog.querySelector<HTMLElement>('#host-dialog-title')!;
  const description = dialog.querySelector<HTMLElement>('#host-dialog-description')!;
  const select = dialog.querySelector<HTMLSelectElement>('#host-dialog-select')!;
  const input = dialog.querySelector<HTMLTextAreaElement>('#host-dialog-input')!;
  const cancel = dialog.querySelector<HTMLButtonElement>('button[value="cancel"]')!;
  const confirm = dialog.querySelector<HTMLButtonElement>('button[value="ok"]')!;
  const [values, setValues] = createSignal(noOptions);
  const dispose = render(() => <Index each={values()}>{value => <option value={value()}>{value()}</option>}</Index>, select);

  function present(page: HostDialogPage) {
    const choosing = page.options !== undefined;
    const confirmation = !choosing && page.message !== undefined;
    setText(title, page.title);
    setText(description, page.message ?? '');
    if (select.hidden === choosing) select.hidden = !choosing;
    const editing = !choosing && !confirmation;
    if (input.hidden === editing) input.hidden = !editing;
    setAction(cancel, 'Cancel', confirmation ? 'Escape' : undefined);
    setAction(confirm, page.action, confirmation ? 'Enter' : undefined);
    // Snapshot per open even if the caller reuses an array. Insertion into the
    // existing select adopts new JSX options into its document.
    setValues(page.options?.slice() ?? noOptions);
  }
  return { dialog, select, input, cancel, confirm, present, dispose };
}
