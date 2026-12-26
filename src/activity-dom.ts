export interface MainActivityDom {
  spinner: HTMLSpanElement;
  text: HTMLSpanElement;
}

export interface BackgroundActivityDom {
  root: HTMLElement;
  spinner: HTMLSpanElement;
  text: HTMLSpanElement;
}

/** Build this once: replacing a CSS-animated spinner on every stream update restarts it. */
export function createMainActivityDom(root: HTMLElement): MainActivityDom {
  const spinner = root.ownerDocument.createElement("span");
  spinner.className = "activity-spinner";
  spinner.setAttribute("aria-hidden", "true");
  const text = root.ownerDocument.createElement("span");
  text.className = "main-activity-text";
  const foreground = root.ownerDocument.createElement("span");
  foreground.className = "foreground-activity";
  foreground.append(spinner, text);
  root.prepend(foreground);
  return { spinner, text };
}

/** Background activity owns a separate, stable spinner beside its status text. */
export function createBackgroundActivityDom(root: HTMLElement): BackgroundActivityDom {
  const spinner = root.ownerDocument.createElement("span");
  spinner.className = "activity-spinner";
  spinner.setAttribute("aria-hidden", "true");
  const text = root.ownerDocument.createElement("span");
  text.className = "subagent-activity-text";
  root.replaceChildren(spinner, text);
  return { root, spinner, text };
}

export function renderMainActivity(dom: MainActivityDom, presentation: { busy: boolean; text: string }): void {
  if (dom.spinner.hidden === presentation.busy) dom.spinner.hidden = !presentation.busy;
  if (dom.text.textContent !== presentation.text) dom.text.textContent = presentation.text;
}

export function renderBackgroundActivity(dom: BackgroundActivityDom, backgroundActivity: string | undefined): void {
  const hidden = !backgroundActivity;
  const text = backgroundActivity || '';
  if (dom.root.hidden !== hidden) dom.root.hidden = hidden;
  if (dom.text.textContent !== text) dom.text.textContent = text;
}
