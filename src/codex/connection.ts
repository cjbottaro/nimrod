import { CodexSession, type CodexSessionState, type CodexSessionUi } from './session';
import { codexScope, codexSessionLifecycle } from './session-lifecycle';
import { codexConnectionFailure } from './connection-failure';
import { sessionName } from '../session-naming';
import type { CodexTransport } from './native';
import { ownedProcessStop, type ConnectSessionOptions, type SessionLifecycle, type SessionLifecycleHost, type SessionLifecycleOwner } from '../session-lifecycle';

/** savedSessionId is the layout's exact reconnect candidate, not saved-history evidence. */
export interface CodexBackend { session?: CodexSession; savedSessionId?: string; historyConfirmed?: boolean; }
export interface CodexConnectionHost {
  readonly project: string;
  /** Explicit new-session intent only, consumed once before the first launch attempt. */
  readonly initialName?: string;
  readonly displayInstructions?: string;
  readonly transport: CodexTransport;
  /** Shell/window availability only; attempt and protocol guards belong to this owner. */
  available(options: ConnectSessionOptions): boolean;
  current(): boolean;
  tearingDown(): boolean;
  gate: SessionLifecycleHost['gate'];
  conflicts(identity: string): boolean;
  drafts: { read(): unknown; bindScope(scope: string): void; };
  ui: Omit<CodexSessionUi, 'identified' | 'disconnected' | 'changed' | 'historyConfirmed'> & { changed(state: CodexSessionState): void; };
  effects: {
    changed(): void;
    nameFailed(error: unknown): void;
    identified(): void;
    retire(): void;
    resolved(issue: 'connection' | 'cleanup'): void;
    hasConnectionOutcome(): boolean;
    failure(failure: { kind: 'connection' | 'cleanup'; message: string; details?: string; resumable: boolean }): void;
  };
}

/** Concrete shared app-server client ownership. The shell binds Nimrod effects, not
 * startup sequencing, identity validation, packet routing or cleanup decisions.
 */
export function createCodexConnection(readOwner: () => SessionLifecycleOwner, backend: CodexBackend, host: CodexConnectionHost): SessionLifecycle {
  let initialName = backend.savedSessionId === undefined && host.initialName !== undefined ? sessionName(host.initialName) : undefined;
  const stopToken = ownedProcessStop(token => host.transport.stop(token));
  const lifecycle = codexSessionLifecycle(readOwner, backend, { connect, stop: stopToken, gate: host.gate });
  return lifecycle;

  async function connect(options: ConnectSessionOptions): Promise<void> {
    const owner = readOwner();
    if (!host.current() || !host.available(options) || owner.starting || backend.session && !owner.ended) return;
    // Every existing candidate resumes exactly, including legacy untouched markers.
    // Runtime-only threads are never silently replaced or renamed to force persistence.
    const savedId = backend.savedSessionId;
    if (savedId && host.conflicts(savedId)) {
      host.effects.failure({ kind: 'connection', message: 'This Codex thread is already open in this window.', resumable: false });
      return;
    }
    const attemptName = savedId === undefined ? initialName : undefined; initialName = undefined;
    owner.starting = true; host.effects.changed();
    try { await lifecycle.stop(); host.effects.resolved('cleanup'); }
    catch (error) {
      owner.starting = false;
      if (host.current()) {
        host.effects.failure({ kind: 'connection', message: `Could not detach the previous Codex connection: ${String(error)}`, resumable: !!savedId });
        host.effects.changed();
      }
      return;
    }
    if (!host.current() || !host.available(options)) { owner.starting = false; if (host.current()) host.effects.changed(); return; }
    host.effects.retire(); lifecycle.disconnect('Reconnecting Codex');
    const token = crypto.randomUUID(); owner.token = token; owner.ended = false;
    const valid = () => host.current() && owner.token === token;
    let disconnectReason: string | undefined, initialized = false;
    const reportConnection = (cleanup?: unknown): void => {
      if (cleanup !== undefined) session.recordCleanupFailure(cleanup);
      if (!valid() || !disconnectReason) return;
      const failure = codexConnectionFailure(disconnectReason, !initialized, cleanup);
      if (host.effects.hasConnectionOutcome()) {
        if (cleanup !== undefined) host.effects.failure({ kind: 'cleanup',
          message: 'Could not finish Codex cleanup; client teardown is unconfirmed.', details: failure.details, resumable: false });
        return;
      }
      host.effects.failure({ kind: 'connection', ...failure, resumable: !!lifecycle.identity });
    };
    const session = new CodexSession({ write: packet => host.transport.write(token, packet),
      runtimeCwdMatches: (actual, project) => host.transport.runtimeCwdMatches?.(token, actual, project) === true,
    }, {
      performance: host.ui.performance,
      transcriptLog: host.ui.transcriptLog,
      publish: message => { if (valid()) host.ui.publish(message); },
      identified: id => {
        if (!valid() || savedId !== undefined && savedId !== id || host.conflicts(id)) throw new Error('Codex returned a conflicting or retired identity');
        // Bind synchronously before publishing identity or applying later packets.
        host.drafts.bindScope(codexScope(id)); backend.savedSessionId = id;
        backend.historyConfirmed = savedId !== undefined;
        host.effects.identified();
      },
      historyConfirmed: () => { if (valid() && !backend.historyConfirmed) { backend.historyConfirmed = true; host.effects.changed(); } },
      changed: () => { if (valid()) host.ui.changed(session.state); },
      approval: (request, signal) => valid() ? host.ui.approval(request, signal) : Promise.resolve('cancel'),
      question: host.ui.question ? (request, signal) => valid() ? host.ui.question!(request, signal) : Promise.resolve(undefined) : undefined,
      asyncQuestion: host.ui.asyncQuestion ? (request, signal) => valid() ? host.ui.asyncQuestion!(request, signal) : Promise.resolve(undefined) : undefined,
      interactionFailure: host.ui.interactionFailure ? failure => { if (valid()) host.ui.interactionFailure!(failure); } : undefined,
      notice: message => { if (valid()) host.ui.notice(message); },
      disconnected: message => {
        if (!valid()) return;
        disconnectReason ??= message;
        owner.ended = true; host.effects.retire(); host.ui.publish({ type: 'sessionDisconnected' });
        reportConnection();
        // Startup has one catch/cleanup owner; established disconnects share the
        // same token-bound client detach as Close/deletion, never a replacement's token.
        if (initialized && !host.tearingDown()) void stopToken(token).catch(error => reportConnection(error));
        host.effects.changed();
      },
      completed: (failed, response) => { if (valid()) host.ui.completed(failed, response); },
    });
    backend.session = session;
    host.ui.publish({ type: 'sessionReset', composerState: host.drafts.read() });
    host.ui.publish({ type: 'snapshot', state: session.state });
    try {
      const confirmed = await host.transport.start(token, packet => { if (valid()) session.receive(packet); }, message => { if (valid()) session.disconnect(message); });
      if (!valid() || confirmed !== host.project) throw new Error('Native Codex host did not confirm the project');
      await session.initialize(host.project, savedId, host.displayInstructions);
      if (!valid()) throw new Error('Codex startup attempt was retired');
      initialized = true; host.effects.resolved('connection');
    } catch (error) {
      disconnectReason ??= error instanceof Error ? error.message : String(error);
      session.disconnect(error);
      try { await stopToken(token); } catch (stopError) { reportConnection(stopError); }
    } finally {
      // Old completions cannot clear a replacement's connecting state.
      if (owner.token === token) { owner.starting = false; if (valid()) host.effects.changed(); }
    }
    // A rename rejection is not a startup failure: keep the exact created thread.
    if (initialized && valid() && !owner.ended && !host.tearingDown() && attemptName !== undefined) {
      void session.rename(attemptName).catch(error => {
        if (valid() && !owner.ended && !host.tearingDown()) host.effects.nameFailed(error);
      });
    }
  }
}
