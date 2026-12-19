import { batch, createMemo, createRenderEffect, createRoot, createSignal, on, onCleanup } from 'solid-js';
import { installFontPicker, type InstalledFont } from './font-picker';
import { applyTypography, DEFAULT_TYPOGRAPHY, MAX_FONT_SIZE, MIN_FONT_SIZE, type Typography } from './typography';

export function installTypography(root: HTMLElement, host: {
  read(): Typography;
  save(values: Partial<Typography>): Promise<void>;
  reset(): Promise<void>;
  fonts(): Promise<InstalledFont[]>;
  report(cause: string, message?: string): void;
}, controls = false) {
  return createRoot(dispose => {
    const doc = root.ownerDocument, realm = doc.defaultView as Window & typeof globalThis;
    const controller = new realm.AbortController(), signal = controller.signal;
    const versions = new Map<keyof Typography, number>();
    const [saved, setSaved] = createSignal({ ...host.read() });
    const [preview, setPreview] = createSignal<Partial<Typography>>({});
    const current = createMemo(() => ({ ...saved(), ...preview() }));
    const endEdits: (() => void)[] = [];
    let disposed = false;
    const required = <T extends HTMLElement>(id: string) => doc.getElementById(id) as T;
    function reload() {
      if (!disposed) setSaved({ ...host.read() });
    }
    createRenderEffect(on(current, value => applyTypography(root, value)));
    function edit(values: Partial<Typography>, reset = false) {
      const fields = Object.keys(values) as (keyof Typography)[];
      const savedVersions = new Map(fields.map(key => [key, (versions.get(key) ?? 0) + 1]));
      for (const [key, version] of savedVersions) versions.set(key, version);
      setPreview(before => ({ ...before, ...values }));
      const cause = reset ? 'reset' : fields.join(',');
      void (reset ? host.reset() : host.save(values)).then(() => {
        if (!disposed && fields.every(key => versions.get(key) === savedVersions.get(key))) host.report(cause);
      }).catch(error => {
        if (!disposed) host.report(cause, `Could not save typography: ${String(error)}`);
      }).finally(() => {
        if (disposed) return;
        batch(() => {
          reload();
          setPreview(before => {
            const next = { ...before };
            for (const key of fields) if (versions.get(key) === savedVersions.get(key)) delete next[key];
            return next;
          });
        });
      });
    }
    const picker = controls ? installFontPicker(doc, { fonts: host.fonts, report: message => host.report('fonts', message) }) : undefined;
    if (controls) {
      for (const kind of ['conversation', 'monospace'] as const) {
        const fontKey = `${kind}Font` as const, sizeKey = `${kind}Size` as const;
        const button = required<HTMLButtonElement>(`${kind}-font`);
        const family = createMemo(() => current()[fontKey] || 'System default');
        createRenderEffect(() => {
          required(`${kind}-font-current`).textContent = family();
          button.title = family();
        });
        button.addEventListener('click', () => picker!.open({
          monospace: kind === 'monospace', current: current()[fontKey], opener: button,
          select: family => edit({ [fontKey]: family }),
        }), { signal });
        const input = required<HTMLInputElement>(`${kind}-font-size`);
        const [editing, setEditing] = createSignal(false);
        endEdits.push(() => setEditing(false));
        const size = createMemo(() => current()[sizeKey]);
        createRenderEffect(() => {
          if (!editing() && input.value !== String(size())) input.value = String(size());
        });
        createRenderEffect(() => {
          required<HTMLButtonElement>(`${kind}-font-smaller`).disabled = size() <= MIN_FONT_SIZE;
          required<HTMLButtonElement>(`${kind}-font-larger`).disabled = size() >= MAX_FONT_SIZE;
        });
        input.setAttribute('aria-label', `${kind === 'conversation' ? 'Conversation' : 'Monospace'} font size in pixels`);
        input.addEventListener('input', () => {
          setEditing(true);
          if (input.validity.valid && Number.isInteger(input.valueAsNumber)) {
            setPreview(before => ({ ...before, [sizeKey]: input.valueAsNumber }));
            versions.set(sizeKey, (versions.get(sizeKey) ?? 0) + 1);
          }
        }, { signal });
        input.addEventListener('change', () => {
          const value = input.valueAsNumber;
          if (!input.validity.valid || !Number.isInteger(input.valueAsNumber)) {
            batch(() => {
              setPreview(before => { const next = { ...before }; delete next[sizeKey]; return next; });
              setEditing(false);
            });
            // A native change can arrive without an input event (invalid paste/step).
            input.value = String(size());
            host.report(sizeKey, `Font size must be a whole number from ${MIN_FONT_SIZE} to ${MAX_FONT_SIZE} pixels.`);
            return;
          }
          batch(() => { setEditing(false); edit({ [sizeKey]: value }); });
        }, { signal });
        for (const [suffix, delta] of [['smaller', -1], ['larger', 1]] as const) {
          required(`${kind}-font-${suffix}`).addEventListener('click', () => {
            setEditing(false);
            edit({ [sizeKey]: Math.min(MAX_FONT_SIZE, Math.max(MIN_FONT_SIZE, current()[sizeKey] + delta)) });
          }, { signal });
        }
      }
      required('typography-reset').addEventListener('click', () => {
        batch(() => { endEdits.forEach(end => end()); edit({ ...DEFAULT_TYPOGRAPHY }, true); });
      }, { signal });
    }
    onCleanup(() => { disposed = true; controller.abort(); picker?.dispose(); });
    return { reload, dispose };
  });
}
