import { createRenderEffect, createSignal, onCleanup, type Accessor } from 'solid-js';

export type SettingsFile = 'project-settings' | 'global-settings' | 'state';

interface ProjectSource {
  id: string;
  overridden: Accessor<boolean>;
  remove(): Promise<boolean>;
}

/** Bind the installed shell, without replacing panels, controls or disclosures. */
export function mountSettingsPresentation(page: HTMLDialogElement, global: boolean, model: {
  projectPath: Accessor<string | undefined>;
  paths: Accessor<{ settings: string; state: string }>;
  copyStatus: Accessor<string>;
  copyPath(file: SettingsFile): void;
  openGlobal(): void;
  provenance: readonly ProjectSource[];
}) {
  const doc = page.ownerDocument;
  const get = <T extends HTMLElement = HTMLElement>(id: string) => doc.getElementById(id) as T;
  const events = new doc.defaultView!.AbortController();
  const { signal } = events;
  onCleanup(() => events.abort());

  if (!global) {
    for (const id of ['settings-category-notifications', 'settings-category-performance', 'settings-category-diagnostics', 'settings-category-keybindings',
      'settings-translucency', 'settings-zoom', 'settings-typography', 'settings-project-startup', 'settings-send-auto-follow', 'settings-modal-animation',
      'theme-library-actions', 'theme-hint']) get(id).hidden = true;
    for (const id of ['pi-path', 'node-path', 'copilot-path', 'codex-path', 'claude-path']) {
      const field = get<HTMLInputElement>(id);
      field.required = false;
      field.setAttribute('aria-describedby', 'runtime-inheritance-hint');
    }
  } else {
    const back = get('settings-back');
    back.textContent = 'Close'; back.title = 'Close · Escape';
    const capture = get('performance-capture');
    capture.hidden = true;
    capture.nextElementSibling!.textContent = 'Capture a project window through its command palette → Capture performance report.';
  }
  for (const id of ['settings-category-extensions', 'settings-project-inheritance', 'settings-project-file',
    'settings-global-link', 'runtime-inheritance-hint']) get(id).hidden = global;
  for (const id of ['card-plugin-status', 'settings-state-file']) get(id).hidden = !global;

  const title = get('settings-title'), scope = get('settings-scope-description');
  scope.textContent = global ? 'Global defaults for all projects. Project overrides take precedence.'
    : 'Changes here apply only to this project directory and override Global Settings.';
  createRenderEffect(() => {
    const path = model.projectPath() ?? '';
    const directory = path.replace(/[\\/]\.nimrod[\\/]settings\.json$/, '');
    title.textContent = global ? 'Settings' : 'Project settings' + (directory ? ' — ' + directory.split(/[\\/]/).pop() : '');
    title.title = directory || 'Global Settings';
    scope.title = directory;
    get('project-settings-file-path').title = get('copy-project-settings-path').title = path;
  });
  createRenderEffect(() => {
    const { settings, state } = model.paths();
    get('settings-file-path').textContent = settings;
    get('state-file-path').textContent = state;
  });
  createRenderEffect(() => { get('settings-file-copy-status').textContent = model.copyStatus(); });
  for (const file of ['project-settings', 'global-settings', 'state'] as const) {
    get(`copy-${file}-path`).addEventListener('click', () => model.copyPath(file), { signal });
  }
  get('settings-global-link').addEventListener('click', model.openGlobal, { signal });
  for (const source of model.provenance) mountProjectSource(page, get(source.id), source, signal);
}

function mountProjectSource(page: HTMLDialogElement, control: HTMLElement, props: ProjectSource, signal: AbortSignal) {
  const doc = page.ownerDocument;
  const row = control.closest<HTMLElement>('.settings-row')!;
  const field = row.querySelector('.settings-field')!;
  const label = row.querySelector(`label[for="${props.id}"]`)?.textContent ?? props.id;
  const sourceId = props.id + '-source';
  const description = control.getAttribute('aria-describedby');
  control.setAttribute('aria-describedby', description ? `${description} ${sourceId}` : sourceId);
  row.classList.add('settings-column-row', 'settings-provenance-row');
  const [resetting, setResetting] = createSignal(false);
  const source = <div class="settings-source"><span id={sourceId} data-source={props.overridden() ? 'project' : 'inherited'}>
    {props.overridden() ? 'Project override' : 'Inherited'}
  </span></div> as HTMLDivElement;
  const remove = async () => {
    if (signal.aborted || resetting()) return;
    const restoreFocus = doc.activeElement === reset;
    setResetting(true);
    try {
      if (!await props.remove() || signal.aborted || !restoreFocus || !page.open) return;
      const nested = [...doc.querySelectorAll('dialog[open], #dialog.open')].some(dialog => dialog !== page);
      if (!nested && !row.closest<HTMLElement>('.settings-panel')?.hidden && (doc.activeElement === reset || doc.activeElement === doc.body)) {
        control.focus({ preventScroll: true });
      }
    } finally { if (!signal.aborted) setResetting(false); }
  };
  const reset = <button id={props.id + '-reset'} type="button" class="settings-reset secondary utility-button"
    aria-label={'Remove override for ' + label} hidden={!props.overridden()} disabled={resetting()} on:click={() => { void remove(); }}>Remove override</button> as HTMLButtonElement;
  const actions = row.querySelector<HTMLElement>('.settings-control-actions');
  const slot = actions ?? <div class="settings-control-actions"/> as HTMLDivElement;
  slot.append(reset);
  field.after(source, slot);
  onCleanup(() => {
    source.remove(); reset.remove();
    if (!actions) slot.remove();
    if (description === null) control.removeAttribute('aria-describedby');
    else control.setAttribute('aria-describedby', description);
  });
}
