import { batch, createMemo, createRenderEffect, createRoot, createSignal } from 'solid-js';
import type { ActivityPresentation } from "./activity-state";

export interface MainActivityDom {
  spinner: HTMLSpanElement;
  text: HTMLSpanElement;
}

export interface SubagentActivityDom {
  root: HTMLElement;
  spinner: HTMLSpanElement;
  text: HTMLSpanElement;
}

// Local-only graphs follow their weakly keyed DOM handles, not the caller's owner.
const mainUpdates = new WeakMap<MainActivityDom, (presentation: ActivityPresentation) => void>();
const subagentUpdates = new WeakMap<SubagentActivityDom, (subagents: string | undefined) => void>();

/** Build this once: replacing a CSS-animated spinner on every stream update restarts it. */
export function createMainActivityDom(root: HTMLElement): MainActivityDom {
  const spinner = root.ownerDocument.createElement("span");
  spinner.className = "activity-spinner";
  spinner.setAttribute("aria-hidden", "true");
  const text = root.ownerDocument.createElement("span");
  text.className = "main-activity-text";
  root.prepend(spinner, text);
  return { spinner, text };
}

/** The recognized subagent count owns a separate, stable spinner beside its status text. */
export function createSubagentActivityDom(root: HTMLElement): SubagentActivityDom {
  const spinner = root.ownerDocument.createElement("span");
  spinner.className = "activity-spinner";
  spinner.setAttribute("aria-hidden", "true");
  const text = root.ownerDocument.createElement("span");
  text.className = "subagent-activity-text";
  root.replaceChildren(spinner, text);
  return { root, spinner, text };
}

export function renderMainActivity(dom: MainActivityDom, presentation: ActivityPresentation): void {
  const update = mainUpdates.get(dom);
  if (update) update(presentation);
  else mainUpdates.set(dom, createRoot(_dispose => {
    const [busy, setBusy] = createSignal(presentation.busy);
    const [label, setLabel] = createSignal(presentation.text);
    createRenderEffect(() => { dom.spinner.hidden = !busy(); });
    createRenderEffect(() => { dom.text.textContent = label(); });
    return (next: ActivityPresentation) => batch(() => { setBusy(next.busy); setLabel(next.text); });
  }, null));
}

export function renderSubagentActivity(dom: SubagentActivityDom, subagents: string | undefined): void {
  const update = subagentUpdates.get(dom);
  if (update) update(subagents);
  else subagentUpdates.set(dom, createRoot(_dispose => {
    const [label, setLabel] = createSignal(subagents);
    const visible = createMemo(() => !!label());
    createRenderEffect(() => { dom.root.hidden = !visible(); });
    createRenderEffect(() => { dom.text.textContent = label() || ''; });
    return setLabel;
  }, null));
}
