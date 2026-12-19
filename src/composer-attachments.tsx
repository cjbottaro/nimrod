import { For, onCleanup, Show, type Accessor } from 'solid-js';
import type { ConversationViewHost } from './conversation-view-host';
import type { ImageAttachment } from './image-attachments';

interface Tray {
  images: Accessor<ImageAttachment[] | undefined>;
  preparing: Accessor<boolean>;
  readOnly: Accessor<boolean>;
  disposed(): boolean;
  remove(id: string): void;
}

/** Keep one blob read and object URL per attachment. Typing, preparation and
 * locking the Composer must not replace buttons or retire live previews. */
export function mountAttachments(composer: HTMLElement, host: Pick<ConversationViewHost, 'attachments' | 'reportNotice' | 'resolveNotice'>, tray: Tray) {
  const { URL } = composer.ownerDocument.defaultView!;
  const node = <div class="composer-attachments" aria-label="Image attachments" hidden={!tray.images()?.length && !tray.preparing()}>
    <For each={tray.images()}>{image => {
      let preview!: HTMLImageElement;
      let retired = false, url: string | undefined;
      const remove = () => { if (!retired) tray.remove(image.id); };
      const card = <div class="composer-attachment" data-image-id={image.id}>
        <img ref={preview} alt={image.name} width={72} height={72}/>
        <button type="button" title={`Remove ${image.name}`} aria-label={`Remove ${image.name}`}
          disabled={tray.readOnly()} onClick={remove}>×</button>
      </div> as HTMLElement;
      onCleanup(() => {
        retired = true;
        if (url) URL.revokeObjectURL(url);
        if (!tray.disposed()) host.resolveNotice?.(`image-preview:${image.id}`);
      });
      if (host.attachments) void host.attachments.get(image).then(blob => {
        if (!retired) preview.src = url = URL.createObjectURL(blob);
      }).catch(error => {
        if (retired) return;
        card.classList.add('error'); preview.alt = 'Image unavailable';
        host.reportNotice?.({ id: `image-preview:${image.id}`, cause: `image:${image.id}`, operation: `Read image: ${image.name}`, message: String(error) });
      });
      return card;
    }}</For>
    <Show when={tray.preparing()}><span>Preparing images…</span></Show>
  </div> as HTMLDivElement;
  composer.prepend(node);
  onCleanup(() => node.remove());
}
