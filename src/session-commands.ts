import type { ImageContent } from './image-attachments';
import type { ConfigurationOperation } from './session-configuration';

/** Composer-facing metadata, not a harness wire schema. Arguments remain literal. */
export interface SlashCommand {
  name: string; description: string;
  /** Skill marks a directly invocable skill, not a command that lists or manages skills. */
  source: 'GUI' | 'Extension' | 'Template' | 'Skill' | 'Agent';
  aliases?: readonly string[];
  allowDuringAgentExecution?: boolean;
  input?: {
    hint: string; required?: boolean; choices?: { name: string; description: string }[]; valueHint?: string;
    valueChoices?: Record<string, { name: string; description: string }[]>;
  };
}
export interface CommandCatalog {
  readonly revision: number;
  readonly commands: readonly SlashCommand[];
  /** Bound ports distinguish reconnection from an ordinary metadata refresh. */
  readonly ownerGeneration?: number;
}
export type SkillPreviewOutcome = 'completed' | 'cancelled' | 'failed' | 'unknown' | 'not-applied';
export interface CommandInvocation {
  readonly id: string;
  readonly text: string;
  /** Prepared inline images, only for invocable skills. */
  readonly images?: readonly ImageContent[];
  /** Return true if the inline preview owns an error; reports stay command output. */
  readonly onSkillOutcome?: (outcome: SkillPreviewOutcome, details?: string, connection?: boolean) => boolean;
}
/** Required session consumer port. Invocation settlement is not transport acknowledgement.
 * Operations are connection-local and publish through the ordinary view snapshot.
 */
export interface SessionCommands {
  /** Cached invocable metadata. Revisions track changes within this port's lifetime. */
  catalog(): CommandCatalog;
  validate(text: string): string | undefined;
  invoke(invocation: CommandInvocation): Promise<void>;
  readonly operations: readonly ConfigurationOperation[];
  cancel(key?: string): void;
}
export interface CommandChoice { id: string; label: string; detail?: string; }
export interface CommandInteraction {
  choice(title: string, choices: readonly CommandChoice[], signal: AbortSignal): Promise<string | undefined>;
  input(title: string, signal: AbortSignal): Promise<string | undefined>;
}
export function parseCommand(text: string): { name: string; input?: string } | undefined {
  const match = /^\/([^\s/]+)(?:[ \t]([\s\S]*))?$/.exec(text.trimStart());
  return match ? { name: match[1], ...(match[2] !== undefined ? { input: match[2] } : {}) } : undefined;
}
export function findCommand(commands: readonly SlashCommand[], name: string): SlashCommand | undefined {
  const key = name.toLowerCase();
  return commands.find(command => command.name.toLowerCase() === key)
    ?? commands.find(command => command.aliases?.some(alias => alias.toLowerCase() === key));
}
/** Browse canonical invocations from the same catalog the composer validates. */
export function invocableSkillCommands(catalog: CommandCatalog): SlashCommand[] {
  return catalog.commands.filter(command => command.source === 'Skill' && /^[^/\s\u0000-\u001f]+$/.test(command.name));
}
export function commandSuggestions(commands: readonly SlashCommand[]): SlashCommand[] {
  const result = [...commands], names = new Set(commands.map(command => command.name.toLowerCase()));
  for (const command of commands) for (const name of command.aliases ?? []) {
    if (names.has(name.toLowerCase())) continue;
    names.add(name.toLowerCase()); result.push({ ...command, name, description: `${command.description} (/${command.name})` });
  }
  return result;
}
const emptyCatalog: CommandCatalog = { revision: 0, commands: [] };

/** Cache revisions by metadata, not mutable controller identity. */
export function commandCatalog(read: () => readonly SlashCommand[]): () => CommandCatalog {
  let signature = '', source: readonly SlashCommand[] | undefined, snapshot = emptyCatalog;
  return () => {
    const commands = read(); if (commands === source) return snapshot;
    source = commands; const next = commands.length ? JSON.stringify(commands) : '[]';
    if (next !== signature) { signature = next; snapshot = { revision: snapshot.revision + 1, commands }; }
    return snapshot;
  };
}
/** Reconnect-safe facade. Each invocation captures exactly one concrete owner. */
export function bindSessionCommands(read: () => SessionCommands | undefined, available: () => boolean): SessionCommands {
  const unavailable = 'Connect this session before invoking commands. Your draft was kept.';
  // An idle metadata cache must not keep a retired session controller alive.
  let catalogOwner: WeakRef<SessionCommands> | undefined, ownerRevision: number | undefined, snapshot = emptyCatalog;
  return {
    catalog() {
      const owner = read(), catalog = owner?.catalog();
      // Concrete revisions can repeat after reconnect. Publish a port-local
      // revision without re-comparing metadata the concrete owner already cached.
      const replaced = owner ? owner !== catalogOwner?.deref() : !!catalogOwner;
      if (replaced || catalog?.revision !== ownerRevision) {
        if (replaced) catalogOwner = owner && new WeakRef(owner);
        ownerRevision = catalog?.revision;
        snapshot = {
          revision: snapshot.revision + 1, commands: catalog?.commands ?? emptyCatalog.commands,
          ownerGeneration: (snapshot.ownerGeneration ?? 0) + (replaced ? 1 : 0),
        };
      }
      return snapshot;
    },
    validate: text => { const owner = read(); return available() && owner ? owner.validate(text) : unavailable; },
    async invoke(invocation) {
      const owner = read();
      if (!available() || !owner) throw new Error(unavailable);
      const error = owner.validate(invocation.text); if (error) throw new Error(error);
      if (invocation.images?.length && findCommand(owner.catalog().commands, parseCommand(invocation.text)?.name ?? '')?.source !== 'Skill')
        throw new Error('Only invocable skills can be sent with images. Nothing was sent.');
      await owner.invoke(invocation);
    },
    get operations() { return read()?.operations ?? []; },
    cancel: key => read()?.cancel(key),
  };
}
export function unsupportedCommands(reason: string): SessionCommands {
  return { catalog: () => emptyCatalog, validate: () => reason,
    async invoke() { throw new Error(reason); }, operations: [], cancel() {} };
}
/** Only concrete adapters may classify ambiguous delivery or unsupported confirmation. */
export class CommandUncertain extends Error {}

interface CommandIntent {
  id: string; text: string; images?: readonly ImageContent[]; signal: AbortController; dispatched: boolean; resolve(): void;
  card: ConfigurationOperation; quiet: boolean; dismissed?: boolean; onSkillOutcome?: CommandInvocation['onSkillOutcome'];
}
/** FIFO intent mechanics extracted from Copilot; readiness remains integration-owned. */
export class SessionCommandQueue {
  operations: readonly ConfigurationOperation[] = [];
  private pending: CommandIntent[] = [];
  private active?: CommandIntent;
  private disposed = false;
  constructor(private ready: (text: string) => boolean,
    private run: (id: string, text: string, signal: AbortSignal, dispatched: () => void, images?: readonly ImageContent[]) => Promise<void | boolean>,
    private changed: () => void, private label = 'Harness') {}
  get occupied(): boolean { return !!this.active || this.pending.length > 0; }
  enqueue(id: string, text: string, settlementAnchor: string | null, options: { quiet?: boolean; images?: readonly ImageContent[]; onSkillOutcome?: CommandInvocation['onSkillOutcome'] } = {}): Promise<void> {
    if (this.disposed) return Promise.reject(new Error('The command connection ended. Nothing was invoked.'));
    return new Promise(resolve => {
      const card: ConfigurationOperation = { key: `command-intent:${crypto.randomUUID()}`, phase: 'queued', title: `${this.label} command`, text, settlementAnchor, cancellable: true };
      const intent: CommandIntent = { id, text, images: options.images, signal: new AbortController(), dispatched: false, resolve, card, quiet: options.quiet === true, onSkillOutcome: options.quiet ? options.onSkillOutcome : undefined };
      this.pending.push(intent);
      if (!intent.quiet) this.operations = [...this.operations, card];
      this.changed(); this.update();
    });
  }
  update(): void {
    if (this.disposed || this.active || !this.pending.length || !this.ready(this.pending[0].text)) return;
    const intent = this.pending.shift()!; this.active = intent;
    this.progress(intent, 'applying');
    void this.run(intent.id, intent.text, intent.signal.signal, () => {
      intent.dispatched = true; this.progress(intent, 'applying');
    }, intent.images).then(result => {
      if (!intent.signal.signal.aborted) {
        if (result === false && !intent.dispatched) { this.withdraw(intent); this.changed(); }
        else if (result === false) this.progress(intent, 'not-applied', 'The command interaction was cancelled. No further invocation was made; earlier command steps were not rolled back.');
        else this.progress(intent, 'completed');
      }
    }, error => {
      if (!intent.signal.signal.aborted) this.progress(intent, error instanceof CommandUncertain ? 'unknown' : 'failed', error instanceof Error ? error.message : String(error));
    }).finally(() => { this.active = undefined; intent.resolve(); this.changed(); this.update(); });
  }
  /** The adapter has projected the correlated user turn; no separate success card remains. */
  handoff(id: string): void {
    const intent = this.active;
    if (!intent || intent.id !== id || !intent.dispatched) return;
    this.remove(intent);
  }
  output(text: string, markdown = false): void {
    const intent = this.active; if (!intent || intent.dismissed || intent.signal.signal.aborted) return;
    intent.card = { ...intent.card, commandOutput: [...(intent.card.commandOutput ?? []), { text, markdown }] };
    this.showCard(intent);
    this.changed();
  }
  cancel(reason?: string, key?: string): void {
    if (reason) this.disposed = true;
    const pending = this.pending.filter(intent => !key || intent.card.key === key);
    this.pending = this.pending.filter(intent => !pending.includes(intent));
    for (const intent of pending) {
      intent.signal.abort();
      if (reason) this.progress(intent, 'not-applied', `${reason} This command was not dispatched.`, true);
      else this.withdraw(intent);
      intent.resolve();
    }
    if (this.active && (!key || this.active.card.key === key)) {
      const intent = this.active; intent.signal.abort();
      if (intent.dispatched) this.progress(intent, 'unknown', `${reason || 'The command interaction was cancelled.'} An invocation was dispatched; its effects were not rolled back or retried.`, !!reason);
      else if (reason) this.progress(intent, 'not-applied', `${reason} This command was not dispatched.`, true);
      else this.withdraw(intent);
    }
    this.changed();
  }
  private withdraw(intent: CommandIntent): void {
    if (!intent.dismissed) intent.onSkillOutcome?.('cancelled');
    this.remove(intent);
  }
  private remove(intent: CommandIntent): void {
    if (!intent.dismissed) this.operations = this.operations.filter(operation => operation.key !== intent.card.key);
    intent.dismissed = true;
  }
  private showCard(intent: CommandIntent): void {
    const { card } = intent;
    if (intent.dismissed || intent.quiet && (card.phase === 'queued' || card.phase === 'applying' || card.phase === 'completed' && !card.commandOutput?.length)) return;
    this.operations = this.operations.some(operation => operation.key === card.key)
      ? this.operations.map(operation => operation.key === card.key ? card : operation) : [...this.operations, card];
  }
  private progress(intent: CommandIntent, phase: ConfigurationOperation['phase'], details?: string, connection = false): void {
    intent.card = { ...intent.card, phase, cancellable: !intent.dispatched && (phase === 'queued' || phase === 'applying'),
      details: phase === 'failed' ? undefined : details, inlineError: phase === 'failed' ? details : undefined,
      ...(connection ? { cause: 'connection' as const } : {}) };
    const terminal = phase !== 'queued' && phase !== 'applying';
    const shownInline = !intent.dismissed && terminal && intent.onSkillOutcome?.(phase, details, connection);
    if (shownInline && phase !== 'completed') this.remove(intent);
    else this.showCard(intent);
    this.changed();
  }
}
