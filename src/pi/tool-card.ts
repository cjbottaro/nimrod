import { batch, createMemo, createRoot, createSignal, onCleanup, untrack } from 'solid-js';
import { selectHarnessCard } from '../card-renderers';
import { type CardRenderer } from './card-renderer';
import { rememberPosition, revealOutput } from './card-inspection';
import { observedToolImage } from '../tool-image-source';
import { DomCardController, presentationPlugin, type DomCardRenderer, type CardDomHost } from './dom-card-renderer';
import { associateOutputViewport, bindCardValue, createCardSummary, createCardSummaryRow, setCardSummaryLabel, updateCardIndicator } from './card-shell';
import { renderLiteralOutput } from './literal-output';
import { sectionOutputSource } from './output-source';
import { rawToolPresentation } from './tool-presentation';
export { toolInputPreview } from './tool-presentation';
export { TOOL_AUTO_DISCLOSURE_MS, createToolDetails, setToolDetailsAutoOpen, captureStreamingOutput, restoreStreamingOutput } from './card-shell';
export type { ToolOutputScrollState } from './card-shell';

import type { ToolCardData as ToolCardBlock } from '../card-plugin-api';
export type { ToolCardData as ToolCardBlock } from '../card-plugin-api';
export type ToolCardRenderer = DomCardRenderer<ToolCardBlock> | CardRenderer<ToolCardBlock>;
const instances = new WeakMap<HTMLDetailsElement, ReturnType<typeof mountToolCard>>();

export function disposeToolCard(details: HTMLDetailsElement): void {
  instances.get(details)?.dispose();
  instances.delete(details);
}
export function toolCardIsBusy(block: ToolCardBlock): boolean {
  const status = toolStatus(block); return status === 'running' || status === 'thinking';
}
export function renderToolCard(document: Document, block: ToolCardBlock, details: HTMLDetailsElement,
  renderer: ToolCardRenderer = selectHarnessCard(block), report?: (error: unknown) => void, host: CardDomHost = {}): HTMLDetailsElement {
  disposeToolCard(details);
  instances.set(details, mountToolCard(document, details, renderer, { ...host, report: report ?? host.report }));
  updateToolCard(document, details, block);
  return details;
}
export function updateToolCard(_document: Document, details: HTMLDetailsElement, block: ToolCardBlock): void {
  instances.get(details)?.update(block);
}

function mountToolCard(document: Document, details: HTMLDetailsElement, renderer: ToolCardRenderer, host: CardDomHost) {
  return createRoot(dispose => {
    details.classList.add('tool-card');
    const { summary, row, content } = createCardSummaryRow(document);
    const body = document.createElement('div'); body.className = 'card-plugin-body';
    details.append(summary, body);
    const [block, setBlock] = createSignal<ToolCardBlock>({}, { equals: false });
    const status = createMemo(() => toolStatus(block()));
    const name = createMemo(() => string(block().title) || string(block().name) || 'tool');
    const busy = createMemo(() => status() === 'running' || status() === 'thinking');
    const showIndicator = bindCardValue(status, value => updateCardIndicator(row, value));
    let phase: HTMLElement | undefined;
    const showInterruption = bindCardValue(() => status() === 'stopped', stopped => {
      if (!stopped) { phase?.remove(); return; }
      if (!phase) {
        phase = document.createElement('div'); phase.className = 'tool-phase';
        phase.textContent = 'Execution was interrupted before completion was reported.';
      }
      summary.after(phase);
    });

    const [inputField, setInputField] = createSignal<string>();
    const [inputLabel, setInputLabel] = createSignal<string>();
    const args = createMemo(() => block().arguments);
    const [readInputs, setReadInputs] = createSignal(!host.lazy);
    const memory = (create = false) => details.dataset.detailKey ? host.inspection?.(details.dataset.detailKey, create) : undefined;
    let disposed = false;
    const refreshInput = () => { if (!disposed && details.open) { syncInput(); host.afterChange?.(); } };
    const refreshRecovery = () => { if (!disposed && details.open) { syncRawRecovery(); host.afterChange?.(); } };
    const onInput = () => {
      const saved = memory(true);
      if (saved) saved.input = input?.open;
      if (host.disclose) host.disclose(refreshInput, 'raw-disclosure'); else refreshInput();
    };
    const onRecovery = () => {
      const saved = memory(true);
      if (saved) saved.recovery = recovery?.open;
      if (host.disclose) host.disclose(refreshRecovery, 'raw-disclosure'); else refreshRecovery();
    };
    onCleanup(() => {
      disposed = true;
      input?.removeEventListener('toggle', onInput);
      recovery?.removeEventListener('toggle', onRecovery);
    });
    let input: HTMLDetailsElement | undefined;
    let inputSummary: HTMLElement | undefined;
    let inputOutput: HTMLElement | undefined;
    // Output-only publications must not reserialize unchanged arguments.
    const inputValue = createMemo(() => {
      const value = args(), field = inputField(), requestedLabel = inputLabel();
      if (value === undefined || value === '') return undefined;
      const record = value && typeof value === 'object' ? value as Record<string, unknown> : undefined;
      const source = field && record && Object.keys(record).length === 1 && Object.hasOwn(record, field) && typeof record[field] === 'string'
        ? record[field] as string : undefined;
      return { label: source === undefined ? 'Raw inputs' : requestedLabel || 'Raw inputs', text: readInputs() ? source ?? stringify(value) : undefined };
    });
    const showInput = bindCardValue(inputValue, value => {
      if (!value) { input?.removeEventListener('toggle', onInput); input?.remove(); input = undefined; inputSummary = inputOutput = undefined; return; }
      if (!input) {
        input = document.createElement('details'); input.className = 'tool-raw-inputs';
        inputSummary = createCardSummary(document);
        input.append(inputSummary);
        if (memory()?.input) input.open = true;
        if (host.lazy) input.addEventListener('toggle', onInput);
        body.before(input);
      }
      setCardSummaryLabel(inputSummary!, value.label);
      if (value.text === undefined) { inputOutput?.remove(); inputOutput = undefined; return; }
      if (!inputOutput) { inputOutput = document.createElement('pre'); input.append(inputOutput); }
      if (inputOutput.textContent !== value.text) inputOutput.textContent = value.text;
    });
    function syncInput() {
      batch(() => {
        setReadInputs(!host.lazy || details.open && (input?.open ?? !!memory()?.input));
        setInputField(body.dataset.inputField);
        setInputLabel(body.dataset.inputLabel);
        showInput();
      });
    }

    let recovery: HTMLDetailsElement | undefined;
    const rawOutputs = new Map<string, { section: HTMLElement; output: HTMLElement }>();
    const plugin = 'apiVersion' in renderer ? renderer : presentationPlugin(renderer);
    const controller = new DomCardController(plugin, content, body, rawToolPresentation, { ...host, toolImageSource: observedToolImage, afterUpdate: syncRawRecovery });
    onCleanup(() => { controller.dispose(); associateOutputViewport(details); });

    function releaseRawOutput() {
      for (const { section } of rawOutputs.values()) section.remove();
      rawOutputs.clear();
    }
    function syncRawRecovery() {
      syncRecoveryNodes();
      if (host.lazy && !details.open) { associateOutputViewport(details); return; }
      const raw = [...Array.from(body.querySelectorAll<HTMLElement>('.tool-section')), ...Array.from(rawOutputs.values(), value => value.section)]
        .filter(section => ['execution', 'result'].includes(section.dataset.outputKind || ''));
      associateOutputViewport(details, raw.find(section => section.querySelector('.tool-output-streaming'))?.querySelector<HTMLElement>('.tool-output') || raw[0]?.querySelector<HTMLElement>('.tool-output') || body.querySelector<HTMLElement>('.tool-output') || undefined);
    }
    function syncRecoveryNodes() {
      if (host.lazy && !details.open) {
        if (input) { setReadInputs(false); showInput(); }
        inputOutput?.remove(); inputOutput = undefined;
        input?.remove(); recovery?.remove(); releaseRawOutput();
        return;
      }
      syncInput();
      if (input) {
        if (body.dataset.rawInputsPlacement === 'after') { if (body.nextElementSibling !== input) body.after(input); }
        else if (input.nextElementSibling !== body) body.before(input);
      }
      const data = untrack(block);
      const expected = rawToolPresentation(data).sections;
      if (!recovery) {
        if (!expected.length) return;
        // Arbitrary mounted plugins can customize even helper-rendered sections.
        const provided = controller.coversRawSections(expected) ?? expected.every(part => Array.from(body.querySelectorAll<HTMLElement>('.tool-section')).some(section =>
          section.dataset.outputKind === part.key && section.querySelector('.tool-output')?.textContent === part.text));
        if (provided && body.dataset.rawOutputDisclosure !== 'true') return;
        recovery = document.createElement('details'); recovery.className = 'tool-raw-output tool-raw-inputs';
        recovery.append(createCardSummary(document, 'Raw output'));
        if (memory()?.recovery) recovery.open = true;
        if (host.lazy) recovery.addEventListener('toggle', onRecovery);
      }
      // Once needed, keep disclosure identity even when later snapshots are literal or empty.
      if (recovery.parentElement !== details) details.append(recovery);
      recovery.hidden = false;
      if (host.lazy && !recovery.open) { releaseRawOutput(); return; }
      const live = untrack(busy);
      const className = `tool-output ${live ? 'tool-output-streaming' : 'tool-output-final'}`;
      const active = new Set<string>();
      for (const part of expected) {
        active.add(part.key);
        let entry = rawOutputs.get(part.key);
        const entering = !entry;
        if (!entry) {
          const section = document.createElement('div'); section.className = 'tool-section'; section.dataset.outputKind = part.key;
          const output = document.createElement('pre'); output.tabIndex = 0;
          const key = part.key;
          if (host.inspection) output.addEventListener('scroll', () => {
            if (details.open && recovery?.open && !disposed && output.isConnected)
              rememberPosition(memory(true), key, output, untrack(busy), true);
          });
          section.append(output); recovery.append(section); rawOutputs.set(part.key, entry = { section, output });
        }
        const { output } = entry;
        if (output.className !== className) output.className = className;
        if (output.getAttribute('aria-label') !== part.label) output.setAttribute('aria-label', part.label);
        renderLiteralOutput(output, part.text, sectionOutputSource(data, part.key, part.text));
        if (entering && host.lazy) revealOutput(output, memory()?.rawPositions?.get(part.key), live,
          () => !disposed && !!recovery?.open && details.open && rawOutputs.get(part.key)?.output === output);
      }
      for (const [key, { section }] of rawOutputs) if (!active.has(key)) { section.remove(); rawOutputs.delete(key); }
    }

    return { dispose, update: (next: ToolCardBlock) => untrack(() => {
      setBlock(next);
      const phaseLabel = status();
      showIndicator(); showInterruption();
      if (!host.lazy) syncInput();
      controller.update(next, { streaming: busy() });
      const label = `${content.getAttribute('aria-label') || name()} (${phaseLabel})`;
      if (summary.getAttribute('aria-label') !== label) summary.setAttribute('aria-label', label);
    }) };
  }, null);
}

function toolStatus(block: ToolCardBlock): 'running' | 'thinking' | 'stopped' | 'failed' | 'succeeded' | 'pending' {
  if (block.isError === true) return 'failed';
  if (block.uiPhase === 'stopped') return 'stopped';
  if (block.uiPhase === 'thinking') return 'thinking';
  if (block.toolStatus === 'running') return 'running';
  if (block.toolStatus === 'finished' || block.toolStatus === 'result') return 'succeeded';
  return 'pending';
}

function stringify(value: unknown): string {
  if (typeof value === 'string') return value;
  try { return JSON.stringify(value, null, 2); } catch { return '[unserializable arguments]'; }
}

function string(value: unknown): string {
  return typeof value === 'string' ? value : '';
}
