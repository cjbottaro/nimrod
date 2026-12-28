import { createMemo, createRenderEffect, For, Show, type Accessor } from 'solid-js';
import { insert } from 'solid-js/web';
import type { PaletteItem } from './command-palette';
import { createPaletteItemMarker } from './palette-item-marker';
import { createPickerEnterHint } from './picker-hints';
import { mountSessionRow } from './session-sidebar';

export type PaletteMode = 'commands' | 'sessions' | 'projects' | 'selection' | 'inspection' | 'browse' | 'name';

interface RowState { item: PaletteItem; index: number; startsGroup: boolean; }

/** One For owner per page. Fresh history snapshots update the existing option
 * and session content; only removal or a change of row kind retires them. */
export function mountPaletteRows(list: HTMLElement, mode: PaletteMode, matches: Accessor<PaletteItem[]>,
  tracksSelection: Accessor<boolean>, preview: Accessor<boolean>, isSelected: (index: number) => boolean, nextSessionId: () => string) {
  const doc = list.ownerDocument;
  const rows = createMemo(() => {
    const occurrences = new Map<string, number>();
    const result = new Map<string, RowState>();
    matches().forEach((item, index, all) => {
      const occurrence = occurrences.get(item.id) ?? 0;
      occurrences.set(item.id, occurrence + 1);
      const key = JSON.stringify([item.id, occurrence, !!item.sessionRow]);
      result.set(key, { item, index, startsGroup: index > 0 && item.group !== undefined && item.group !== all[index - 1].group });
    });
    return result;
  });
  insert(list, <For each={[...rows().keys()]}>{key => {
    const state = createMemo<RowState>(previous => rows().get(key) ?? previous, rows().get(key)!);
    const item = createMemo(() => state().item);
    const index = createMemo(() => state().index);
    const selected = () => isSelected(index());
    const sessionId = mode === 'sessions' ? nextSessionId() : undefined;
    const id = () => sessionId ?? `palette-option-${index()}`;
    const session = !!item().sessionRow;
    const project = mode === 'projects';
    const title = () => project ? item().detail || item().id : item().keywords || item().detail || item().label;
    const row = <div role="option" id={id()} data-key={item().id} data-index={index()}
      classList={{ 'palette-project-row': project, 'palette-group-start': state().startsGroup }}
      aria-selected={selected()} aria-current={!session && mode === 'selection' && item().current ? 'true' : undefined}
      title={session ? undefined : title()}
      aria-label={project ? `${item().label} — ${title()}${item().projectOpen ? ' — Open project window' : ''} — Enter to open` : undefined}>
      {!session && <OptionContent doc={doc} item={item} mode={mode} preview={preview()} tracksSelection={tracksSelection()} selected={selected()} />}
    </div> as HTMLDivElement;
    if (session) {
      const entry = () => item().sessionRow!;
      const content = mountSessionRow(row, `${id()}-time`, entry, { membership: () => entry().open });
      content.rowLabel.classList.add('palette-item-label');
      content.rowLabel.parentElement!.append(createPickerEnterHint(doc));
      if (!sessionId) createRenderEffect(() => {
        content.rowTime.id = `${id()}-time`;
        content.rowHarness.id = `${id()}-time-harness`;
        content.rowModel.id = `${id()}-time-model`;
        row.setAttribute('aria-describedby', `${content.rowTime.id} ${content.rowHarness.id}${entry().model ? ` ${content.rowModel.id}` : ''}`);
      });
    }
    return row;
  }}</For>);
}

function OptionContent(props: { doc: Document; item: Accessor<PaletteItem>; mode: PaletteMode; preview: boolean; tracksSelection: boolean; selected: boolean }) {
  const { doc, item, mode } = props;
  const project = mode === 'projects';
  const choice = mode === 'selection' || mode === 'name';
  const marked = () => props.tracksSelection ? props.selected : project ? item().projectOpen : item().current;
  const marker = <Show when={item().marker} keyed fallback={(choice || project) &&
    <span class="palette-selection-marker" aria-hidden="true">{marked() ? '•' : ''}</span>}>
    {kind => createPaletteItemMarker(doc, kind)}
  </Show>;
  return <>
    <div class="palette-item-heading">
      {!props.preview && marker}
      <span class="palette-item-label">{item().label}</span>
      {props.preview && marker}
      {project && <small class="palette-project-parent">{item().projectParent}</small>}
      {(project || props.preview) && createPickerEnterHint(doc)}
      <Show when={!project && item().shortcut}><kbd class="palette-item-shortcut">{item().shortcut}</kbd></Show>
      <Show when={item().projectActivity}>{activity => <span class="project-badges">
        <span class="session-indicator" role="img" data-state="working" aria-label="Working" hidden={!activity().working} />
        <span class="session-indicator" role="img" data-state="unread" aria-label="Needs attention" hidden={!activity().unread} />
      </span>}</Show>
      <Show when={!project && item().badge}><span class="palette-item-badge">{item().badge}</span></Show>
    </div>
    <Show when={!project && (!choice || item().detail)}><small class="palette-item-description">{item().detail}</small></Show>
  </>;
}
