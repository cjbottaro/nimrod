import { AcpCatalog } from '../acp/catalog';
import type { AcpTransport } from '../acp/native-transport';
import { savedDraftScope } from '../draft-scope';
import { abortable, type SessionHistory, type SessionHistoryPage } from '../session-history';
import type { SessionRetention } from '../session-retention';

export const antigravityId = 'antigravity';
export const antigravityLabel = 'Antigravity';
const reference = (sessionId: string) => ({ kind: antigravityId, sessionId });

/** An independent project catalog: no session/new, session/load or model work. */
export class AntigravityHistory implements SessionHistory {
  readonly id = antigravityId;
  readonly label = antigravityLabel;
  private catalog: AcpCatalog;

  constructor(private cwd: string, transport: AcpTransport) { this.catalog = new AcpCatalog(cwd, transport); }

  async list({ signal, cursor }: { signal: AbortSignal; cursor?: string }): Promise<SessionHistoryPage> {
    signal.throwIfAborted();
    const page = await abortable(this.catalog.page(cursor), signal);
    const sessions = page.sessions.filter(session => session.cwd === this.cwd);
    return {
      warnings: [], nextCursor: page.nextCursor,
      entries: sessions.map(session => ({
        key: savedDraftScope(this.id, session.sessionId), reference: reference(session.sessionId),
        title: session.title || 'Antigravity session', timestamp: session.updatedAt ? Date.parse(session.updatedAt) : undefined,
        harnessLabel: this.label, open: false, status: 'closed',
      })),
    };
  }

  async retention(id: string): ReturnType<SessionRetention['check']> {
    const seen = new Set<string>();
    let cursor: string | undefined;
    try {
      do {
        const page = await this.catalog.page(cursor);
        if (page.sessions.some(session => session.cwd === this.cwd && session.sessionId === id)) return 'saved';
        cursor = page.nextCursor;
        // A catalog miss is not proof of deletion or of a draft being disposable.
        if (cursor === undefined) return 'unknown';
        if (seen.has(cursor)) return 'unknown';
        seen.add(cursor);
      } while (true);
    } catch { return 'unknown'; }
  }

  dispose(): Promise<void> { return this.catalog.dispose(); }
}
