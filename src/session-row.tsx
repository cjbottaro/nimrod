import type { Accessor } from 'solid-js';
import type { SessionStatus } from './session-list';

interface Fields {
  label: Accessor<string>;
  harness: Accessor<string>;
  model: Accessor<string | undefined>;
  modelCached: Accessor<boolean | undefined>;
  status: Accessor<SessionStatus>;
  mark: Accessor<string>;
}

/** The extension slot gets live, individually movable fields, including any it
 * chooses not to render. Use the host document even when templates were cloned
 * in another document. */
export function sessionRowFields(doc: Document, timeId: string, compact: boolean, fields: Fields) {
  return {
    rowLabel: doc.adoptNode(<span class="session-row-label">{fields.label()}</span> as HTMLSpanElement),
    rowIndicator: doc.adoptNode(<span class="session-indicator" aria-hidden="true" data-state={fields.status()}>{fields.mark()}</span> as HTMLSpanElement),
    rowTime: doc.adoptNode(<time id={timeId} data-relative={compact ? 'true' : undefined}/> as HTMLTimeElement),
    rowHarness: doc.adoptNode(<span id={`${timeId}-harness`} class="session-row-harness">{fields.harness()}</span> as HTMLSpanElement),
    rowModel: doc.adoptNode(<span id={`${timeId}-model`} class="session-row-model" hidden={!fields.model()}
      title={fields.modelCached() ? `Last known model: ${fields.model()}` : fields.model()}
      aria-label={fields.modelCached() ? `Last known model: ${fields.model()}` : undefined}>
      {fields.model() && `${compact ? '' : ' · '}${fields.model()}`}
    </span> as HTMLSpanElement),
  };
}

/** Shared two-line text column for project and session rows. */
export function sidebarRowText(doc: Document, name: HTMLElement, detail: HTMLElement) {
  return doc.adoptNode(<span class="session-row-text">
    <span class="session-row-heading">{name}</span>
    {detail}
  </span> as HTMLSpanElement);
}

export function arrangeSessionRow(doc: Document, compact: boolean, status: HTMLElement, name: HTMLElement, harness: HTMLElement, age: HTMLElement, model: HTMLElement): HTMLElement[] {
  const detail = (compact ? <small>{harness}{model}{age}</small> : <small>{age}{' · '}{harness}{model}</small>) as HTMLElement;
  return [status, sidebarRowText(doc, name, detail)];
}
