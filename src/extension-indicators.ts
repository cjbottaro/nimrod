import type { Indicator, RowResult } from './extension-api';
const tones = ['muted', 'green', 'red', 'purple', 'amber'] as const;
const marks = ['check', 'x', 'sync', 'status'] as const;
export function resultRows(value: unknown): RowResult[] {
  if (!Array.isArray(value)) throw new Error('Extension returned invalid row data');
  return value.flatMap(item => {
    if (!item || typeof item.id !== 'string' || !Array.isArray(item.indicators)) return [];
    const indicators: Indicator[] = item.indicators.slice(0, 3).filter((entry: Indicator) => entry && marks.includes(entry.icon) && tones.includes(entry.tone) && typeof entry.label === 'string' && entry.label.length <= 240 && (entry.path == null || typeof entry.path === 'string' && entry.path.length <= 2048 && /^[Mm][MmZzLlHhVvCcSsQqTtAaEe0-9.,+\- \t\n]*$/.test(entry.path)));
    return [{ id: item.id, indicators, error: typeof item.error === 'string' ? item.error.slice(0, 240) : undefined }];
  });
}

function webLink(href?: string): string | undefined {
  if (typeof href !== 'string' || href.length > 4096) return;
  try {
    const url = new URL(href);
    if (url.protocol === 'https:' || url.protocol === 'http:') return url.href;
  } catch { /* A bad destination must not break the rest of the row. */ }
}

// Use the same centered coordinate system as contributed paths. Font glyphs
// have different baselines and ink bounds for the cross and circular arrow.
const glyphs = {
  check: 'M2 8.5 6 12.5 14 3.5',
  x: 'M2.8 2.8 13.2 13.2 M13.2 2.8 2.8 13.2',
  sync: 'M13.7 8.7A5.75 5.75 0 1 1 12.6 4.6 M12.8 1.5V5H9.3',
  status: 'M8 8h.01',
} as const;
export function paintExtensionIndicators(node: HTMLElement, row?: { indicators: Indicator[]; error?: string }, open?: (href: string) => void): void {
  const items: Indicator[] = row?.indicators.length ? row.indicators : row?.error ? [{ icon: 'status' as const, tone: 'muted' as const, label: 'Status unavailable' }] : [];
  const stamp = JSON.stringify([items, row?.error]);
  if (node.dataset.contribution === stamp) return;
  node.dataset.contribution = stamp;
  node.hidden = !items.length;
  node.title = [...items.map(item => item.label), row?.error].filter(Boolean).join(' · ');
  node.setAttribute('aria-label', node.title);
  // Reserve bounded space even when several extensions decorate the same row.
  const visible = items.slice(0, 3);
  const focused = Array.from(node.children).findIndex(child => child === node.ownerDocument.activeElement);
  node.replaceChildren(...visible.map(item => {
    const href = open && webLink(item.href);
    const badge = node.ownerDocument.createElement(href ? 'a' : 'span');
    badge.dataset.tone = item.tone;
    badge.title = [item.label, row?.error].filter(Boolean).join(' · ');
    if (href) {
      badge.setAttribute('href', href);
      badge.setAttribute('aria-label', badge.title);
      badge.addEventListener('click', event => {
        event.preventDefault(); event.stopPropagation(); open!(href);
      });
    }
    const ns = 'http://www.w3.org/2000/svg';
    const svg = node.ownerDocument.createElementNS(ns, 'svg'), path = node.ownerDocument.createElementNS(ns, 'path');
    svg.setAttribute('viewBox', '0 0 16 16'); svg.setAttribute('aria-hidden', 'true');
    path.setAttribute('d', item.path || glyphs[item.icon]);
    if (!item.path) {
      path.setAttribute('fill', 'none'); path.setAttribute('stroke', 'currentColor');
      path.setAttribute('stroke-width', item.icon === 'status' ? '4' : '2.3');
      path.setAttribute('stroke-linecap', 'round'); path.setAttribute('stroke-linejoin', 'round');
    }
    svg.append(path); badge.append(svg);
    return badge;
  }));
  if (items.length > visible.length) {
    const more = node.ownerDocument.createElement('span');
    more.textContent = '+' + (items.length - visible.length);
    more.title = node.title;
    node.append(more);
  }
  if (focused >= 0) (node.children[focused] as HTMLElement | undefined)?.focus({ preventScroll: true });
}
