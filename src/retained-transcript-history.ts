import type { ConversationViewMessage, ConversationViewState, RenderMessage } from './conversation-view-host';

const ROWS_PER_LOAD = 128;
const TURN_LOOKBEHIND = 32;

/** Stage already-acquired history, not the harness's own conversation. Keep
 * cursor/geometry out of the shell and never read lazy arrays on dirty updates. */
export class RetainedTranscriptHistory {
  private latest?: ConversationViewMessage;
  private head = 0;
  private first?: string;
  private visible = new Set<string>();
  private prepend = 0;
  private revealUntil?: number;

  present(message: ConversationViewMessage): ConversationViewMessage {
    if (message.type === 'sessionReset') {
      this.latest = undefined; this.head = this.prepend = 0; this.first = undefined; this.visible.clear();
    } else if (message.type === 'sessionDisconnected') this.latest = undefined;
    if (message.type !== 'snapshot' || !message.state) return message;
    const state = message.state;
    const priorSnapshot = this.latest;
    this.latest = state.sessionUnavailable ? undefined : message;
    const opening = message.retainedHistory === true;
    if (!opening && !this.head && this.revealUntil === undefined) return message;
    const dirty = !opening && this.revealUntil === undefined ? message.transcript?.rows : undefined;
    let rows: RenderMessage[] | undefined;
    let first = this.head;
    if (!dirty) {
      let previouslyHidden: Set<string | undefined> | undefined;
      const history = state.messages ?? [];
      if (opening) first = this.boundary(history, history.length);
      else if (first && history[first]?.key !== this.first) {
        const found = this.first ? history.findIndex(row => row.key === this.first) : -1;
        // A structural replacement can invalidate a frontier. Do not hide
        // any rows of the replacement based on a stale numeric offset.
        if (found < 0) previouslyHidden = new Set(priorSnapshot?.state?.messages?.slice(0, first).map(row => row.key));
        first = found < 0 ? 0 : found;
      }
      this.head = first; this.first = history[first]?.key;
      const markThrough = opening ? history.length : this.revealUntil ?? 0;
      rows = history.slice(first).map((row, i) => first + i < markThrough || row.key && previouslyHidden?.has(row.key) ? { ...row, fromHistory: true } : row);
      this.visible = new Set(rows.flatMap(row => row.key ? [row.key] : []));
    }
    // Keep the fallback coherent even when a dirty view falls behind. The
    // getter is only read on a structural/fallback path by the Transcript.
    const historyStart = this.head;
    const descriptors = Object.getOwnPropertyDescriptors(state);
    const projected = Object.create(Object.getPrototypeOf(state), {
      ...descriptors,
      messages: { enumerable: true, configurable: true, get: () => rows ??= (state.messages ?? []).slice(historyStart) },
      olderHistory: { enumerable: true, configurable: true, value: historyStart && !state.sessionUnavailable ? 'available' : undefined },
      historyPrepend: { enumerable: true, configurable: true, value: this.prepend || undefined },
    }) as ConversationViewState;
    const transcript = message.transcript && (dirty
      ? { ...message.transcript, rows: dirty.length ? dirty.filter(row => row.key && this.visible.has(row.key)) : dirty }
      : { base: message.transcript.base, revision: message.transcript.revision });
    return { ...message, state: projected, transcript };
  }

  loadOlder(publish: (message: ConversationViewMessage) => void): void {
    const snapshot = this.latest;
    if (!snapshot?.state || !this.head || this.revealUntil !== undefined) return;
    const history = snapshot.state.messages ?? [];
    const old = this.head;
    this.head = this.boundary(history, old); this.first = history[this.head]?.key;
    this.prepend++;
    this.revealUntil = old;
    try { publish({ ...snapshot, retainedHistory: undefined }); }
    finally { this.revealUntil = undefined; }
  }

  private boundary(rows: RenderMessage[], end: number): number {
    const cut = Math.max(0, end - ROWS_PER_LOAD);
    if (!cut) return 0;
    for (let i = cut; i >= Math.max(1, cut - TURN_LOOKBEHIND); i--)
      if (rows[i]?.role === 'user' && !rows[i].parentToolCallId) return i;
    return cut;
  }
}
