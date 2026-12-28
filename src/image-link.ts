/** A link is standalone only if its paragraph or list item has no other content. */
export function isStandaloneImageLink(link: HTMLAnchorElement): boolean {
  const parent = link.parentElement;
  if (!parent || !onlyContent(parent, link)) return false;
  if (parent.tagName === 'LI') return true;
  if (parent.tagName !== 'P') return false;
  const item = parent.parentElement;
  return item?.tagName !== 'LI' || onlyContent(item, parent);
}

function onlyContent(container: HTMLElement, child: HTMLElement): boolean {
  return Array.from(container.childNodes).every(node =>
    node === child || (node.nodeType === 3 && !node.textContent?.trim()));
}

/** UI eligibility only. Native resolution and raster validation are authoritative. */
export function imageLinkKind(href: string): 'local' | 'remote' | undefined {
  if (!href || href.length > 8192 || href.startsWith('//') || href.startsWith('#')) return;
  try {
    const remote = /^https?:/i.test(href);
    if (!remote) return 'local'; // The caller validates the href; native code sniffs the file bytes.
    if (/\.(png|jpe?g|gif|webp)$/i.test(decodeURIComponent(new URL(href).pathname))) return 'remote';
  } catch { return undefined; }
}
