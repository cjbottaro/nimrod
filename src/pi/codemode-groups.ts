import type { Row } from '../transcript-index';

/** Presentation slot only. Metadata, nesting, progress and recorded/live
 * precedence have already been resolved by the transcript index. */
export function mountCodemode(card: HTMLDetailsElement) {
  const doc = card.ownerDocument;
  const children = doc.createElement('div'); children.className = 'codemode-children';
  const count = doc.createElement('span'); count.className = 'codemode-count';
  const bar = doc.createElement('progress'); bar.className = 'codemode-progress';
  bar.setAttribute('aria-label', 'Completed calls out of calls discovered so far');
  card.querySelector('.tool-card-summary')!.append(count, bar);
  card.querySelector(':scope > summary')!.after(children);
  card.classList.add('codemode-group');
  const note = doc.createElement('div'); note.className = 'codemode-incomplete';
  note.textContent = 'Pi retained an incomplete call record.'; children.append(note);
  return { children, update(row: Row) {
    const { done, failed, stopped, complete, total } = row.progress!;
    const block = row.message.role === 'assistant' && Array.isArray(row.message.content) ? row.message.content[0] : row.message;
    const live = (!block.toolStatus || block.toolStatus === 'running') && block.uiPhase !== 'stopped';
    note.hidden = complete;
    const number = `${total}${complete ? '' : '+'}`;
    const text = [live ? `${done}/${number} calls` : `${number} ${total === 1 && complete ? 'call' : 'calls'}`,
      failed ? `${failed} failed` : '', stopped ? `${stopped} stopped` : ''].filter(Boolean).join(' · ');
    if (count.textContent !== text) count.textContent = text;
    count.classList.toggle('codemode-failures', failed > 0);
    bar.hidden = !live;
    if (bar.max !== Math.max(1, total)) bar.max = Math.max(1, total);
    if (bar.value !== done) bar.value = done;
    const status = block.isError ? 'failed' : block.uiPhase === 'stopped' ? 'stopped' : block.uiPhase === 'thinking' ? 'thinking' : live ? 'running' : 'completed';
    const summary = card.querySelector(':scope > summary')!;
    const label = `Codemode · ${text} (${status})`;
    if (summary.getAttribute('aria-label') !== label) summary.setAttribute('aria-label', label);
  } };
}
