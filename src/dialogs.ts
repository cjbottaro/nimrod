import { createMemo, createRenderEffect, createRoot, createSignal } from 'solid-js';
import { showModal, closeModal } from './modal-motion';
import { resizeComposer } from './pi/composer-dom';
import { confirmationKey, labelDialogAction, navigateDialogActions } from './dialog-actions';

interface HostDialogPage { title: string; options?: string[]; message?: string; action: string; }

function mountHostDialog(doc: Document) {
  return createRoot(dispose => {
    const dialog = doc.querySelector<HTMLDialogElement>('#host-dialog')!;
    const title = dialog.querySelector<HTMLElement>('#host-dialog-title')!;
    const description = dialog.querySelector<HTMLElement>('#host-dialog-description')!;
    const select = dialog.querySelector<HTMLSelectElement>('#host-dialog-select')!;
    const input = dialog.querySelector<HTMLTextAreaElement>('#host-dialog-input')!;
    const cancel = dialog.querySelector<HTMLButtonElement>('button[value="cancel"]')!;
    const confirm = dialog.querySelector<HTMLButtonElement>('button[value="ok"]')!;
    const [page, present] = createSignal<HostDialogPage>();
    const kind = createMemo(() => page()?.options !== undefined ? 'choose' : page()?.message !== undefined ? 'confirm' : 'input');
    createRenderEffect(() => {
      const current = page();
      if (!current) return;
      if (title.textContent !== current.title) title.textContent = current.title;
      const message = current.message ?? '';
      if (description.textContent !== message) description.textContent = message;
    });
    createRenderEffect(() => {
      if (!page()) return;
      select.hidden = kind() !== 'choose';
      input.hidden = kind() !== 'input';
    });
    createRenderEffect(() => {
      const values = page()?.options ?? [];
      // Patch the native select in place. Its own keyboard/selection behavior
      // remains native; the controller applies the per-open selected index.
      for (const [index, value] of values.entries()) {
        let option = select.options[index];
        if (!option) { option = doc.createElement('option'); select.append(option); }
        if (option.value !== value) option.value = value;
        if (option.textContent !== value) option.textContent = value;
      }
      if (select.options.length > values.length) select.options.length = values.length;
    });
    createRenderEffect(() => {
      const current = page();
      if (!current) return;
      const confirmation = kind() === 'confirm';
      labelDialogAction(cancel, 'Cancel', confirmation ? 'Escape' : undefined);
      labelDialogAction(confirm, current.action, confirmation ? 'Enter' : undefined);
    });
    return { dialog, select, input, cancel, confirm, present, dispose };
  });
}

export class Dialogs {
  private queue = Promise.resolve();
  private generation = 0;
  private owners = new Map<string, number>();
  private activeOwner?: string;
  private finishActive?: () => void;
  private disposed = false;
  private readonly view: ReturnType<typeof mountHostDialog>;

  constructor(doc: Document = document) { this.view = mountHostDialog(doc); }

  cancel(owner?: string): void {
    if (owner) this.owners.set(owner, (this.owners.get(owner) || 0) + 1);
    else this.generation++;
    if (this.view.dialog.open && (!owner || this.activeOwner === owner)) closeModal(this.view.dialog, 'cancel');
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.cancel();
    this.finishActive?.();
    this.view.dispose();
  }

  private show(title: string, options?: string[], prefill?: string, message?: string, owner?: string, action = 'Confirm', selectPrefill = false): Promise<string | undefined> {
    const generation = this.generation;
    const ownerGeneration = owner ? this.owners.get(owner) : undefined;
    const result = this.queue.then(() => new Promise<string | undefined>(resolve => {
      if (this.disposed || generation !== this.generation || (owner && ownerGeneration !== this.owners.get(owner))) { resolve(undefined); return; }
      const { dialog, select, input, cancel, confirm, present } = this.view;
      this.activeOwner = owner;
      present({ title, options, message, action });
      if (select.options.length) select.selectedIndex = 0;
      // Prefill once on entry, never on a resize, keystroke or view update.
      input.value = prefill || '';
      dialog.returnValue = '';
      const win = dialog.ownerDocument.defaultView!;
      let resizeFrame: number | undefined;
      const scheduleResize = () => {
        if (input.hidden || win.CSS?.supports('field-sizing', 'content') || resizeFrame !== undefined) return;
        resizeFrame = win.requestAnimationFrame(() => {
          resizeFrame = undefined;
          if (dialog.open) resizeComposer(input);
        });
      };
      const onKey = (event: KeyboardEvent) => {
        if (!dialog.open) return;
        if (message !== undefined) confirmationKey(event, dialog, cancel, confirm);
        else if (event.target === input && event.key === 'Enter' && !event.shiftKey) {
          if (event.isComposing || event.keyCode === 229) return;
          event.preventDefault(); event.stopPropagation();
          if (!event.repeat && !confirm.disabled) closeModal(dialog, confirm.value);
        } else navigateDialogActions(event, cancel, confirm);
      };
      const finish = () => {
        dialog.removeEventListener('close', finish);
        dialog.removeEventListener('keydown', onKey);
        input.removeEventListener('input', scheduleResize);
        win.removeEventListener('resize', scheduleResize);
        if (resizeFrame !== undefined) win.cancelAnimationFrame(resizeFrame);
        this.finishActive = undefined;
        this.activeOwner = undefined;
        resolve(this.disposed || dialog.returnValue !== 'ok' ? undefined : options ? select.value : message !== undefined ? 'confirmed' : input.value);
      };
      this.finishActive = finish;
      dialog.addEventListener('keydown', onKey);
      input.addEventListener('input', scheduleResize);
      win.addEventListener('resize', scheduleResize);
      dialog.addEventListener('close', finish);
      input.style.height = '';
      input.style.overflowY = '';
      showModal(dialog);
      if (!input.hidden) resizeComposer(input);
      if (options) select.focus();
      else if (message === undefined) {
        input.focus();
        if (selectPrefill) input.select();
      } else confirm.focus();
    }));
    this.queue = result.then(() => {}, () => {});
    return result;
  }
  choose(title: string, options: string[], owner?: string): Promise<string | undefined> { return this.show(title, options, undefined, undefined, owner); }
  input(title: string, prefill?: string, owner?: string, action = 'Confirm', selectPrefill = false): Promise<string | undefined> { return this.show(title, undefined, prefill, undefined, owner, action, selectPrefill); }
  async confirm(title: string, message: string, owner?: string, action = 'Confirm'): Promise<boolean> { return (await this.show(title, undefined, undefined, message, owner, action)) !== undefined; }
}
