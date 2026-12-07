import type { AssistantImageReference } from '../conversation-view-host';
import { readLocalImagePreview } from '../tool-image-preview';

export function antigravityAssistantImage(href: string, sessionId: string): AssistantImageReference | undefined {
  if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(sessionId) || !/^file:\/\/\/[^/\\]/i.test(href)) return;
  try {
    const url = new URL(href);
    if (url.protocol !== 'file:' || url.host || url.search || url.hash || /[?#]/.test(href)) return;
    const path = decodeURIComponent(url.pathname);
    if (/[\u0000-\u001f\\]/.test(path) || !path.includes(`/.gemini/antigravity-cli/brain/${sessionId}/`)) return;
    const name = path.split('/').pop()!;
    if (!/\.(png|jpe?g|gif|webp)$/i.test(name)) return;
    // file:///C:/... uses a leading slash in the URL, but not in a native path.
    const nativePath = /^\/[a-z]:\//i.test(path) ? path.slice(1) : path;
    return { key: nativePath, name, load: () => readLocalImagePreview(nativePath, sessionId) };
  } catch { return undefined; }
}
