import type { DisplayMessage } from '../conversation-model';

// A snapshot must still yield its exact history if first read many deltas
// later. Copy one path of bounded pages, not the entire row array or a chain
// of previous snapshots. Each child covers "stride" consecutive positions.
const width = 32;
type Page = (Page | DisplayMessage)[];

function replace(page: Page, stride: number, index: number, row: DisplayMessage): Page {
  const copy = page.slice();
  const slot = Math.floor(index / stride);
  const child = page[slot];
  copy[slot] = stride === 1 ? row
    : replace(Array.isArray(child) ? child : [], stride / width, index % stride, row);
  return copy;
}

function collect(page: Page, rows: DisplayMessage[]): void {
  for (const item of page) {
    if (Array.isArray(item)) collect(item, rows);
    else rows.push(item);
  }
}

/** Positions are dense and append-only; an existing position can be replaced. */
export class ClaudeRows {
  private materialized?: DisplayMessage[];

  constructor(private readonly root: Page = [], private readonly stride = 1) {}

  with(index: number, row: DisplayMessage): ClaudeRows {
    const grow = index === width * this.stride;
    const stride = grow ? this.stride * width : this.stride;
    return new ClaudeRows(replace(grow ? [this.root] : this.root, stride, index, row), stride);
  }

  get messages(): DisplayMessage[] {
    if (!this.materialized) {
      const rows: DisplayMessage[] = [];
      collect(this.root, rows);
      this.materialized = rows;
    }
    return this.materialized;
  }
}
