import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';

interface LinkMenuTarget {
  href: string;
  valid(): boolean;
  error(operation: string, error: unknown): void;
}

/** Native selection is correlated with the exact link and originating session. */
export function installTranscriptLinkMenu(copy: (href: string) => Promise<void>) {
  let disposed = false;
  let target: { request: string; local: boolean; value: LinkMenuTarget } | undefined;
  const listening = listen<{ request: string; action: string }>('nimrod-transcript-link-menu', event => {
    const current = target;
    if (disposed || !current || current.request !== event.payload.request) return;
    const { action } = event.payload;
    if (action !== 'open' && action !== 'copy' && (action !== 'location' || !current.local)) return;
    target = undefined;
    const { href, valid, error } = current.value;
    if (!valid()) return;
    const operation = action === 'location' ? 'Open location' : action === 'copy' ? 'Copy link' : 'Open link';
    const result = action === 'copy' ? copy(href) : invoke(action === 'location' ? 'open_card_location' : 'open_card_link', { href });
    void result.catch(reason => { if (!disposed) error(operation, reason); });
  }, { target: { kind: 'WebviewWindow', label: getCurrentWindow().label } });
  void listening.catch(() => {});

  return {
    async show(next: LinkMenuTarget, position: { x: number; y: number }): Promise<void> {
      if (disposed || !next.valid()) return;
      const request = crypto.randomUUID();
      const local = !/^https?:/i.test(next.href);
      target = { request, local, value: next };
      try {
        await listening;
        if (disposed || target?.request !== request || !next.valid()) return;
        await invoke('popup_transcript_link_menu', { request, local, ...position });
      } catch (error) {
        if (disposed || target?.request !== request) return;
        target = undefined;
        if (next.valid()) next.error('Transcript link menu', error);
      }
    },
    dispose(): void {
      disposed = true;
      target = undefined;
      void listening.then(unlisten => unlisten(), () => {});
    },
  };
}
