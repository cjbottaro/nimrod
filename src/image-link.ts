/** UI eligibility only. Native resolution and raster validation are authoritative. */
export function imageLinkKind(href: string): 'local' | 'remote' | undefined {
  if (!href || href.length > 8192 || href.startsWith('//') || href.startsWith('#')) return;
  try {
    const remote = /^https?:/i.test(href);
    const pathname = remote || /^file:/i.test(href) ? new URL(href).pathname : href.split(/[?#]/, 1)[0];
    if (/\.(png|jpe?g|gif|webp)$/i.test(decodeURIComponent(pathname))) return remote ? 'remote' : 'local';
  } catch { return undefined; }
}
