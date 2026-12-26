import type { RenderMessage } from './conversation-view-host';
import { messageKey } from './transcript-paint';

interface Turn { key: string; start: number; end: number; live: boolean }
interface Gap { start: number; end: number; node: HTMLElement; height: number }
interface Anchor { key: string; top: number }
export interface TranscriptStats { total: number; mounted: number; virtualized: number; measured: number; estimated: number; limit: number }
export const transcriptStats = new WeakMap<HTMLElement, TranscriptStats>();

/** Leading system rows belong to the first turn. Nested users and sticky queue
 * previews must not split a parent tool from its output. */
export function transcriptTurns(rows: readonly RenderMessage[]): Turn[] {
  const turns: Turn[] = [];
  for (const [index, row] of rows.entries()) {
    if (row.role === 'user' && !row.parentToolCallId && !row.sticky && !row.queued) {
      if (turns.length) turns[turns.length - 1].end = index;
      turns.push({ key: messageKey(row, index), start: turns.length ? index : 0, end: rows.length, live: false });
    }
    if (turns.length && (row.streaming || row.toolStatus === 'running')) turns[turns.length - 1].live = true;
  }
  return turns;
}

export function turnRange(total: number, limit: number, first: number, last: number) {
  if (!limit || total <= limit) return { start: 0, end: total };
  const size = Math.max(limit, last - first + 1);
  const start = Math.max(0, Math.min(total - size, first - Math.floor((size - (last - first + 1)) / 2)));
  return { start, end: Math.min(total, start + size) };
}

/** Geometry belongs to the mounted view, never to harness history. Only
 * structural paints and window crossings inspect turn boundaries. */
export class TranscriptWindow {
  private turns: Turn[] = [];
  private heights = new Map<string, number>();
  private gaps: Gap[] = [];
  private nodes = new Map<number, HTMLElement>();
  private anchor?: Anchor;
  private width = 0;
  private frame?: number;
  private shifting = false;
  private lastRequest?: string;
  private spacers = new Map<string | undefined, HTMLElement>();
  private changed = false;

  get spacersChanged() { return this.changed; }

  /** Spacers participate in the same ordered placement as message rows.
   * Undefined denotes a gap after the last mounted turn, before the queue. */
  spacerBefore(key?: string) { return this.spacers.get(key); }
  private readonly win: Window & typeof globalThis;
  private readonly viewport: HTMLElement;
  private readonly messages: HTMLElement;
  private readonly repaint: () => void;
  private readonly active: () => boolean;

  constructor(viewport: HTMLElement, messages: HTMLElement, signal: AbortSignal, active: () => boolean, repaint: () => void) {
    this.viewport = viewport; this.messages = messages; this.win = viewport.ownerDocument.defaultView!;
    this.active = active; this.repaint = repaint;
    viewport.addEventListener('scroll', this.check, { passive: true, signal });
    viewport.addEventListener('focusout', this.check, { signal });
    viewport.ownerDocument.addEventListener('selectionchange', this.check, { signal });
    if (this.win.ResizeObserver) {
      const observer = new this.win.ResizeObserver(this.check);
      observer.observe(viewport); observer.observe(messages);
      signal.addEventListener('abort', () => observer.disconnect(), { once: true });
    }
  }

  private readonly check = () => {
    if (!this.active() || !this.gaps.length || this.frame !== undefined) return;
    this.frame = this.win.requestAnimationFrame(() => {
      this.frame = undefined;
      if (!this.active() || !this.gaps.length || !this.viewport.clientHeight) return;
      const pane = this.viewport.getBoundingClientRect();
      // Only a gap nearing the viewport warrants a new projection. Scrollbar
      // jumps can land directly inside a gap, not just at its leading edge.
      const max = Math.max(0, this.viewport.scrollHeight - this.viewport.clientHeight);
      const y = Math.min(max, Math.max(0, this.viewport.scrollTop));
      const atEnd = max - y <= 1;
      const gap = this.gaps.find(({ node, end }) => {
        const rect = node.getBoundingClientRect();
        // At the real tail there is nothing newer to prefetch. Only expand
        // older history if it actually leaves a hole in the visible pane.
        if (atEnd && end < this.turns.length) return rect.bottom > pane.top + 1 && rect.top < pane.bottom - 1;
        return rect.bottom > pane.top - pane.height / 3 && rect.top < pane.bottom + pane.height / 3;
      });
      if (!gap) { this.lastRequest = undefined; return; }
      // A placement, resize delivery or elastic scroll can report the same
      // gap again. Do not feed unchanged geometry back into queueRender.
      const request = [gap.start, gap.end, this.turns.length, Math.round(y), max,
        this.viewport.clientHeight, this.viewport.clientWidth].join(':');
      if (request === this.lastRequest) return;
      this.lastRequest = request;
      this.shifting = true;
      this.repaint();
    });
  };

  private height(index: number) { return this.heights.get(this.turns[index].key) ?? 360; }

  private readPosition(following: boolean) {
    const pane = this.viewport.getBoundingClientRect();
    const scale = (pane.height || this.viewport.clientHeight) / this.viewport.clientHeight;
    const top = (node: HTMLElement) => (node.getBoundingClientRect().top - pane.top) / scale;
    const height = this.viewport.clientHeight;
    const selection = this.win.getSelection();
    const focused = this.viewport.ownerDocument.activeElement;
    const selecting = selection && !selection.isCollapsed &&
      (this.messages.contains(selection.anchorNode) || this.messages.contains(selection.focusNode));
    const pins = [focused, ...(selecting ? [selection.anchorNode, selection.focusNode] : [])]
      .filter((node): node is Node => !!node && this.messages.contains(node));
    const pinned = new Set<string>();
    let first: Anchor | undefined, last: string | undefined, visible: Anchor | undefined, estimated: Anchor | undefined;
    const visit = (index: number, y: number, bottom: number) => {
      // Tail-follow expands only to fill the screen. Estimating an extra
      // half screen here would undo the terminal gap check on every paint.
      if (following ? bottom <= 0 || y >= height : bottom <= -height / 2 || y >= height * 1.5) return;
      const key = this.turns[index].key;
      first ??= { key, top: y }; last = key;
      if (bottom > 0 && y < height) {
        if (this.nodes.has(index)) visible ??= { key, top: y };
        else estimated ??= { key, top: y };
      }
    };
    const gaps = new Map(this.gaps.map(gap => [gap.start, gap]));
    for (let i = 0; i < this.turns.length;) {
      const gap = gaps.get(i);
      if (gap) {
        let y = top(gap.node);
        if (y + gap.height <= -height / 2 || y >= height * 1.5) { i = gap.end; continue; }
        for (; i < gap.end; i++) {
          const bottom = y + this.height(i);
          visit(i, y, bottom); y = bottom;
        }
        continue;
      }
      const node = this.nodes.get(i);
      if (node) {
        const next = this.nodes.get(i + 1) ?? gaps.get(i + 1)?.node;
        const y = top(node), bottom = next ? top(next) : (this.messages.getBoundingClientRect().bottom - pane.top) / scale;
        if (bottom > y) this.heights.set(this.turns[i].key, bottom - y);
        visit(i, y, bottom);
        for (const pin of pins) {
          const afterStart = node.compareDocumentPosition(pin) & this.win.Node.DOCUMENT_POSITION_FOLLOWING;
          const beforeEnd = !next || (next.compareDocumentPosition(pin) & this.win.Node.DOCUMENT_POSITION_PRECEDING);
          if (node.contains(pin) || (afterStart && beforeEnd)) pinned.add(this.turns[i].key);
        }
      }
      i++;
    }
    return { first, last, anchor: visible ?? estimated, pinned, selecting };
  }

  project(rows: readonly RenderMessage[], limit: number, following: boolean, busy: boolean): readonly RenderMessage[] {
    const turns = transcriptTurns(rows);
    const count = turns.length;
    const virtual = limit > 0 && count > limit;
    const needsGeometry = virtual || this.gaps.length > 0;
    // Read existing spacers with the estimates they were created with, even
    // across width changes. Once invalidated, only new measurements survive.
    const width = needsGeometry ? this.viewport.clientWidth : 0;
    const position = needsGeometry && this.nodes.size > 0 && this.viewport.clientHeight ? this.readPosition(following) : undefined;
    if (this.width !== width) { this.width = width; this.heights.clear(); }
    const indices = new Map(turns.map((turn, i) => [turn.key, i]));
    for (const key of this.heights.keys()) if (!indices.has(key)) this.heights.delete(key);
    this.anchor = following || !position || this.viewport.scrollTop <= 0 ? undefined : position.anchor;
    // Following normally chooses the tail. If a small window doesn't fill the
    // viewport, include the neighboring estimates until real rows fill it.
    const aroundReader = !following || (position && position.last === turns.at(-1)?.key &&
      (this.shifting || this.viewport.scrollHeight - this.viewport.scrollTop - this.viewport.clientHeight < 80));
    this.shifting = false;
    this.turns = turns;
    this.nodes.clear();
    const previous = this.gaps;
    this.gaps = [];
    this.spacers.clear();
    let first = aroundReader && position?.first ? indices.get(position.first.key) ?? count - 1 : count - 1;
    let last = following ? count - 1 : Math.max(first, position?.last ? indices.get(position.last) ?? first : first);
    if (position?.selecting) for (const key of position.pinned) {
      const i = indices.get(key);
      if (i !== undefined) { first = Math.min(first, i); last = Math.max(last, i); }
    }
    const range = turnRange(count, limit, first, last);
    const display: RenderMessage[] = [];
    let mounted = 0;
    for (const [index, turn] of turns.entries()) {
      const keep = (index >= range.start && index < range.end) || turn.live || (busy && index === count - 1) || position?.pinned.has(turn.key);
      if (keep) mounted++;
      else {
        let gap = this.gaps.at(-1);
        if (!gap || gap.end !== index) {
          const node = previous[this.gaps.length]?.node ?? this.messages.ownerDocument.createElement('div');
          if (!node.className) {
            node.setAttribute('aria-hidden', 'true'); node.className = 'transcript-spacer';
          }
          this.gaps.push(gap = { start: index, end: index, node, height: 0 });
        }
        gap.end++; gap.height += this.height(index);
      }
      if (virtual) for (let j = turn.start; j < turn.end; j++) {
        const row = rows[j];
        if (keep || row.sticky) display.push(row.key ? row : { ...row, key: messageKey(row, j) });
      }
    }
    // Never collapse the scroll range between projection and reconciliation:
    // even a single layout read in that interval can clamp a reader to the top.
    this.changed = previous.length !== this.gaps.length;
    for (let i = this.gaps.length; i < previous.length; i++) previous[i].node.remove();
    for (const [i, gap] of this.gaps.entries()) {
      const old = previous[i];
      if (old?.height !== gap.height) gap.node.style.height = `${gap.height}px`;
      if (old?.height !== gap.height || old.start !== gap.start || old.end !== gap.end) this.changed = true;
      this.spacers.set(turns[gap.end]?.key, gap.node);
    }
    transcriptStats.set(this.viewport, { total: count, mounted, virtualized: count - mounted,
      measured: this.heights.size, estimated: count - this.heights.size, limit });
    return virtual ? display : rows;
  }

  settle(rendered: ReadonlyMap<string, { node: HTMLElement }>) {
    const gaps = new Map(this.gaps.map(gap => [gap.start, gap]));
    for (let i = 0; i < this.turns.length;) {
      const gap = gaps.get(i);
      if (gap) {
        i = gap.end;
      } else {
        const node = rendered.get(this.turns[i].key)?.node;
        if (node) this.nodes.set(i, node);
        i++;
      }
    }
    const anchor = this.anchor;
    if (anchor) {
      const node = rendered.get(anchor.key)?.node;
      if (node) {
        const pane = this.viewport.getBoundingClientRect();
        const scale = pane.height / this.viewport.clientHeight || 1;
        this.viewport.scrollTop += (node.getBoundingClientRect().top - pane.top) / scale - anchor.top;
      }
    }
    this.anchor = undefined;
    this.check();
    return !!anchor && rendered.has(anchor.key);
  }

  suspend() {
    if (this.frame !== undefined) this.win.cancelAnimationFrame(this.frame);
    this.frame = undefined;
    this.lastRequest = undefined;
  }
  clear() {
    this.suspend(); this.shifting = false;
    for (const gap of this.gaps) gap.node.remove();
    this.spacers.clear(); this.changed = false;
    this.gaps = []; this.turns = []; this.heights.clear(); this.nodes.clear(); this.anchor = undefined;
    transcriptStats.delete(this.viewport);
  }
}
