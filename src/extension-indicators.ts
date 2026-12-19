import { batch, createRenderEffect, createRoot, onCleanup, type Accessor } from 'solid-js';
import { keyedRows, orderRows } from './extension-rows';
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

export function webIndicatorLink(href?: string): string | undefined {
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
export function updateIndicatorGlyph(path: SVGPathElement, item: Readonly<Indicator>) {
  path.setAttribute('d', item.path || glyphs[item.icon]);
  if (item.path) {
    for (const attr of ['fill', 'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin']) path.removeAttribute(attr);
  } else {
    path.setAttribute('fill', 'none'); path.setAttribute('stroke', 'currentColor');
    path.setAttribute('stroke-width', item.icon === 'status' ? '4' : '2.3');
    path.setAttribute('stroke-linecap', 'round'); path.setAttribute('stroke-linejoin', 'round');
  }
}
interface Badge {
  item: Indicator;
  title: string;
  href?: string;
}

function mountIndicators(node: HTMLElement) {
  return createRoot(dispose => {
    const doc = node.ownerDocument;
    const more = doc.createElement('span');
    let open: ((href: string) => void) | undefined;
    function mount(key: string, badge: Accessor<Badge>) {
      const link = key.startsWith('a');
      const element = doc.createElement(link ? 'a' : 'span');
      const ns = 'http://www.w3.org/2000/svg';
      const svg = doc.createElementNS(ns, 'svg'), path = doc.createElementNS(ns, 'path');
      svg.setAttribute('viewBox', '0 0 16 16'); svg.setAttribute('aria-hidden', 'true');
      svg.append(path); element.append(svg);
      if (link) element.onclick = event => {
        event.preventDefault(); event.stopPropagation();
        open?.(badge().href!);
      };
      createRenderEffect(() => {
        const { item, title, href } = badge();
        element.dataset.tone = item.tone;
        element.title = title;
        if (href) {
          element.setAttribute('href', href);
          element.setAttribute('aria-label', title);
        }
        updateIndicatorGlyph(path, item);
      });
      onCleanup(() => { element.onclick = null; element.remove(); });
      return element;
    }

    // Contributions have no IDs. Retain the slot and SVG across label, path and
    // destination changes; only a change of link semantics replaces the element.
    const reconcile = keyedRows(mount);
    onCleanup(() => { more.remove(); mounted.delete(node); });
    return {
      dispose,
      update(items: Indicator[], error: string | undefined, opener?: (href: string) => void) {
        open = opener;
        const stamp = JSON.stringify([items, error, !!open]);
        if (node.dataset.contribution === stamp) return;
        node.dataset.contribution = stamp;
        node.hidden = false;
        node.title = [...items.map(item => item.label), error].filter(Boolean).join(' · ');
        node.setAttribute('aria-label', node.title);
        const next = new Map<string, Badge>();
        items.slice(0, 3).forEach((item, index) => {
          const href = open && webIndicatorLink(item.href);
          next.set((href ? 'a' : 'span') + index, { item, href, title: [item.label, error].filter(Boolean).join(' · ') });
        });
        // The shell reads childElementCount for reserved width immediately,
        // even when this call is itself inside a Solid render or batch.
        const focused = Array.from(node.children).findIndex(child => child === doc.activeElement);
        batch(() => {
          orderRows(node, reconcile(next).values());
          if (items.length === next.size) more.remove();
          else {
            more.title = node.title;
            more.textContent = '+' + (items.length - next.size);
            if (!more.parentNode) node.append(more);
          }
        });
        if (focused >= 0 && !node.contains(doc.activeElement)) {
          (node.children[focused] as HTMLElement | undefined)?.focus({ preventScroll: true });
        }
      },
    };
  }, null);
}

const mounted = new WeakMap<HTMLElement, ReturnType<typeof mountIndicators>>();

export function disposeExtensionIndicators(node: HTMLElement) {
  mounted.get(node)?.dispose();
  delete node.dataset.contribution;
}

export function paintExtensionIndicators(node: HTMLElement, row?: { indicators: Indicator[]; error?: string }, open?: (href: string) => void): void {
  const items: Indicator[] = row?.indicators.length ? row.indicators : row?.error ? [{ icon: 'status', tone: 'muted', label: 'Status unavailable' }] : [];
  if (!items.length) {
    if (node.dataset.contribution === '[]') return;
    disposeExtensionIndicators(node);
    node.dataset.contribution = '[]';
    node.hidden = true;
    node.title = '';
    node.setAttribute('aria-label', '');
    return;
  }
  let view = mounted.get(node);
  if (!view) {
    view = mountIndicators(node);
    mounted.set(node, view);
  }
  view.update(items, row?.error, open);
}
