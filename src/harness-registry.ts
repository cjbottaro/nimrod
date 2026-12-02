import { savedDraftScope } from './draft-scope';
import { MERMAID_DISPLAY_INSTRUCTIONS } from './display-guidance';
import { registerCardRenderer } from './card-renderers';
import { registerHarnessAction } from './keybindings';
import type { HarnessProjectHost, HarnessSessionHost } from './harness-host';
import type { HarnessProject, HarnessProjectAction, HarnessRegistration, HarnessSession, SessionRequest } from './harness-contract';
import type { SavedSessionIdentity } from './session-lifecycle';

/** A registration's factory return is contextually checked all the way to every required port. */
export function defineHarness<T extends HarnessRegistration>(registration: T): T { return registration; }

export function registerHarnessMetadata(registrations: readonly HarnessRegistration[]): void {
  const ids = new Set<string>();
  for (const registration of registrations) {
    if (ids.has(registration.id)) throw new Error(`Duplicate harness registration: ${registration.id}`);
    ids.add(registration.id);
  }
  for (const registration of registrations) {
    savedDraftScope(registration.id, 'registration');
    registerCardRenderer(registration.id, registration.cards);
    for (const action of registration.actions) registerHarnessAction({ ...action, defaults: [] });
  }
}

export class HarnessRegistry {
  readonly projects: readonly HarnessProject[];
  constructor(registrations: readonly HarnessRegistration[], private readonly host: HarnessProjectHost, readonly primaryId: string, private readonly nativeInitializers: readonly (() => Promise<void>)[] = []) {
    registerHarnessMetadata(registrations);
    const ids = new Set<string>();
    this.projects = registrations.map(registration => {
      if (ids.has(registration.id)) throw new Error(`Duplicate harness registration: ${registration.id}`);
      ids.add(registration.id);
      if (!registration.creation.modes.includes(registration.creation.defaultMode)) throw new Error(`Harness creation default is unsupported: ${registration.id}`);
      const project = registration.create(host);
      if (project.id !== registration.id) throw new Error(`Harness factory changed registration identity: ${registration.id}`);
      if (project.creation !== registration.creation) throw new Error(`Harness factory changed creation capabilities: ${registration.id}`);
      return project;
    });
    this.get(primaryId);
  }
  get(id: string): HarnessProject {
    const project = this.projects.find(project => project.id === id);
    if (!project) throw new Error(`Harness is not registered: ${id}`);
    return project;
  }
  projectActions(): readonly HarnessProjectAction[] {
    const ids = new Set<string>();
    const actions = this.projects.filter(project => project.availability.available()).flatMap(project => project.actions.current());
    for (const action of actions) {
      if (ids.has(action.id)) throw new Error(`Ambiguous harness project action: ${action.id}`);
      ids.add(action.id);
      registerHarnessAction({ ...action, context: 'project', defaults: [] });
    }
    return actions;
  }
  forReference(reference: SavedSessionIdentity): HarnessProject {
    const matches = this.projects.filter(project => project.saved.accepts(reference));
    if (matches.length !== 1) throw new Error(matches.length ? 'Saved identity has multiple harness owners' : 'Saved identity has no registered harness');
    return matches[0];
  }
  assertIdentity(project: HarnessProject, session: HarnessSession): void {
    const { identity, key, draftScope } = session.lifecycle;
    if (!identity) {
      if (key !== undefined || draftScope !== undefined) throw new Error('An integration published persistence keys without a layout identity');
      return;
    }
    if (!project.saved.accepts(identity) || project.saved.key(identity) !== key || project.saved.draftScope(identity) !== draftScope)
      throw new Error('Integration identity, project key and draft scope disagree');
  }
  create(project: HarnessProject, host: HarnessSessionHost, request: SessionRequest): HarnessSession {
    if (!this.projects.includes(project)) throw new Error('Harness project is not registered');
    if (request.mode === 'resume') {
      if (!project.saved.accepts(request.reference)) throw new Error('Saved identity belongs to another harness');
    } else {
      if (!project.creation.modes.includes(request.mode)) throw new Error(`${project.label} does not support ${request.mode} sessions`);
      if (request.initialName !== undefined) {
        if (!project.creation.named) throw new Error(`${project.label} does not support initial naming`);
        request = { ...request, initialName: project.creation.validateName(request.initialName) };
      }
    }
    const supportsGuidance = project.displayGuidance === 'new-and-resumed-session-instructions'
      || (request.mode !== 'resume' && project.displayGuidance === 'new-session-instructions');
    const displayInstructions = supportsGuidance ? MERMAID_DISPLAY_INSTRUCTIONS : undefined;
    const session = project.create(host, request, displayInstructions);
    this.assertIdentity(project, session);
    return {
      get lifecycle() { return session.lifecycle; },
      get retention() { return session.retention; },
      get conversation() { return session.conversation; },
      get presentation() { return session.presentation; },
      get configuration() { return session.configuration; },
      get reload() { return session.reload; },
      get naming() { return session.naming; },
      get commands() { return session.commands; },
      get mcp() { return session.mcp; },
      get deletion() { return session.deletion; },
      get close() { return session.close; },
      get drafts() { return session.drafts; },
      get interactions() { return session.interactions; },
      get references() { return session.references; },
      actions: {
        current() {
          const actions = session.actions.current();
          for (const action of actions) registerHarnessAction({ ...action, context: 'session', defaults: [] });
          return actions;
        },
        control: id => session.actions.control(id),
      },
    };
  }
  async initialize(): Promise<void> {
    await Promise.all(this.projects.map(project => project.availability.discover().catch(error => {
      this.host.notice({ id: `harness-discovery:${project.id}`, operation: `Find ${project.label} runtime`, message: String(error) });
    })));
    for (const initialize of this.nativeInitializers) void Promise.resolve().then(initialize).catch(error => this.host.notice({ id: 'native-initialization', operation: 'Initialize native owners', message: String(error) }));
    // Preserve the primary/native host's blocking boot contract. Other owners
    // report source-local failures themselves and do not gate the application.
    for (const project of this.projects.filter(project => project.initialization.blocking)) await project.initialization.run();
    for (const project of this.projects.filter(project => !project.initialization.blocking)) void Promise.resolve().then(() => project.initialization.run()).catch(error => this.host.notice({ id: `harness-init:${project.id}`, operation: `Initialize ${project.label}`, message: String(error) }));
  }
  dispose(): void { for (const project of this.projects) project.dispose(); }
}
