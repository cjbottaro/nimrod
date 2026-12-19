import { createMemo, createRenderEffect, createSignal, For, onCleanup, Show } from 'solid-js';
import { render } from 'solid-js/web';
import type { Discovery } from './extension-activation';

type Manifest = Discovery['manifest'];
type Field = NonNullable<Manifest['settings']>[number];

export interface ExtensionSettingsSection {
  manifest: Manifest;
  trusted: boolean;
  status: string;
  blocked: boolean;
  values: Record<string, string>;
  toggle(): void;
  configure(field: string, value: string): Promise<void>;
  feedback(id: string, error?: unknown): void;
}

function ExtensionField(props: { id: string; field: Field; doc: Document; section: ExtensionSettingsSection }) {
  const { id, field, doc } = props; // The field schema is fixed for this manifest fingerprint.
  const hint = id + '-hint';
  const saved = createMemo(() => props.section.values[field.id] ?? '');
  const input = (field.choices?.length
    ? <select id={id} aria-describedby={hint}>{field.choices.map(choice => <option value={choice}>{choice}</option>)}</select>
    : <input id={id} aria-describedby={hint} maxLength={1024} spellcheck={false}/>) as HTMLInputElement | HTMLSelectElement;
  if (!field.choices?.length) input.onkeydown = event => {
    if (event.key === 'Enter' && !event.isComposing) { event.preventDefault(); input.blur(); }
  };
  // Don't bind value in JSX: the native field owns selection and composition.
  createRenderEffect(() => {
    const value = saved();
    if (doc.activeElement !== input && input.value !== value) input.value = value;
  });
  input.onchange = () => {
    const target = props.section;
    const notify = (error?: unknown) => target.feedback(id, error);
    void target.configure(field.id, input.value).then(() => notify(), notify);
  };
  onCleanup(() => { input.onchange = input.onkeydown = null; });
  return <div class="settings-row">
    <label for={id}>{field.label}</label><div class="settings-field">{input}</div>
    <p class="settings-hint settings-row-note" id={hint}>{field.description}</p>
  </div>;
}

function ExtensionSection(props: { section: ExtensionSettingsSection; doc: Document }) {
  const { manifest } = props.section;
  let retired = false;
  onCleanup(() => { retired = true; });
  return <section>
    <h3>{manifest.name}</h3><p class="settings-hint">{props.section.status}</p>
    <button type="button" disabled={props.section.blocked} on:click={() => { if (!retired) props.section.toggle(); }}>
      {props.section.trusted ? 'Disable extension' : 'Enable extension…'}
    </button>
    <div class="settings-group">
      {manifest.settings?.map(field => <ExtensionField
        id={`project-extension-setting-${manifest.id}:${field.id}`} field={field} doc={props.doc} section={props.section}/>)}
    </div>
  </section>;
}

interface Inventory {
  sections: ReadonlyMap<string, ExtensionSettingsSection>;
  loading: boolean;
}

export function mountExtensionSettingsList(container: HTMLElement, initial: Inventory) {
  const [inventory, update] = createSignal(initial);
  container.replaceChildren();
  const dispose = render(() => {
    const keys = createMemo(() => [...inventory().sections.keys()]);
    return <Show when={keys().length} fallback={inventory().loading ? 'Discovering extensions…' : 'No project extension found.'}>
      <For each={keys()}>{key => {
        // For owns the section until its slot/fingerprint leaves; a retiring
        // row can still read its final snapshot during that reconciliation.
        const section = createMemo<ExtensionSettingsSection>(previous => inventory().sections.get(key) ?? previous, inventory().sections.get(key)!);
        return <ExtensionSection doc={container.ownerDocument} section={section()}/>;
      }}</For>
    </Show>;
  }, container, undefined, { owner: null });
  return { update, dispose };
}
