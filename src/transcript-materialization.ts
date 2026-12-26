import type { RenderMessage } from './conversation-view-host';
import { TranscriptActivity, type TranscriptActivityGroup } from './transcript-activity';
import { messageKey, requiresPlacement } from './transcript-paint';
import { isPiCodemode } from './pi/codemode-groups';
import { activity } from './transcript-activity-model';

interface Row { key: string; message: RenderMessage; nested: boolean; parent?: string; owner?: string }
interface Counts { groups: number; collapsedGroups: number; deferredRows: number; deferredTools: number }
const materializationStats = new WeakMap<HTMLElement, Counts>();

/** Called only after an explicit performance capture. Count elements, never
 * labels, tool names, identifiers, payloads or plugin-specific data. */
export function cardSnapshot(viewport: HTMLElement) {
  const counts = materializationStats.get(viewport);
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
    return this.materialize();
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

  materialize() {
    this.deferred.clear(); this.order.length = 0; this.nestedTools.length = 0;
    const display: RenderMessage[] = [];
    const placed = new Set<TranscriptActivityGroup>();
    let collapsedGroups = 0, deferredTools = 0;
    for (const { key, message, parent } of this.rows.values()) {
      const group = this.groups.get(key);
      if (group && !placed.has(group)) {
        placed.add(group); this.order.push(group);
        if (!group.details.open) collapsedGroups++;
      }
      const owner = parent && this.parents.get(parent);
      let hiddenParent = false;
      if (owner) {
        const seen = new Set<Row>();
        let ancestor: Row | undefined = owner;
        while (ancestor && !seen.has(ancestor)) {
          seen.add(ancestor);
          if (this.groups.get(ancestor.key)?.details.open === false ||
              (ancestor !== owner && !this.isOpen(ancestor.owner!))) { hiddenParent = true; break; }
          ancestor = ancestor.parent ? this.parents.get(ancestor.parent) : undefined;
        }
      }
      if (owner && !hiddenParent) this.nestedTools.push(message);
      if (group && !group.details.open || owner && (hiddenParent || !this.isOpen(parent!))) {
        this.deferred.add(key);
        if (activity(message)?.kind === 'tool' || message.role === 'tool' || (Array.isArray(message.content) && message.content.some(block => block.type === 'toolCall'))) deferredTools++;
        continue;
      }
      this.order.push(key); display.push(message);
    }
    materializationStats.set(this.viewport, { groups: placed.size, collapsedGroups, deferredRows: this.deferred.size, deferredTools });
    return display;
  }

  clear() {
    this.activity.clear(); this.rows.clear(); this.groups.clear(); this.parents.clear(); this.deferred.clear();
    this.order.length = 0; this.nestedTools.length = 0; this.busy = false;
    materializationStats.delete(this.viewport);
  }
}
