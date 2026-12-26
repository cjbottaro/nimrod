import { measureWork, type PerformanceProbe } from './performance-diagnostics';
import createDOMPurify, { type WindowLike } from 'dompurify';
import { codeBlockSource } from './pi/safe-markdown';

const FENCE = '[data-mermaid-fence]';
type DiagramLayout = (block: HTMLElement, change: () => void) => void;
const MAX_SOURCE = 12_000;
let library: Promise<typeof import('mermaid')['default']> | undefined;
let queue = Promise.resolve();

function loadMermaid() {
  return library ??= import('mermaid').then(({ default: mermaid }) => {
    mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', htmlLabels: false,
      suppressErrorRendering: true, maxTextSize: MAX_SOURCE, maxEdges: 200, theme: 'default' });
    return mermaid;
  });
}

/** Retain completed fences (and their Source disclosures) as surrounding Markdown streams. */
export function renderMermaidFences(root: HTMLElement, previous: HTMLElement | undefined, layout: DiagramLayout, owns: (block: HTMLElement) => boolean, probe?: PerformanceProbe): void {
  const existing = previous?.querySelectorAll<HTMLElement>(FENCE);
  for (const [index, block] of [...root.querySelectorAll<HTMLElement>(FENCE)].slice(0, 8).entries()) {
    const source = codeBlockSource(block)?.trim();
    const old = existing?.[index];
    if (old && codeBlockSource(old)?.trim() === source) { block.replaceWith(old); continue; }
    if (!source || source.length > MAX_SOURCE || /^(?:\s*%%[^\n]*\n)*\s*---|%%\s*\{|@\s*\{/u.test(source)) continue;
    // Skip replaced rows, but allow retained rows in a parked transcript.
    const waited = probe?.start?.();
    queue = queue.then(async () => {
      if (!owns(block)) return;
      waited?.('mermaid-wait');
      try {
        const imported = probe?.start?.();
        let mermaid: Awaited<ReturnType<typeof loadMermaid>>;
        try { mermaid = await loadMermaid(); }
        finally { imported?.('mermaid-import'); }
        if (!owns(block)) return;
        await renderDiagram(block, mermaid, source, layout, owns, probe);
      } catch { /* An unsupported diagram leaves the ordinary code block intact. */ }
    });
  }
}

async function renderDiagram(block: HTMLElement, mermaid: Awaited<ReturnType<typeof loadMermaid>>, source: string,
  layout: DiagramLayout, owns: (block: HTMLElement) => boolean, probe?: PerformanceProbe): Promise<void> {
  const document = block.ownerDocument;
  const scratch = document.createElement('div');
  scratch.className = 'mermaid-scratch';
  scratch.setAttribute('aria-hidden', 'true');
  document.body.append(scratch);
  const rendered = probe?.start?.();
  let svg: string;
  try { ({ svg } = await mermaid.render(`nimrod-diagram-${crypto.randomUUID()}`, source, scratch)); }
  finally { scratch.remove(); rendered?.('mermaid-render'); }
  if (!owns(block) || svg.length > 500_000) return;

  const image = measureWork(probe, 'mermaid-prepare', () => prepareImage(document, svg));
  if (!image) return;
  const decoded = probe?.start?.();
  try { await image.decode(); } finally { decoded?.('mermaid-decode'); }
  const pre = block.querySelector('pre');
  if (!pre || !owns(block)) return;
  const details = document.createElement('details');
  const summary = document.createElement('summary'); summary.textContent = 'Diagram source';
  details.className = 'mermaid-source'; details.append(summary);
  layout(block, () => { pre.replaceWith(image, details); details.append(pre); });
  details.addEventListener('toggle', () => layout(block, () => {}));
}

function prepareImage(document: Document, svg: string) {
  // Never mount generated SVG markup or Mermaid handlers in the transcript. An SVG image
  // does not execute script, navigate, or fetch external resources in the webview.
  const view = document.defaultView!;
  const safeSvg = createDOMPurify(view as unknown as WindowLike).sanitize(svg, {
    USE_PROFILES: { svg: true, svgFilters: true }, FORBID_TAGS: ['foreignobject', 'a', 'image', 'use'],
  });
  const parsed = new DOMParser().parseFromString(safeSvg, 'image/svg+xml').documentElement;
  if (parsed.localName !== 'svg') return;
  const bounds = parsed.getAttribute('viewBox')?.trim().split(/[\s,]+/).map(Number);
  if (!bounds || bounds.length !== 4 || !bounds.every(Number.isFinite) || bounds[2] <= 0 || bounds[3] <= 0) return;
  const image = document.createElement('img');
  image.className = 'mermaid-diagram';
  image.alt = parsed.querySelector('title')?.textContent?.trim() || 'Mermaid diagram';
  image.width = Math.ceil(bounds[2]); image.height = Math.ceil(bounds[3]);
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(safeSvg)}`;
  return image;
}
