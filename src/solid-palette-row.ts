import { createMemo, createRenderEffect, createRoot, createSignal, type Accessor } from 'solid-js';
import type { PaletteItem } from './command-palette';
import { createPaletteItemMarker } from './palette-item-marker';
import { createPickerEnterHint } from './picker-hints';
import { createSessionRowContent, updateSessionRowContent } from './session-sidebar';

export type PaletteMode = 'commands' | 'sessions' | 'projects' | 'selection' | 'inspection' | 'browse' | 'name';
export interface RowState { item: PaletteItem; index: number; startsGroup: boolean; tracksSelection: boolean; }

export function mountPaletteRow(doc: Document, initial: RowState, mode: PaletteMode, preview: boolean, sessionId: string | undefined, isSelected: (index: number) => boolean) {
  return createRoot(dispose => {
    const [state, update] = createSignal(initial);
    const index = createMemo(() => state().index);
    const startsGroup = createMemo(() => state().startsGroup);
    const item = createMemo(() => state().item);
    const tracksSelection = createMemo(() => state().tracksSelection);
    const selected = () => isSelected(index());
    const row = doc.createElement('div');
    row.dataset.key = initial.item.id;
    row.setAttribute('role', 'option');
    if (sessionId) row.id = sessionId;
    row.classList.toggle('palette-project-row', mode === 'projects');
    createRenderEffect(() => {
      row.dataset.index = String(index());
      if (!sessionId) row.id = `palette-option-${index()}`;
    });
    createRenderEffect(() => row.classList.toggle('palette-group-start', startsGroup()));
    createRenderEffect(() => row.setAttribute('aria-selected', String(selected())));
    if (initial.item.sessionRow) {
      const content = createSessionRowContent(row, `${row.id}-time`);
      content.rowLabel.classList.add('palette-item-label');
      content.rowLabel.parentElement!.append(createPickerEnterHint(doc));
      createRenderEffect(() => {
        if (!sessionId) {
          const timeId = `palette-option-${index()}-time`;
          content.rowTime.id = timeId;
          content.rowHarness.id = `${timeId}-harness`;
          row.setAttribute('aria-describedby', `${timeId} ${content.rowHarness.id}`);
        }
        updateSessionRowContent(content, item().sessionRow!);
      });
    } else {
      mountTextRow(doc, row, mode, preview, item, tracksSelection, selected);
    }
    return { row, update, dispose };
  });
}

function mountTextRow(doc: Document, row: HTMLElement, mode: PaletteMode, preview: boolean, item: Accessor<PaletteItem>, tracksSelection: Accessor<boolean>, selected: Accessor<boolean>) {
  const heading = doc.createElement('div'); heading.className = 'palette-item-heading';
  const label = doc.createElement('span'); label.className = 'palette-item-label';
  const valueMarker = doc.createElement('span'); valueMarker.className = 'palette-selection-marker';
  valueMarker.setAttribute('aria-hidden', 'true');
  createRenderEffect(() => { const text = item().label; if (label.textContent !== text) label.textContent = text; });
  createRenderEffect(() => {
    const { current, projectOpen, marker } = item();
    if (mode === 'selection' && current) row.setAttribute('aria-current', 'true');
    else row.removeAttribute('aria-current');
    if (!marker) {
      const dot = (tracksSelection() ? selected() : mode === 'projects' ? projectOpen : current) ? '•' : '';
      if (valueMarker.textContent !== dot) valueMarker.textContent = dot;
    }
  });
  heading.append(label);
  let mountedMarker: HTMLElement | undefined;
  let previousKind: PaletteItem['marker'];
  const valueMode = mode === 'selection' || mode === 'projects' || mode === 'name';
  createRenderEffect(() => {
    const kind = item().marker;
    const marker = kind ? kind === previousKind ? mountedMarker! : createPaletteItemMarker(doc, kind) : valueMode ? valueMarker : undefined;
    if (marker !== mountedMarker) {
      mountedMarker?.remove();
      if (marker) preview ? label.after(marker) : label.before(marker);
      mountedMarker = marker;
    }
    previousKind = kind;
  });
  row.append(heading);
  if (mode === 'projects') {
    const parent = doc.createElement('small'); parent.className = 'palette-project-parent';
    heading.append(parent, createPickerEnterHint(doc));
    createRenderEffect(() => {
      const { id, label, detail, projectParent, projectOpen } = item();
      if (parent.textContent !== (projectParent || '')) parent.textContent = projectParent || '';
      row.title = detail || id;
      row.setAttribute('aria-label', `${label} — ${detail || id}${projectOpen ? ' — Open project window' : ''} — Enter to open`);
    });
    return;
  }
  if (preview) heading.append(createPickerEnterHint(doc));
  const shortcutNode = doc.createElement('kbd'); shortcutNode.className = 'palette-item-shortcut';
  const badgeNode = doc.createElement('span'); badgeNode.className = 'palette-item-badge';
  const detailNode = doc.createElement('small'); detailNode.className = 'palette-item-description';
  createRenderEffect(() => {
    const { label, shortcut, badge, detail, keywords } = item();
    if (shortcut) {
      if (shortcutNode.textContent !== shortcut) shortcutNode.textContent = shortcut;
      if (!shortcutNode.parentNode) heading.insertBefore(shortcutNode, badgeNode.parentNode ? badgeNode : null);
    } else shortcutNode.remove();
    if (badge) {
      if (badgeNode.textContent !== badge) badgeNode.textContent = badge;
      if (!badgeNode.parentNode) heading.append(badgeNode);
    } else badgeNode.remove();
    if ((mode !== 'selection' && mode !== 'name') || detail) {
      if (detailNode.textContent !== (detail || '')) detailNode.textContent = detail || '';
      if (!detailNode.parentNode) row.append(detailNode);
    } else detailNode.remove();
    row.title = keywords || detail || label;
  });
}
