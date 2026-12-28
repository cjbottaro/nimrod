import type { Root, Row } from './transcript-index';
import type { RenderMessage } from './conversation-view-host';
import type { mountActivity } from './transcript-activity';
import { releaseToolDetails } from './pi/card-shell';
import { disposeToolCard } from './pi/tool-card';

interface Entry {
  node: HTMLElement;
  message: RenderMessage;
  signature?: string;
  tools: Set<string>;
  owner?: string;
}

/** Resource owner, not a second structural model. A tool can move from one
 * envelope to another in the same commit without losing its controller. */
export class TranscriptMounts {
  generation = 0;
  readonly rows = new Map<string, Entry>();
  readonly tools = new Map<string, HTMLDetailsElement>();
  readonly groups = new Map<string, ReturnType<typeof mountActivity>>();
  private readonly owners = new Map<string, string>();
  private readonly unclaimed = new Set<string>();
  private building?: { row: Row; tools: Set<string>; article?: HTMLElement };

  constructor(private readonly disposeArticle: (node: HTMLElement) => void,
    private readonly forgetTool: (key: string) => void) {}

  begin(row: Row) { this.building = { row, tools: new Set() }; }
  toolKey(id: string, fallback: string) {
    return this.building?.row.toolKey ?? (id ? 'tool:' + id : fallback);
  }
  provisional(article: HTMLElement) { this.building!.article = article; }
  claim(key: string) {
    this.building!.tools.add(key);
    this.owners.set(key, this.building!.row.key);
    this.unclaimed.delete(key);
  }
  publish(row: Row, node: HTMLElement, signature?: string) {
    const prior = this.rows.get(row.key);
    const { tools } = this.building!;
    if (prior) {
      for (const key of prior.tools) if (!tools.has(key)) this.drop(row.key, key);
      if (prior.node !== node) { this.disposeArticle(prior.node); prior.node.replaceWith(node); }
    }
    this.rows.set(row.key, { node, signature, tools, message: row.message, owner: row.shape.owner });
    this.building = undefined;
  }
  private drop(row: string, key: string) {
    if (this.owners.get(key) === row) { this.owners.delete(key); this.unclaimed.add(key); }
  }
  releaseTool(key: string) {
    const card = this.tools.get(key);
    if (!card) return;
    this.tools.delete(key); this.owners.delete(key); this.unclaimed.delete(key);
    releaseToolDetails(card); this.forgetTool(key); disposeToolCard(card); card.remove();
  }
  finish() { for (const key of this.unclaimed) this.releaseTool(key); }
  retire(item: Pick<Root, 'kind' | 'key'>) {
    if (item.kind === 'activity') {
      this.groups.get(item.key)?.dispose(); this.groups.delete(item.key); return;
    }
    const entry = this.rows.get(item.key);
    if (!entry) return;
    this.rows.delete(item.key);
    for (const key of entry.tools) this.drop(item.key, key);
    this.disposeArticle(entry.node); entry.node.remove();
  }
  clear() {
    this.generation++;
    if (this.building?.article) this.disposeArticle(this.building.article);
    this.building = undefined;
    for (const key of [...this.rows.keys()].reverse()) this.retire({ kind: 'row', key });
    this.finish();
    for (const key of this.tools.keys()) this.releaseTool(key);
    for (const key of this.groups.keys()) this.retire({ kind: 'activity', key });
    this.owners.clear(); this.unclaimed.clear();
  }
}
