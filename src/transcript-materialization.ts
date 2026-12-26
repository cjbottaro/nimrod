import type { RenderMessage } from './conversation-view-host';
import { TranscriptActivity, type TranscriptActivityGroup } from './transcript-activity';
import { messageKey, requiresPlacement } from './transcript-paint';
import { isPiCodemode } from './pi/codemode-groups';
export type DisclosureTarget = string | TranscriptActivityGroup;
export interface DisclosureChange {
  entering: RenderMessage[];
  leaving: string[];
  parents: Set<string>;
  retired: Set<string>;
  hiddenChildren: RenderMessage[];
}

interface Row { key: string; message: RenderMessage; nested: boolean; parent?: string; owner?: string }
interface Counts { groups: number; collapsedGroups: number; deferredRows: number; deferredTools: number }
const materializationStats = new WeakMap<HTMLElement, () => Counts>();

/** Called only after an explicit performance capture. Count elements, never
 * labels, tool names, identifiers, payloads or plugin-specific data. */
export function cardSnapshot(viewport: HTMLElement) {
  const counts = materializationStats.get(viewport)?.();
  if (!counts) return;
  const bodies = viewport.querySelectorAll('.card-plugin-body, .reasoning-body, .parallel-tool-list');
  const deferredBodies = [...bodies].filter(body => body.hasAttribute('data-deferred')).length;
  const elements = (selector: string) => viewport.querySelectorAll(selector).length;
  return {
    ...counts, mountedBodies: bodies.length - deferredBodies, deferredBodies,
    summaryElements: elements(':is(.tool-card, .custom-message-card, .transcript-activity) > summary, :is(.tool-card, .custom-message-card, .transcript-activity) > summary *'),
    bodyElements: elements(':is(.card-plugin-body, .reasoning-body, .parallel-tool-list) *:not(.tool-raw-inputs, .tool-raw-inputs *)'),
    rawElements: elements('.tool-raw-inputs, .tool-raw-inputs *'),
    rawDisclosures: elements('.tool-raw-inputs'), openRaw: elements('.tool-raw-inputs[open]'),
  };
}

/** Index the current turn window, not the full conversation. Group membership
 * and deltas belong to the logical rows even when no child DOM exists. */
export class TranscriptMaterialization {
  private readonly rows = new Map<string, Row>();
  private groups = new Map<string, TranscriptActivityGroup>();
  private readonly parents = new Map<string, Row>();
  private readonly deferred = new Set<string>();
  // The order of each branch is stable until the next structural projection.
  private readonly branches = new Map<DisclosureTarget, Row[]>();
  private busy = false;
  readonly order: (string | TranscriptActivityGroup)[] = [];
  readonly nestedTools: RenderMessage[] = [];

  constructor(private readonly viewport: HTMLElement, private readonly activity: TranscriptActivity,
    private readonly isOpen: (id: string) => boolean) {}

  structural(delta?: readonly RenderMessage[]) {
    return !delta || delta.some(message => requiresPlacement(message, this.rows.get(message.key ?? '')));
  }

  project(display: readonly RenderMessage[], busy: boolean, following: boolean) {
    this.rows.clear(); this.parents.clear(); this.busy = busy;
    display.forEach((source, index) => {
      const key = messageKey(source, index);
      const message = source.key ? source : { ...source, key };
      const block = message.role === 'assistant' && Array.isArray(message.content) && message.content.length === 1
        && message.content[0]?.type === 'toolCall' ? message.content[0] : undefined;
      const parent = message.parentToolCallId ?? block?.parentToolCallId;
      const tool = message.role === 'tool' ? { id: message.toolCallId, name: message.toolName, source: message.toolSource } : block;
      const owner = typeof tool?.id === 'string' && tool.id && (message.toolGroup || isPiCodemode(tool)) ? tool.id : undefined;
      const row = { key, message, nested: false, parent, owner };
      this.rows.set(key, row);
      if (owner) this.parents.set(owner, row);
    });
    const rows = [...this.rows.values()];
    for (const row of rows) row.nested = !!row.parent && this.parents.has(row.parent);
    this.groups = this.activity.plan(rows);
    this.activity.refresh(busy, true, following);
    this.branches.clear(); this.deferred.clear(); this.order.length = 0; this.nestedTools.length = 0;
    const placed = new Set<TranscriptActivityGroup>();
    const visible: RenderMessage[] = [];
    for (const row of rows) {
      const group = this.groups.get(row.key);
      if (group && !placed.has(group)) { this.order.push(group); placed.add(group); }
      let hidden = false;
      for (const target of this.ancestors(row)) {
        if (!this.open(target)) hidden = true;
        let branch = this.branches.get(target);
        if (!branch) this.branches.set(target, branch = []);
        branch.push(row);
      }
      if (hidden) this.deferred.add(row.key);
      else { visible.push(row.message); this.order.push(row.key); }
      if (row.nested) this.nestedTools.push(row.message);
    }
    materializationStats.set(this.viewport, () => {
      let deferredTools = 0;
      for (const key of this.deferred) {
        const { message } = this.rows.get(key)!;
        if (message.role === 'tool' || Array.isArray(message.content) && message.content.some(block => block.type === 'toolCall')) deferredTools++;
      }
      return { groups: placed.size, collapsedGroups: [...placed].filter(g => !g.details.open).length,
        deferredRows: this.deferred.size, deferredTools };
    });
    return visible;
  }

  patch(delta: readonly RenderMessage[], busy: boolean, following: boolean) {
    for (const message of delta) {
      const key = message.key!;
      this.rows.get(key)!.message = message;
      this.activity.patch(key, message);
    }
    const changed = this.activity.refresh(busy, this.busy !== busy, following);
    this.busy = busy;
    return changed;
  }

  visible(key: string) { return !this.deferred.has(key); }
  group(key: string) { return this.groups.get(key); }
  ownerMessage(id: string) { return this.parents.get(id)?.message; }
  ownsTools(id: string) { return this.parents.has(id); }

  private *ancestors(row: Row): Generator<DisclosureTarget> {
    const seen = new Set<string>();
    for (let current: Row | undefined = row; current && !seen.has(current.key);) {
      seen.add(current.key);
      const group = this.groups.get(current.key);
      if (group) yield group;
      current = current.parent ? this.parents.get(current.parent) : undefined;
      if (current?.owner) yield current.owner;
    }
  }

  private open(target: DisclosureTarget) {
    return typeof target === 'string' ? this.isOpen(target) : target.details.open;
  }

  private hidden(row: Row) {
    for (const target of this.ancestors(row)) {
      if (!this.open(target)) return true;
    }
    return false;
  }

  /** A disclosure cannot reorder the surrounding window. Only reconcile
   * descendants crossing the visibility boundary, in their original order. */
  disclose(targets: readonly DisclosureTarget[]): DisclosureChange {
    const change: DisclosureChange = { entering: [], leaving: [], parents: new Set(), retired: new Set(), hiddenChildren: [] };
    const affected = new Set<Row>();
    for (const target of targets) {
      if (typeof target === 'string') change.parents.add(target);
      for (const row of this.branches.get(target) ?? []) affected.add(row);
    }
    for (const row of affected) {
      const hidden = this.hidden(row);
      if (row.owner) (hidden ? change.retired : change.parents).add(row.owner);
      if (hidden === this.deferred.has(row.key)) continue;
      if (hidden) { this.deferred.add(row.key); change.leaving.push(row.key); }
      else { this.deferred.delete(row.key); change.entering.push(row.message); }
    }
    for (const row of affected) {
      if (row.parent && change.parents.has(row.parent) && this.deferred.has(row.key)) change.hiddenChildren.push(row.message);
    }
    return change;
  }

  clear() {
    this.activity.clear(); this.branches.clear(); this.rows.clear(); this.groups.clear(); this.parents.clear(); this.deferred.clear();
    this.order.length = 0; this.nestedTools.length = 0; this.busy = false;
    materializationStats.delete(this.viewport);
  }
}
