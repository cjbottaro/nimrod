import type { CodexItem, CodexItemEntry, CodexPage, CodexTurn } from './protocol';

const TURNS = 4;
const ITEM_PAGE = 8;
const ITEM_PAGES = 4;
const EMPTY_TURN_PAGES = 4;

type TurnPage = (cursor: string | undefined, limit: number) => Promise<CodexPage<CodexTurn>>;
type ItemPage = (id: string, cursor: string | undefined, limit: number, seed?: (items: CodexItem[]) => void) => Promise<CodexPage<CodexItemEntry>>;
export type SavedItem = { turn: CodexTurn; item: CodexItem };

/** Native cursors stay connection-local. A failed batch consumes no cursors. */
export class CodexTranscriptHistory {
  private turns: CodexTurn[] = [];
  private nextTurn: string | null | undefined;
  private nextItem: string | undefined;
  private offset = 0;
  private turnCursors = new Set<string>();
  private itemCursors = new Set<string>();
  private turnIds = new Set<string>();

  constructor(private readTurns: TurnPage, private readItems: ItemPage) {}

  get hasOlder(): boolean { return this.turns.length > 0 || this.nextTurn !== null; }

  /** Descending input, chronological output. On initial Resume, finish hydrating
   * the active turn's native baseline so deltas can address pre-attach items. */
  async load(initial?: { active(turn: CodexTurn): boolean; needsActiveTurn(): boolean; seed(turn: CodexTurn, items: CodexItem[]): void }): Promise<{
    rows: SavedItem[]; itemPages: number;
  }> {
    let turns = [...this.turns], nextTurn = this.nextTurn, nextItem = this.nextItem, offset = this.offset;
    const turnCursors = new Set(this.turnCursors), turnIds = new Set(this.turnIds);
    let itemCursors = new Set(this.itemCursors);
    const rows: SavedItem[] = [];
    let itemPages = 0, scanned = 0, fetchedTurns = false, emptyPages = 0;
    const step = (cursor: string | null, seen: Set<string>, kind: string) => {
      if (cursor !== null && seen.has(cursor)) throw new Error(`Codex ${kind} history repeated a cursor`);
      if (cursor !== null) seen.add(cursor);
      return cursor;
    };
    while (scanned < TURNS && itemPages < ITEM_PAGES && (turns.length || nextTurn !== null)) {
      if (!turns.length) {
        if (fetchedTurns) break;
        const page = await this.readTurns(nextTurn ?? undefined, TURNS);
        if (page.data.length > TURNS) throw new Error('Codex history exceeded its turn page limit');
        nextTurn = step(page.nextCursor, turnCursors, 'turn');
        for (const turn of page.data) {
          if (turnIds.has(turn.id)) throw new Error('Codex history repeated a turn');
          turnIds.add(turn.id);
        }
        turns = [...page.data];
        if (!turns.length) {
          if (nextTurn === null || ++emptyPages >= EMPTY_TURN_PAGES) break;
          continue;
        }
        fetchedTurns = true;
      }
      const turn = turns[0];
      const isActive = () => initial?.active(turn) === true;
      if (turn.itemsView === 'full') {
        const remaining = isActive() ? turn.items.length : Math.max(0, ITEM_PAGE * ITEM_PAGES - rows.length);
        const end = turn.items.length - offset;
        const items = turn.items.slice(Math.max(0, end - remaining), end).reverse();
        if (isActive()) initial?.seed(turn, items);
        for (const item of items) rows.push({ turn, item });
        offset += items.length;
        if (offset < turn.items.length) break;
        offset = 0;
      } else {
        do {
          const active = isActive();
          const limit = active ? ITEM_PAGE : Math.min(ITEM_PAGE, ITEM_PAGE * ITEM_PAGES - rows.length);
          const page = await this.readItems(turn.id, nextItem, limit,
            active ? items => initial?.seed(turn, items) : undefined);
          if (page.data.length > limit) throw new Error('Codex history exceeded its item page limit');
          itemPages++;
          for (const entry of page.data) rows.push({ turn, item: entry.item });
          nextItem = step(page.nextCursor, itemCursors, 'item') ?? undefined;
        } while (nextItem !== undefined && (isActive() || itemPages < ITEM_PAGES && rows.length < ITEM_PAGE * ITEM_PAGES));
        if (nextItem !== undefined) break;
        itemCursors = new Set();
      }
      turns.shift(); scanned++;
      if (rows.length >= ITEM_PAGE * ITEM_PAGES) break;
    }
    if (initial?.needsActiveTurn()) throw new Error('Codex did not return an active turn baseline during Resume');
    this.turns = turns; this.nextTurn = nextTurn; this.nextItem = nextItem; this.offset = offset;
    this.turnCursors = turnCursors; this.turnIds = turnIds; this.itemCursors = itemCursors;
    return { rows: rows.reverse(), itemPages };
  }
}
