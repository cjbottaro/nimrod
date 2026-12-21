/** UI eligibility only; the native reader validates the destination and file signature. */
export function audioLinkKind(href: string): 'local' | 'remote' | undefined {
  if (!href || href.length > 8192 || href.startsWith('//') || href.startsWith('#')) return;
  try {
    const remote = /^https?:/i.test(href);
    const file = /^file:/i.test(href);
    const pathname = remote || file ? new URL(href).pathname : href.split('#', 1)[0];
    if (/\.(mp3|wav)$/i.test(decodeURIComponent(pathname))) return remote ? 'remote' : 'local';
  } catch { return undefined; }
}
