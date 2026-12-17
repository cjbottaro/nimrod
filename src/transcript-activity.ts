import { batch, createMemo, createRenderEffect, createRoot, createSignal, onCleanup } from 'solid-js';
import type { RenderBlock, RenderMessage } from './conversation-view-host';
import { createCardSummary } from './pi/card-shell';
import { isEmptyAssistantMessage } from './pi/transcript-presentation';

function singleAssistantBlock(row: RenderMessage): RenderBlock | undefined {
  if (row.role === 'assistant' && Array.isArray(row.content) && row.content.length === 1) return row.content[0];
}

function activity(row: RenderMessage) {
  const block = singleAssistantBlock(row);
  if (row.parentToolCallId || block?.parentToolCallId || row.operation || row.configurationOperation || row.sticky) return;
  if (block?.type === 'thinking' && !row.isError && typeof block.thinking === 'string' && block.thinking.trim()) {
    return { kind: 'reasoning', name: undefined, status: undefined } as const;
  }
  if (block?.type !== 'toolCall' && row.role !== 'tool') return;
  const name = block ? block.name : row.toolName;
  if (row.toolGroup || name === 'ask_user' || name === 'exit_plan_mode') return;
  const phase = block ? block.uiPhase : row.uiPhase;
  return {
    kind: 'tool',
    name: typeof name === 'string' && name.trim() ? name.trim() : row.toolKind || 'Tool',
    status: (block ? block.isError : row.isError) ? 'failed' : phase === 'stopped' ? 'stopped'
      : (block ? block.toolStatus : row.toolStatus) === 'running' ? 'running' : 'settled',
  } as const;
}

/** Changes to this shape need structural placement, not just a card patch. */
export function transcriptActivityRowKind(row: RenderMessage): string {
  const value = activity(row);
  if (value) return `${value.kind}:${row.originLabel ?? ''}`;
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
  activity: NonNullable<ReturnType<typeof activity>>;
  node: HTMLElement;
}
export interface TranscriptActivityGroup {
  details: HTMLDetailsElement;
  body: HTMLElement;
  summary: HTMLElement;
  indicator: HTMLElement;
  members: Map<string, Member>;
  live: boolean;
  manual?: boolean;
  keepOpen?: boolean;
}

interface MountedGroup extends TranscriptActivityGroup {
  present(label: string, status: string, indicatorClass: string): void;
  dispose(): void;
}

/** Session-local mounted presentation. The dirty path never reads transcript history. */
export class TranscriptActivity {
  private groups = new Map<string, MountedGroup>();
  private owners = new Map<string, MountedGroup>();
  private knownMembers = new Set<string>();
  private tail?: MountedGroup;
  private freshTail = false;
  private changed = new Set<MountedGroup>();

  constructor(private readonly viewport: HTMLElement, private readonly expanded: ReadonlyMap<string, boolean>,
    private readonly onToggle: () => void) {}

  plan(rows: readonly Row[]): Map<string, TranscriptActivityGroup> {
    const placements = new Map<string, TranscriptActivityGroup>();
    const previous = this.groups;
    const previousMembers = this.knownMembers;
    this.knownMembers = new Set();
    this.groups = new Map(); this.owners.clear(); this.changed.clear(); this.tail = undefined; this.freshTail = false;
    let run: Row[] = [], members = new Map<string, Member>();
    let hasNewMembers = false;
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
        if (atTail) { this.tail = group; this.freshTail = hasNewMembers; }
      }
      run = []; members = new Map(); origin = undefined; hasNewMembers = false;
    };
    for (const row of rows) {
      if (row.nested || row.message.sticky) continue;
      const value = activity(row.message);
      if (value) {
        const rowOrigin = row.message.originLabel ?? '';
        if (members.size && origin !== rowOrigin) flush(false);
        origin = rowOrigin;
        if (!previousMembers.has(row.key)) hasNewMembers = true;
        this.knownMembers.add(row.key);
        members.set(row.key, { activity: value, node: row.node });
        run.push(row);
      } else if (isEmptyAssistantMessage(row.message) || row.message.role === 'parallel') {
        if (members.size) run.push(row);
      } else flush(false);
    }
    flush(true);
    for (const [key, group] of previous) if (!this.groups.has(key)) group.dispose();
    return placements;
  }

  patch(key: string, row: RenderMessage, node: HTMLElement): void {
    const group = this.owners.get(key), value = activity(row);
    if (!group || !value) return;
    const previous = group.members.get(key)!;
    if (previous.activity.name === value.name && previous.activity.status === value.status && previous.node === node) return;
    group.members.set(key, { activity: value, node });
    this.changed.add(group);
  }

  refresh(busy: boolean, busyChanged: boolean, following: boolean): void {
    if (busyChanged && this.tail) this.changed.add(this.tail);
    for (const group of this.changed) {
      const names = new Set<string>();
      let reasoning = 0, running = 0, failed = 0, stopped = 0;
      for (const { activity } of group.members.values()) {
        if (activity.kind === 'reasoning') { reasoning++; continue; }
        names.add(activity.name);
        if (activity.status === 'running') running++;
        else if (activity.status === 'failed') failed++;
        else if (activity.status === 'stopped') stopped++;
      }
      // Starts and results can coalesce into one paint. New tail activity during
      // an active turn starts the live run even if no tools are still executing.
      // A busy change alone must not reopen an already-rendered historical run.
      const live = running > 0 || (busy && group === this.tail && (group.live || this.freshTail));
      const calls = group.members.size - reasoning;
      const label = [
        reasoning ? 'Activity' : '', calls ? `${calls} tool ${calls === 1 ? 'call' : 'calls'}` : '',
        reasoning ? `${reasoning} reasoning ${reasoning === 1 ? 'step' : 'steps'}` : [...names].join(', '),
        failed ? `${failed} failed` : '', stopped ? `${stopped} stopped` : '',
      ].filter(Boolean).join(' · ');
      const status = running ? `${running} running` : live ? 'Working' : failed || stopped ? '' : 'Completed';
      const indicatorClass = live ? 'tool-card-spinner' : `tool-card-dot tool-card-${failed ? 'failed' : stopped ? 'stopped' : 'succeeded'}`;
      group.present(label, status, indicatorClass);
      // Native disclosure and reader/viewport inspection remain in this exact
      // refresh path, after the summary is updated and before scroll recovery.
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

  private inspecting(group: TranscriptActivityGroup, following: boolean): boolean {
    const document = this.viewport.ownerDocument;
    if (group.summary.contains(document.activeElement)) return true;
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

  private createGroup(): MountedGroup {
    const document = this.viewport.ownerDocument;
    const details = document.createElement('details'); details.className = 'message transcript-activity';
    const body = document.createElement('div'); body.className = 'transcript-activity-body';
    const summary = createCardSummary(document);
    const indicator = document.createElement('span');
    indicator.setAttribute('aria-hidden', 'true');
    const labelNode = document.createElement('span'); labelNode.className = 'card-disclosure-label';
    summary.append(indicator, labelNode);
    details.append(summary, body);
    return createRoot(dispose => {
      const [label, setLabel] = createSignal('');
      const [status, setStatus] = createSignal('');
      const [indicatorClass, setIndicatorClass] = createSignal('');
      const accessibleLabel = createMemo(() => status() ? `${label()} · ${status()}` : label());
      createRenderEffect(() => { labelNode.textContent = label(); });
      createRenderEffect(() => { summary.setAttribute('aria-label', accessibleLabel()); });
      createRenderEffect(() => { indicator.className = indicatorClass(); });
      const group: MountedGroup = {
        details, summary, indicator, body, members: new Map(), live: false, dispose,
        present(nextLabel, nextStatus, nextClass) {
          batch(() => { setLabel(nextLabel); setStatus(nextStatus); setIndicatorClass(nextClass); });
        },
      };
      const toggle = (event: Event) => {
        event.preventDefault();
        group.manual = details.open = !details.open;
        this.onToggle();
      };
      summary.addEventListener('click', toggle);
      onCleanup(() => { summary.removeEventListener('click', toggle); group.members.clear(); });
      return group;
    }, null);
  }

  clear(): void {
    for (const group of this.groups.values()) group.dispose();
    this.groups.clear(); this.owners.clear(); this.knownMembers.clear(); this.changed.clear(); this.tail = undefined; this.freshTail = false;
  }
}
