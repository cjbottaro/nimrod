import { AcpClient, type AcpSessionPage } from '../acp/client';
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
  private connection?: { client: AcpClient; ready: Promise<void>; release(): Promise<void> };
  private disposed = false;

  constructor(private cwd: string, private transport: AcpTransport) {}

  async list({ signal, cursor }: { signal: AbortSignal; cursor?: string }): Promise<SessionHistoryPage> {
    signal.throwIfAborted();
    const page = await abortable(this.page(cursor), signal);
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
        const page = await this.page(cursor);
        if (page.sessions.some(session => session.cwd === this.cwd && session.sessionId === id)) return 'saved';
        cursor = page.nextCursor;
        // A catalog miss is not proof of deletion or of a draft being disposable.
        if (cursor === undefined) return 'unknown';
        if (seen.has(cursor) || seen.size >= 100) return 'unknown';
        seen.add(cursor);
      } while (true);
    } catch { return 'unknown'; }
  }

  async dispose(): Promise<void> {
    this.disposed = true;
    await this.connection?.release();
  }

  private async page(cursor?: string): Promise<AcpSessionPage> {
    if (this.disposed) throw new Error('Antigravity history is closed');
    const old = this.connection;
    if (old?.client.phase === 'disconnected') {
      // Only a subsequent explicit read may connect again, and only after release.
      await old.release();
      if (this.connection === old) this.connection = undefined;
      if (cursor !== undefined) throw new Error('Antigravity history connection changed; reopen Resume to refresh the list');
    }
    if (this.disposed) throw new Error('Antigravity history is closed');
    const connection = this.connection ??= this.start();
    await connection.ready;
    try { return await this.deadline(connection.client, connection.client.listSessions(this.cwd, cursor)); }
    catch (error) {
      if (connection.client.phase === 'disconnected') await connection.release();
      throw error;
    }
  }

  private start() {
    const token = crypto.randomUUID();
    const client = new AcpClient(packet => this.transport.write(token, packet));
    const launch = this.transport.start(token, packet => client.receive(packet), message => client.disconnect(message));
    let releaseTask: Promise<void> | undefined;
    const release = () => {
      client.disconnect('Antigravity history connection retired');
      return releaseTask ??= launch.catch(() => {}).then(() => this.transport.stop(token)).catch(error => {
        releaseTask = undefined;
        throw error;
      });
    };
    const ready = launch.then(async cwd => {
      if (this.disposed || cwd !== this.cwd) throw new Error('Antigravity history launch did not confirm this project');
      await this.deadline(client, client.initialize());
      if (!client.supportsSessionListing) throw new Error('This Antigravity CLI does not advertise ACP session listing and loading');
    }).catch(async error => { await release(); throw error; });
    return { client, ready, release };
  }

  private async deadline<T>(client: AcpClient, task: Promise<T>): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        const error = new Error('Antigravity history request timed out');
        client.disconnect(error);
        reject(error);
      }, 20_000);
    });
    try { return await Promise.race([task, timeout]); }
    finally { clearTimeout(timer); }
  }
}
