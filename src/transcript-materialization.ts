import type { Activity, Changes, Root, Row, TranscriptIndex, Turn } from './transcript-index';

export interface RenderPlan {
  /** Structural order or just the children crossing a disclosure boundary. */
  place: Root[];
  enter: Row[];
  update: Set<Row>;
  summaries: Set<Activity>;
  progress: Set<Row>;
  retire: Root[];
  layout: boolean;
}
export interface Intent {
  activity(group: Activity): boolean;
  tool(id: string): boolean;
}

function empty(layout: boolean): RenderPlan {
  return { place: [], enter: [], update: new Set(), summaries: new Set(), progress: new Set(), retire: [], layout };
}

export function identity(item: Root) { return item.kind + ':' + item.key; }

/** DOM-free visibility diff. Structural changes provide explicit destinations
 * and order. Local transitions never reorder siblings outside their owner. */
export class TranscriptMaterialization {
  private visible = new Map<string, Root>();
  private selected = new Set<Turn>();
  private index?: TranscriptIndex;

  constructor(private readonly intent: Intent) {}

  has(item: Root) { return this.visible.get(identity(item)) === item; }

  private open(item: Root) {
    return item.kind === 'activity' ? this.intent.activity(item) : !!item.shape.id && this.intent.tool(item.shape.id);
  }

  private include(roots: readonly Root[], plan: RenderPlan, previous: ReadonlyMap<string, Root>) {
    const stack = [...roots].reverse();
    while (stack.length) {
      const item = stack.pop()!, id = identity(item);
      this.visible.set(id, item);
      plan.place.push(item);
      if (item.kind === 'activity') plan.summaries.add(item);
      else {
        if (!previous.has(id)) plan.enter.push(item);
        else if (previous.get(id) !== item) plan.update.add(item);
        if (item.progress) plan.progress.add(item);
      }
      if (item.children.length && this.open(item)) {
        for (let i = item.children.length - 1; i >= 0; i--) stack.push(item.children[i]);
      }
    }
  }

  project(index: TranscriptIndex, turns: readonly Turn[]) {
    const plan = empty(true), previous = this.visible;
    this.visible = new Map(); this.index = index; this.selected = new Set(turns);
    this.include(index.unturned, plan, previous);
    for (const turn of turns) this.include(turn.roots, plan, previous);
    this.include(index.queue, plan, previous);
    for (const [id, node] of previous) if (!this.visible.has(id)) plan.retire.push(node);
    plan.retire.reverse();
    return plan;
  }

  private branch(target: Root, plan: RenderPlan) {
    if (!this.has(target)) return;
    if (target.kind === 'activity') plan.summaries.add(target);
    if (!target.children.length) return;
    const mounted = this.has(target.children[0]);
    if (this.open(target)) {
      if (!mounted) this.include(target.children, plan, new Map());
    } else if (mounted) {
      const leaving: Root[] = [], stack: Root[] = [...target.children];
      while (stack.length) {
        const child = stack.pop()!;
        if (!this.visible.delete(identity(child))) continue;
        leaving.push(child);
        for (const nested of child.children) stack.push(nested);
      }
      for (const child of leaving.reverse()) plan.retire.push(child);
    }
  }

  disclose(target: Root) {
    const plan = empty(false);
    this.branch(target, plan);
    return plan;
  }

  patch(changes: Changes, plan = empty(false)) {
    for (const group of changes.summaries) this.branch(group, plan);
    for (const row of changes.dirty) if (this.has(row)) plan.update.add(row);
    for (const row of changes.progress) if (this.has(row)) plan.progress.add(row);
    return plan;
  }

  /** Diagnostics only. Never walk deferred descendants on the paint path. */
  counts() {
    let deferredRows = 0, deferredTools = 0, groups = 0, collapsedGroups = 0;
    if (this.index) {
      for (const group of this.index.groups.values()) if (this.has(group)) {
        groups++; if (!this.open(group)) collapsedGroups++;
      }
      for (const row of this.index.rows.values()) {
        if (this.has(row) || row.turn && !this.selected.has(row.turn)) continue;
        deferredRows++;
        if (row.shape.id || row.message.role === 'tool') deferredTools++;
      }
    }
    return { groups, collapsedGroups, deferredRows, deferredTools, invalidEdges: this.index?.invalidEdges ?? 0 };
  }

  clear() { this.visible.clear(); this.selected.clear(); this.index = undefined; }
}
