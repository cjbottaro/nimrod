import { AcpClient, type AcpSessionPage } from './client';
import type { AcpTransport } from './native-transport';

/** A project-bound, unattached connection. No operation here can create or load a conversation. */
export class AcpCatalog {
  private connection?: { client: AcpClient; ready: Promise<void>; release(): Promise<void> };
  private disposed = false;

  constructor(private cwd: string, private transport: AcpTransport) {}

  async dispose(): Promise<void> {
    this.disposed = true;
    await this.connection?.release();
  }

  async page(cursor?: string): Promise<AcpSessionPage> {
    if (this.disposed) throw new Error('ACP catalog is closed');
    const old = this.connection;
    if (old?.client.phase === 'disconnected') {
      // Only a subsequent explicit read may connect again, and only after release.
      await old.release();
      if (this.connection === old) this.connection = undefined;
      if (cursor !== undefined) throw new Error('ACP catalog connection changed; reopen Resume to refresh the list');
    }
    if (this.disposed) throw new Error('ACP catalog is closed');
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
      client.disconnect('ACP catalog connection retired');
      return releaseTask ??= launch.catch(() => {}).then(() => this.transport.stop(token)).catch(error => {
        releaseTask = undefined;
        throw error;
      });
    };
    const ready = launch.then(async cwd => {
      if (this.disposed || cwd !== this.cwd) throw new Error('ACP catalog launch did not confirm this project');
      await this.deadline(client, client.initialize());
      if (!client.supportsSessionListing) throw new Error('This ACP agent does not advertise ACP session listing and loading');
    }).catch(async error => { await release(); throw error; });
    return { client, ready, release };
  }

  private async deadline<T>(client: AcpClient, task: Promise<T>): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        const error = new Error('ACP catalog request timed out');
        client.disconnect(error);
        reject(error);
      }, 20_000);
    });
    try { return await Promise.race([task, timeout]); }
    finally { clearTimeout(timer); }
  }
}
