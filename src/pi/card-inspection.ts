/** Only this lightweight state survives a remount. */
export interface Offset { top: number; left: number; follow: boolean; reading?: boolean }
export interface CardInspection {
  parallelOpen?: boolean;
  input?: boolean;
  recovery?: boolean;
  output?: boolean;
  positions?: Map<string, Offset>;
}
export type InspectionLookup = (key: string, create?: boolean) => CardInspection | undefined;

export function captureOffset(node: HTMLElement): Offset {
  return { top: node.scrollTop, left: node.scrollLeft,
    follow: node.clientHeight > 0 && node.scrollTop + node.clientHeight >= node.scrollHeight - 2 };
}
export function applyOffset(node: HTMLElement, saved: Offset, streaming: boolean) {
  node.scrollLeft = saved.left;
  node.scrollTop = streaming && saved.follow ? node.scrollHeight : saved.top;
}

interface Port {
  node: HTMLElement;
  revision: number;
  applied?: { top: number; left: number };
  live(): boolean;
  release(): void;
}

/** One window-local owner for every scrollable card surface. Keys are local
 * to an invocation and channel. Only suspended/active work holds DOM nodes. */
export class CardViewports {
  readonly records = new Map<string, CardInspection>();
  readonly lookup: InspectionLookup = (key, create) => {
    let record = this.records.get(key);
    if (!record && create) this.records.set(key, record = {});
    return record;
  };
  private ports = new Map<HTMLElement, Port>();
  private readers = new Set<HTMLElement>();
  private parked = new Map<Port, Offset>();
  private pending = new Map<Port, () => void>();
  private frame?: number;
  private active = true;
  constructor(private readonly win: Window) {}

  bind(node: HTMLElement, id: string | undefined, key: string, live: () => boolean) {
    const read = () => id ? this.records.get(id)?.positions?.get(key) : undefined;
    const save = (offset: Offset) => {
      if (!id) return;
      const memory = this.lookup(id, true)!;
      (memory.positions ??= new Map()).set(key, offset);
    };
    const scroll = () => {
      if (!this.active || !node.isConnected || !node.clientHeight) return;
      const value = captureOffset(node);
      // Layout growth, particularly a short preview becoming a long final
      // result, is not evidence that anyone scrolled away from the tail.
      if (port.applied?.top === value.top && port.applied.left === value.left) return;
      interrupt();
      value.reading = !!value.left || !value.follow;
      if (value.reading) this.readers.add(node); else this.readers.delete(node);
      if (!live()) value.follow = false;
      save(value);
    };
    const interrupt = () => { port.revision++; port.applied = undefined; this.pending.delete(port); };
    const events = ['wheel', 'pointerdown', 'touchmove', 'keydown'] as const;
    const port: Port = { node, revision: 0, live, release: () => {
      interrupt(); this.readers.delete(node); this.parked.delete(port); this.ports.delete(node);
      node.removeEventListener('scroll', scroll);
      for (const event of events) node.removeEventListener(event, interrupt);
    } };
    this.ports.set(node, port);
    node.addEventListener('scroll', scroll, { passive: true });
    for (const event of events) node.addEventListener(event, interrupt, { passive: true });
    const initial = read();
    if (initial?.reading) this.readers.add(node);
    if (initial || live()) {
      const reveal = () => {
        if (!this.active || this.ports.get(node) !== port || !node.isConnected || port.revision || node.scrollTop || node.scrollLeft) return;
        this.restore(node, initial ?? { top: 0, left: 0, follow: true }, live());
      };
      if (node.isConnected) reveal(); else queueMicrotask(reveal);
    }
    return port.release;
  }

  capture(node: HTMLElement) {
    const port = this.ports.get(node);
    return (port && this.parked.get(port)) ?? captureOffset(node);
  }

  restore(node: HTMLElement, saved: Offset, streaming: boolean) {
    const port = this.ports.get(node);
    if (!this.active || !port) return;
    const beforeTop = node.scrollTop, beforeLeft = node.scrollLeft;
    applyOffset(node, saved, streaming);
    if (node.scrollTop !== beforeTop || node.scrollLeft !== beforeLeft)
      port.applied = { top: node.scrollTop, left: node.scrollLeft };
    this.pending.delete(port);
    if (!streaming || !saved.follow) return;
    const revision = port.revision, y = node.scrollTop;
    this.pending.set(port, () => {
      if (port.revision === revision && node.isConnected && port.live() && node.scrollTop === y) {
        node.scrollTop = node.scrollHeight;
        if (node.scrollTop !== y) port.applied = { top: node.scrollTop, left: node.scrollLeft };
      }
    });
    if (this.frame !== undefined) return;
    const frame = this.frame = this.win.requestAnimationFrame(() => {
      if (frame !== this.frame || !this.active) return;
      this.frame = undefined;
      for (const restore of this.pending.values()) restore();
      this.pending.clear();
    });
  }

  inspecting(root: HTMLElement) {
    for (const node of this.readers) if (root.contains(node) && node.clientHeight) return true;
    return false;
  }

  suspend() {
    for (const port of this.ports.values()) if (port.node.clientHeight) {
      const offset = captureOffset(port.node);
      this.parked.set(port, offset);
    }
    this.active = false; this.cancel();
  }
  resume() { this.active = true; }
  settle() {
    for (const [port, saved] of this.parked) this.restore(port.node, saved, port.live());
    this.parked.clear();
  }
  private cancel() {
    if (this.frame !== undefined) this.win.cancelAnimationFrame(this.frame);
    this.frame = undefined; this.pending.clear();
  }
  clear(reset: boolean) {
    this.cancel();
    for (const port of this.ports.values()) port.release();
    this.parked.clear();
    if (reset) this.records.clear();
  }
}

/** Shared automatic reclamation veto. Explicit user collapse bypasses it. */
export function inspecting(root: HTMLElement, ports?: CardViewports) {
  const doc = root.ownerDocument;
  if (root.contains(doc.activeElement)) return true;
  const selection = doc.getSelection();
  if (selection && !selection.isCollapsed) {
    for (let i = 0; i < selection.rangeCount; i++) if (selection.getRangeAt(i).intersectsNode(root)) return true;
  }
  return !!ports?.inspecting(root);
}
