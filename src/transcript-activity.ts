import { batch, createMemo, createRenderEffect, createRoot, createSignal, onCleanup } from 'solid-js';
import type { RenderMessage } from './conversation-view-host';
import { createCardSummary } from './pi/card-shell';
import { isEmptyAssistantMessage } from './pi/transcript-presentation';
import { activity } from './transcript-activity-model';

interface Row {
  key: string;
  message: RenderMessage;
  nested: boolean;
}
interface Member {
  activity: NonNullable<ReturnType<typeof activity>>;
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
  requestedOpen: boolean;
  present(label: string, status: string, indicatorClass: string): void;
  dispose(): void;
}

/** Session-local mounted presentation. The dirty path never reads transcript history. */
export class TranscriptActivity {
  private groups = new Map<string, MountedGroup>();
  private readonly manual = new Map<string, boolean>();
  private owners = new Map<string, MountedGroup>();
  private knownMembers = new Set<string>();
  private tail?: MountedGroup;
  private freshTail = false;
  private changed = new Set<MountedGroup>();

  constructor(private readonly viewport: HTMLElement, private readonly expanded: ReadonlyMap<string, boolean>,
    private readonly onToggle: (group: TranscriptActivityGroup) => void, private readonly mounted: (key: string) => HTMLElement | undefined) {}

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
        const group = previous.get(key) ?? this.createGroup(key);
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
        members.set(row.key, { activity: value });
        run.push(row);
      } else if (isEmptyAssistantMessage(row.message) || row.message.role === 'parallel') {
        if (members.size) run.push(row);
      } else flush(false);
    }
    flush(true);
    for (const [key, group] of previous) if (!this.groups.has(key)) group.dispose();
    return placements;
  }

  patch(key: string, row: RenderMessage): void {
    const group = this.owners.get(key), value = activity(row);
    if (!group || !value) return;
    const previous = group.members.get(key)!;
    if (previous.activity.name === value.name && previous.activity.status === value.status) return;
    group.members.set(key, { activity: value });
    this.changed.add(group);
  }

  refresh(busy: boolean, busyChanged: boolean, following: boolean): TranscriptActivityGroup[] {
    const disclosureChanged: TranscriptActivityGroup[] = [];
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
        calls ? `${calls} tool ${calls === 1 ? 'call' : 'calls'}` : '',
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
        group.requestedOpen = open;
        if (group.details.open !== open) { group.details.open = open; disclosureChanged.push(group); }
      }
      group.live = live;
    }
    this.changed.clear(); this.freshTail = false;
    return disclosureChanged;
  }

  private inspecting(group: TranscriptActivityGroup, following: boolean): boolean {
    const document = this.viewport.ownerDocument;
    if (group.summary.contains(document.activeElement)) return true;
    const selection = document.getSelection();
    for (const member of group.members.keys()) {
      const node = this.mounted(member);
      if (!node) continue;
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

  private createGroup(key: string): MountedGroup {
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
        details, summary, indicator, body, members: new Map(), live: false, requestedOpen: false, dispose,
        present(nextLabel, nextStatus, nextClass) {
          batch(() => { setLabel(nextLabel); setStatus(nextStatus); setIndicatorClass(nextClass); });
        },
      };
      if (this.manual.has(key)) group.requestedOpen = group.manual = details.open = this.manual.get(key)!;
      const applyDisclosure = () => {
        if (group.requestedOpen === details.open) return;
        group.requestedOpen = group.manual = details.open;
        this.manual.set(key, group.manual);
        this.onToggle(group);
      };
      const toggle = (event: Event) => {
        event.preventDefault(); details.open = !details.open; applyDisclosure();
      };
      summary.addEventListener('click', toggle);
      details.addEventListener('toggle', applyDisclosure);
      onCleanup(() => {
        summary.removeEventListener('click', toggle);
        details.removeEventListener('toggle', applyDisclosure);
        group.members.clear();
      });
      return group;
    }, null);
  }

  clear(): void {
    this.manual.clear();
    for (const group of this.groups.values()) group.dispose();
    this.groups.clear(); this.owners.clear(); this.knownMembers.clear(); this.changed.clear(); this.tail = undefined; this.freshTail = false;
  }
}
