import { createMemo, createSignal, Index, onCleanup, Show, type Accessor, type JSX } from 'solid-js';
import type { ApplicationNotice } from './application-notices';

// Pi's fallback producer label adds no context; retain actual operation names.
export const hasOperationContext = (session: boolean, notice: ApplicationNotice) => !session || notice.operation !== 'Pi operation';

/** Fixed SVG geometry avoids font-dependent symbol baselines in session rows. */
function NoticeIcon(props: { children: JSX.Element }) {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"
    stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"
    ref={svg => svg.setAttribute('focusable', 'false')}>{props.children}</svg>;
}

// Use a direct handler on the adopted node, not document-level delegation.
function noticeClick(action: (button: HTMLButtonElement) => void) {
  const click = (event: MouseEvent) => {
    event.stopPropagation();
    action(event.currentTarget as HTMLButtonElement);
  };
  return (button: HTMLButtonElement) => {
    button.addEventListener('click', click);
    onCleanup(() => button.removeEventListener('click', click));
  };
}

function ActionButton(props: {
  index: number;
  label: string;
  eligible: () => boolean;
  run: (button: HTMLButtonElement) => Promise<void>;
}) {
  const [busy, setBusy] = createSignal(false);
  const disabled = createMemo(() => busy() || !props.eligible());
  const click = noticeClick(button => {
    if (busy() || button.disabled) return;
    setBusy(true);
    void props.run(button).finally(() => setBusy(false));
  });
  return <button type="button" class="utility-button" data-action-index={props.index} disabled={disabled()}
    ref={click}>{props.label}</button>;
}

export function createNoticeRow(
  document: Document, id: string, notice: Accessor<ApplicationNotice>, session: boolean,
  eligible: (index: number) => boolean, run: (button: HTMLButtonElement, index: number) => Promise<void>, dismiss: () => void,
) {
  const compact = createMemo(() => {
    const firstLine = notice().message.split('\n')[0];
    return firstLine.length > 160 ? `${firstLine.slice(0, 157)}…` : firstLine;
  });
  // Keep the complete message when shortened, even with explicit diagnostics.
  const diagnostics = createMemo(() => {
    const { message, details } = notice();
    return [compact() !== message ? message : undefined, details].filter(Boolean).join('\n\n');
  });
  const hasContext = () => hasOperationContext(session, notice());
  const info = createMemo(() => notice().severity === 'info');
  const presentation = createMemo(() => notice().presentation ?? 'notice');
  const node = <div class="application-notice" data-notice-id={id} data-severity={notice().severity ?? 'error'}
    data-presentation={presentation()}>
    <span class="notice-icon" aria-hidden="true">{session
      ? <NoticeIcon><Show when={info()} fallback={<><path d="M12 3 2 21h20L12 3Z"/><path d="M12 9v5m0 3h.01"/></>}>
        <circle cx="12" cy="12" r="9"/><path d="M12 11v6m0-10h.01"/>
      </Show></NoticeIcon>
      : info() ? 'ⓘ' : '⚠'}</span>
    <div class="application-notice-text">
      <strong>{session ? compact() : notice().operation}</strong>
      <Show when={hasContext()}><span class="notice-message">{session ? notice().operation : compact()}</span></Show>
      <Show when={diagnostics()}>
        <details class="notice-details"><summary>Details</summary><div>{diagnostics()}</div></details>
      </Show>
    </div>
    <div class="application-notice-actions">
      {/* Each slot retains its native button and busy state. The controller
          revalidates the latest action and label before dispatch. */}
      <Index each={notice().actions}>{(action, index) => <ActionButton index={index} label={action().label}
        eligible={() => eligible(index)} run={button => run(button, index)}/>}</Index>
      <Show when={notice().dismissible !== false}>
        <button type="button" data-dismiss="true" aria-label={hasContext() ? `Dismiss ${notice().operation}` : 'Dismiss notice'}
          ref={noticeClick(dismiss)}>{session ? <NoticeIcon><path d="m6 6 12 12M6 18 18 6"/></NoticeIcon> : '×'}</button>
      </Show>
    </div>
  </div> as HTMLDivElement;
  if (node.ownerDocument !== document) document.adoptNode(node);
  onCleanup(() => node.remove());
  return { node, presentation };
}
