import { cardSnapshot } from './transcript-card-stats';
import { transcriptStats } from './transcript-window';
import type { HarnessSession, SessionPresentation } from './harness-contract';

/** Mounted presentation only: navigation selection and connection policy stay in the shell. */
export interface PresentedSession {
  title: string;
  root: HTMLElement;
  row: HTMLElement;
  focus?: HTMLElement;
  closing: boolean;
  reloading: boolean;
  deleting: boolean;
  view: { setActive(active: boolean): void };
  notices: { setActive(active: boolean): void };
  integration: Pick<HarnessSession, 'interactions' | 'presentation'>;
}

interface Identity { present: boolean; title: string; badge: string; badgeTitle: string; harness: string }

interface SessionPresenterOptions<T> {
  sessions(): readonly T[];
  conversation: HTMLElement;
  alternateVisible?(): boolean;
  identityChanged(identity: Identity): void;
  emptyFocus(): HTMLElement;
  switched(): void;
  controlsChanged(): void;
}

/** Sole owner of the presented pointer and its dependent shell/view DOM. */
export class SessionPresenter<T extends PresentedSession> {
  #current: T | undefined;
  #identity?: Identity;
  readonly #parked = new WeakMap<T, { viewport: HTMLElement; slot: Comment }>();

  /** Suspend with live geometry first. Keep the ARIA target and controls in place. */
  park(session: T): void {
    session.view.setActive(false);
    session.root.hidden = true;
    session.root.inert = true;
    const viewport = session.root.querySelector<HTMLElement>('[data-pi-id="transcript-viewport"]');
    if (viewport) {
      const slot = session.root.ownerDocument.createComment('parked transcript');
      this.#parked.set(session, { viewport, slot });
      viewport.replaceWith(slot);
    }
  }

  /** Explicit capture only; never walk transcript trees on navigation or modal paths. */
  domSnapshot() {
    const sessions = this.options.sessions();
    return {
      attachedElements: this.options.conversation.ownerDocument.getElementsByTagName('*').length,
      sessionCount: sessions.length,
      sessions: sessions.slice(0, 1024).map(session => {
        const parked = this.#parked.get(session);
        const viewport = parked?.viewport ?? session.root.querySelector<HTMLElement>('[data-pi-id="transcript-viewport"]');
        const turns = viewport && transcriptStats.get(viewport);
        const cards = viewport && cardSnapshot(viewport);
        return { ...(turns ? { turns } : {}), ...(cards ? { cards } : {}), attachedElements: 1 + session.root.getElementsByTagName('*').length,
          parkedElements: parked ? 1 + parked.viewport.getElementsByTagName('*').length : 0 };
      }),
    };
  }
  constructor(private readonly options: SessionPresenterOptions<T>) {}
  get current(): T | undefined { return this.#current; }

  show(session: T | undefined, focus = false): void {
    const { conversation } = this.options;
    const changed = this.#current !== session;
    if (changed) {
      const previous = this.#current;
      if (previous) {
        previous.integration.interactions.setActive(false);
        const document = conversation.ownerDocument, focused = document.activeElement;
        if (focused instanceof document.defaultView!.HTMLElement && previous.root.contains(focused)) {
          previous.focus = focused;
          if (!session && !document.querySelector('dialog[open]')) this.options.emptyFocus().focus({ preventScroll: true });
        }
        previous.notices.setActive(false);
        this.park(previous);
        previous.row.setAttribute('aria-current', 'false');
      }
      this.#current = session;
      conversation.hidden = !session && !this.options.alternateVisible?.();
      if (session) {
        const parked = this.#parked.get(session);
        if (parked) {
          parked.slot.replaceWith(parked.viewport);
          this.#parked.delete(session);
        }
        session.root.hidden = false;
        session.view.setActive(true);
        session.notices.setActive(true);
      }
      this.options.switched();
    }
    // Reconcile even an unchanged/empty presentation; no caller patches these separately.
    conversation.hidden = !session && !this.options.alternateVisible?.();
    for (const item of this.options.sessions()) this.refreshRow(item);
    this.refreshIdentity();
    // Reveal/catch up and clear inactive inert state before a pending picker
    // captures the navigation focus target; existing dialogs retain priority.
    const document = conversation.ownerDocument;
    if (focus && session && !document.querySelector('dialog[open]')) {
      const saved = session.focus;
      const usable = saved?.isConnected && session.root.contains(saved) && !saved.closest('[hidden],[inert],:disabled');
      (usable ? saved : session.root.querySelector<HTMLElement>('[data-pi-id="prompt"]'))?.focus({ preventScroll: true });
    }
    if (changed && session) session.integration.interactions.setActive(true);
  }

  /** Lifecycle/content updates don't constitute selection or reactivate mounted views. */
  refresh(session: T, projection?: SessionPresentation): void {
    this.refreshRow(session);
    if (session === this.#current) this.refreshIdentity(projection);
  }

  /** Deactivate before disposal, without choosing a replacement or changing navigation. */
  remove(session: T): void {
    if (session === this.#current) this.show(undefined);
  }

  private refreshRow(session: T): void {
    const selected = session === this.#current;
    const inert = session.closing || session.reloading || session.deleting || !selected;
    if (session.root.inert !== inert) session.root.inert = inert;
    if (session.row.getAttribute('aria-current') !== String(selected)) session.row.setAttribute('aria-current', String(selected));
  }

  private refreshIdentity(projection = this.#current?.integration.presentation.snapshot()): void {
    const present = !!this.#current, title = this.#current?.title ?? '';
    const badge = projection?.badge ?? '', badgeTitle = projection?.badgeTitle ?? '', harness = projection?.harnessLabel ?? '';
    const previous = this.#identity;
    if (!previous || previous.present !== present || previous.title !== title || previous.badge !== badge
      || previous.badgeTitle !== badgeTitle || previous.harness !== harness) {
      this.#identity = { present, title, badge, badgeTitle, harness };
      this.options.identityChanged(this.#identity);
    }
    // Reload/delete eligibility can change independently of the identity.
    this.options.controlsChanged();
  }
}
