import { createSignal, For } from 'solid-js';
import { render } from 'solid-js/web';
import type { Discovery } from './extension-activation';
import { extensionDirectory } from './extension-settings';
import { closeModal, showModal } from './modal-motion';
import { navigateDialogActions } from './dialog-actions';

export function reviewExtensions(doc: Document, entries: readonly Discovery[],
  decide: (entry: Discovery, approve: boolean) => Promise<boolean>): () => void {
  if (!entries.length) return () => {};
  const mount = doc.createElement('div');
  doc.body.append(mount);
  let dialog!: HTMLDialogElement, heading!: HTMLHeadingElement;
  let disposed = false, committed = 0;
  const unmount = render(() => (
    <dialog ref={dialog} class="nimrod-modal" aria-labelledby="extension-review-title" aria-describedby="extension-review-description">
      <div class="modal-stack">
        <header class="modal-header">
          <h2 ref={heading} id="extension-review-title" class="modal-title" tabIndex={-1}>Review extensions</h2>
          <p id="extension-review-description" class="modal-description">Approved JavaScript can access all projects in this window. This includes existing approvals and future updates to the same installation. Extensions you don't choose will be shown the next time you open this project.</p>
        </header>
        <div class="modal-body">
          <For each={entries}>{(entry, index) => {
            const { manifest } = entry;
            const programs = Object.values(manifest.processes ?? {}).map(item => item.executable);
            const [status, setStatus] = createSignal('');
            const [busy, setBusy] = createSignal(false);
            const choose = async (approve: boolean) => {
              if (!dialog.open || busy()) return;
              setBusy(true);
              setStatus(approve ? 'Approving…' : 'Denying…');
              let saved = false;
              try { saved = await decide(entry, approve); } catch { /* Leave the row retryable. */ }
              if (disposed || !dialog.open) return;
              if (!saved) { setStatus('Could not save this decision. Try again.'); setBusy(false); return; }
              setStatus(approve ? 'Approved' : 'Denied');
              if (++committed === entries.length) closeModal(dialog);
            };
            const title = `extension-review-name-${index()}`;
            let deny!: HTMLButtonElement, approve!: HTMLButtonElement;
            return <section class="extension-review-entry" aria-labelledby={title}>
              <div id={title}><strong>{manifest.name}</strong></div>
              <p class="modal-description">{extensionDirectory(entry.slot)} · {manifest.version === 1 || manifest.entry ? 'Runs code in Nimrod' : 'Styles or themes only'}{programs.length ? ` · Can run ${programs.join(', ')}` : ''}</p>
              <div class="modal-actions" onKeyDown={event => { if (!busy()) navigateDialogActions(event, deny, approve); }}>
                <span class="modal-description" role="status">{status()}</span>
                <button ref={deny} type="button" class="secondary utility-button" aria-label={`Deny ${manifest.name}`} aria-disabled={busy()} onClick={() => void choose(false)}>Deny</button>
                <button ref={approve} type="button" aria-label={`Approve ${manifest.name}`} aria-disabled={busy()} onClick={() => void choose(true)}>Approve</button>
              </div>
            </section>;
          }}</For>
        </div>
        <footer class="modal-actions"><button type="button" class="secondary utility-button" onClick={() => closeModal(dialog)}>Close</button></footer>
      </div>
    </dialog>
  ), mount);
  function dispose() {
    if (disposed) return;
    disposed = true;
    doc.removeEventListener('close', open, true);
    dialog.removeEventListener('close', dispose);
    if (dialog.open) closeModal(dialog);
    unmount();
    mount.remove();
  }
  function open() {
    if (disposed || dialog.open || doc.querySelector('dialog[open]')) return;
    doc.removeEventListener('close', open, true);
    showModal(dialog);
    heading.focus({ preventScroll: true });
  }
  dialog.addEventListener('close', dispose);
  doc.addEventListener('close', open, true);
  open();
  return dispose;
}
