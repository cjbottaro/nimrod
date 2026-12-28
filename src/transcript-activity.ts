import { createCardSummary } from './pi/card-shell';
import type { Activity } from './transcript-index';

/** A mounted summary has no authority over membership, status or lifetime. */
export function mountActivity(document: Document, choose: (open: boolean) => void) {
  const details = document.createElement('details'); details.className = 'message transcript-activity';
  const body = document.createElement('div'); body.className = 'transcript-activity-body';
  const summary = createCardSummary(document);
  const indicator = document.createElement('span'); indicator.setAttribute('aria-hidden', 'true');
  const labelNode = document.createElement('span'); labelNode.className = 'card-disclosure-label';
  summary.append(indicator, labelNode); details.append(summary, body);
  let expected = false;
  const change = () => { if (details.open !== expected) choose(expected = details.open); };
  const click = (event: Event) => { event.preventDefault(); details.open = !details.open; change(); };
  summary.addEventListener('click', click);
  details.addEventListener('toggle', change);
  return {
    details, body,
    present(group: Activity, open: boolean) {
      const { running, failed, stopped, calls, reasoning, names, live } = group;
      const label = [
        calls ? `${calls} tool ${calls === 1 ? 'call' : 'calls'}` : '',
        reasoning ? `${reasoning} reasoning ${reasoning === 1 ? 'step' : 'steps'}` : names.join(', '),
        failed ? `${failed} failed` : '', stopped ? `${stopped} stopped` : '',
      ].filter(Boolean).join(' · ');
      const status = running ? `${running} running` : live ? 'Working' : failed || stopped ? '' : 'Completed';
      const description = status ? `${label} · ${status}` : label;
      const css = live ? 'tool-card-spinner' : `tool-card-dot tool-card-${failed ? 'failed' : stopped ? 'stopped' : 'succeeded'}`;
      if (indicator.className !== css) indicator.className = css;
      if (labelNode.textContent !== label) labelNode.textContent = label;
      if (summary.getAttribute('aria-label') !== description) summary.setAttribute('aria-label', description);
      expected = open;
      if (details.open !== open) details.open = open;
    },
    dispose() {
      summary.removeEventListener('click', click);
      details.removeEventListener('toggle', change);
      details.remove();
    },
  };
}
