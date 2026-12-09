import type { RenderBlock, RenderMessage } from './conversation-view-host';
import { createCardSummary, setCardSummaryLabel } from './pi/card-shell';
import { isEmptyAssistantMessage } from './pi/transcript-presentation';

function embeddedTool(row: RenderMessage): RenderBlock | undefined {
  if (row.role !== 'assistant' || !Array.isArray(row.content) || row.content.length !== 1) return;
  const block = row.content[0] as RenderBlock | undefined;
  return block?.type === 'toolCall' ? block : undefined;
}

function call(row: RenderMessage) {
  const block = embeddedTool(row);
  if (!block && row.role !== 'tool') return;
  const name = block ? block.name : row.toolName;
  if (row.parentToolCallId || block?.parentToolCallId || row.toolGroup || row.operation || row.sticky
    || name === 'ask_user' || name === 'exit_plan_mode') return;
  const phase = block ? block.uiPhase : row.uiPhase;
  return {
    name: typeof name === 'string' && name.trim() ? name.trim() : row.toolKind || 'Tool',
    status: (block ? block.isError : row.isError) ? 'failed' : phase === 'stopped' ? 'stopped'
      : (block ? block.toolStatus : row.toolStatus) === 'running' ? 'running' : 'settled',
  } as const;
}

/** Changes to this shape need structural placement, not just a card patch. */
export function toolActivityRowKind(row: RenderMessage): string {
  if (call(row)) return `tool:${row.originLabel ?? ''}`;
  if (isEmptyAssistantMessage(row)) return 'empty';
  if (row.role === 'parallel') return 'parallel';
  return 'boundary';
}

interface Row {
  key: string;
  message: RenderMessage;
  node: HTMLElement;
  nested: boolean;
}
interface Member {
  call: NonNullable<ReturnType<typeof call>>;
  node: HTMLElement;
}
export interface ToolActivityGroup {
  details: HTMLDetailsElement;
  body: HTMLElement;
  summary: HTMLElement;
  indicator: HTMLElement;
  members: Map<string, Member>;
  live: boolean;
  manual?: boolean;
  keepOpen?: boolean;
}

/** Session-local mounted presentation. The dirty path never reads transcript history. */
export class ToolActivity {
  private groups = new Map<string, ToolActivityGroup>();
  private owners = new Map<string, ToolActivityGroup>();
  private knownCalls = new Set<string>();
  private tail?: ToolActivityGroup;
  private freshTail = false;
  private changed = new Set<ToolActivityGroup>();

  constructor(private readonly viewport: HTMLElement, private readonly expanded: ReadonlyMap<string, boolean>,
    private readonly onToggle: () => void) {}

  plan(rows: readonly Row[]): Map<string, ToolActivityGroup> {
    const placements = new Map<string, ToolActivityGroup>();
    const previous = this.groups;
    const previousCalls = this.knownCalls;
    this.knownCalls = new Set();
    this.groups = new Map(); this.owners.clear(); this.changed.clear(); this.tail = undefined; this.freshTail = false;
    let run: Row[] = [], members = new Map<string, Member>();
    let hasNewCalls = false;
    let origin: string | undefined;
    const flush = (atTail: boolean) => {
      if (members.size > 1) {
        const key = members.keys().next().value!;
        const group = previous.get(key) ?? this.createGroup();
        group.members = members;
        this.groups.set(key, group);
        for (const key of members.keys()) this.owners.set(key, group);
        for (const row of run) placements.set(row.key, group);
        this.changed.add(group);
        if (atTail) { this.tail = group; this.freshTail = hasNewCalls; }
      }
      run = []; members = new Map(); origin = undefined; hasNewCalls = false;
    };
    for (const row of rows) {
      if (row.nested || row.message.sticky) continue;
      const value = call(row.message);
      if (value) {
        if (members.size && origin !== row.message.originLabel) flush(false);
        origin = row.message.originLabel;
        if (!previousCalls.has(row.key)) hasNewCalls = true;
        this.knownCalls.add(row.key);
        members.set(row.key, { call: value, node: row.node });
        run.push(row);
      } else if (isEmptyAssistantMessage(row.message) || row.message.role === 'parallel') {
        if (members.size) run.push(row);
      } else flush(false);
    }
    flush(true);
    return placements;
  }

  patch(key: string, row: RenderMessage, node: HTMLElement): void {
    const group = this.owners.get(key), value = call(row);
    if (!group || !value) return;
    const previous = group.members.get(key)!;
    if (previous.call.name === value.name && previous.call.status === value.status && previous.node === node) return;
    group.members.set(key, { call: value, node });
    this.changed.add(group);
  }

  refresh(busy: boolean, busyChanged: boolean, following: boolean): void {
    if (busyChanged && this.tail) this.changed.add(this.tail);
    for (const group of this.changed) {
      const names = new Set<string>();
      let running = 0, failed = 0, stopped = 0;
      for (const { call } of group.members.values()) {
        names.add(call.name);
        if (call.status === 'running') running++;
        else if (call.status === 'failed') failed++;
        else if (call.status === 'stopped') stopped++;
      }
      // Starts and results can coalesce into one paint. New tail calls during an
      // active turn start the live run even if none are still executing. A busy
      // change alone must not reopen an already-rendered historical run.
      const live = running > 0 || (busy && group === this.tail && (group.live || this.freshTail));
      const labels = [...names];
      const label = [
        `${group.members.size} tool calls`, `${labels.slice(0, 3).join(', ')}${labels.length > 3 ? ', …' : ''}`,
        failed ? `${failed} failed` : '', stopped ? `${stopped} stopped` : '',
      ].filter(Boolean).join(' · ');
      setCardSummaryLabel(group.summary, label);
      const status = running ? `${running} running` : live ? 'Working' : failed || stopped ? '' : 'Completed';
      const accessibleLabel = status ? `${label} · ${status}` : label;
      if (group.summary.getAttribute('aria-label') !== accessibleLabel) group.summary.setAttribute('aria-label', accessibleLabel);
      const indicatorClass = live ? 'tool-card-spinner' : `tool-card-dot tool-card-${failed ? 'failed' : stopped ? 'stopped' : 'succeeded'}`;
      if (group.indicator.className !== indicatorClass) group.indicator.className = indicatorClass;
      if (group.manual === undefined) {
        if (!live && !group.keepOpen && (group.details.open || !group.details.isConnected)
          && this.inspecting(group, following)) group.keepOpen = true;
        const open = live || group.keepOpen === true;
        if (group.details.open !== open) group.details.open = open;
      }
      group.live = live;
    }
    this.changed.clear(); this.freshTail = false;
  }

  private inspecting(group: ToolActivityGroup, following: boolean): boolean {
    const document = this.viewport.ownerDocument;
    const selection = document.getSelection();
    for (const { node } of group.members.values()) {
      if (node.contains(document.activeElement) || (selection && !selection.isCollapsed
        && (node.contains(selection.anchorNode) || node.contains(selection.focusNode)))) return true;
      const key = node.querySelector<HTMLDetailsElement>(':scope > .tool-card')?.dataset.detailKey;
      if (key && this.expanded.get(key) === true) return true;
    }
    // No auto-collapse above or inside a reader's viewport: even without focus,
    // this can interrupt inspection or shift the content they're reading.
    if (group.details.open && !following && group.details.isConnected) {
      const bounds = group.details.getBoundingClientRect();
      return bounds.height > 0 && bounds.top < this.viewport.getBoundingClientRect().bottom;
    }
    return false;
  }

  private createGroup(): ToolActivityGroup {
    const document = this.viewport.ownerDocument;
    const details = document.createElement('details'); details.className = 'message tool-activity';
    const body = document.createElement('div'); body.className = 'tool-activity-body';
    const summary = createCardSummary(document);
    const indicator = document.createElement('span');
    indicator.setAttribute('aria-hidden', 'true');
    summary.append(indicator);
    details.append(summary, body);
    const group: ToolActivityGroup = { details, summary, indicator, body, members: new Map(), live: false };
    summary.addEventListener('click', event => {
      event.preventDefault();
      group.manual = details.open = !details.open;
      this.onToggle();
    });
    return group;
  }

  clear(): void {
    this.groups.clear(); this.owners.clear(); this.knownCalls.clear(); this.changed.clear(); this.tail = undefined; this.freshTail = false;
  }
}
