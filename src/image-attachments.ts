export const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
export const MAX_PROMPT_IMAGE_BYTES = 8 * 1024 * 1024;
export const MAX_IMAGES = 8;
export const MAX_IMAGE_PIXELS = 32 * 1024 * 1024;
const MAX_RESIZE_SOURCE_BYTES = 32 * 1024 * 1024;
export const IMAGE_MIME_TYPES = Object.freeze(['image/png', 'image/jpeg', 'image/webp', 'image/gif'] as const);
const MIME_TYPES: ReadonlySet<string> = new Set(IMAGE_MIME_TYPES);

/** Drafts contain references only. Encoded image bytes live in the attachment store. */
export interface ImageAttachment { id: string; name: string; mimeType: string; size: number; }
export interface ImageContent { type: 'image'; mimeType: string; data: string; }
export interface AttachmentHost {
  put(blob: Blob, name: string): Promise<ImageAttachment>;
  get(image: ImageAttachment): Promise<Blob>;
  readClipboard?(): Promise<Blob | undefined>;
  /** Release session-local bytes on view retirement, never on hide or reset. */
  dispose?(): void;
}

export function isAttachment(value: unknown): value is ImageAttachment {
  if (!value || typeof value !== 'object') return false;
  const image = value as ImageAttachment;
  return typeof image.id === 'string' && /^[a-zA-Z0-9-]{1,100}$/.test(image.id)
    && typeof image.name === 'string' && image.name.length <= 200 && MIME_TYPES.has(image.mimeType)
    && Number.isInteger(image.size) && image.size > 0 && image.size <= MAX_IMAGE_BYTES;
}
export function attachmentArray(value: unknown): ImageAttachment[] {
  if (!Array.isArray(value)) return [];
  const images = value.filter(isAttachment);
  try { validateAttachments(images); return images; } catch { return []; }
}
export function validateAttachments(images: ImageAttachment[]): void {
  if (images.length > MAX_IMAGES) throw new Error(`Attach at most ${MAX_IMAGES} images per message.`);
  if (images.reduce((sum, image) => sum + image.size, 0) > MAX_PROMPT_IMAGE_BYTES) throw new Error('Images must total at most 8 MiB per message.');
}
export function validateImageBlob(blob: Blob): void {
  if (!MIME_TYPES.has(blob.type)) throw new Error('Paste a PNG, JPEG, WebP or GIF image.');
  if (!blob.size || blob.size > MAX_IMAGE_BYTES) throw new Error('Each image must be nonempty and at most 4 MiB.');
}
export function validImageContent(value: unknown): value is ImageContent {
  if (!value || typeof value !== 'object') return false;
  const image = value as ImageContent;
  return image.type === 'image' && MIME_TYPES.has(image.mimeType) && typeof image.data === 'string'
    && image.data.length > 0 && image.data.length <= Math.ceil(MAX_IMAGE_BYTES / 3) * 4
    && image.data.length % 4 === 0 && /^[A-Za-z0-9+/]+={0,2}$/.test(image.data)
    && image.data.length / 4 * 3 - (image.data.endsWith('==') ? 2 : image.data.endsWith('=') ? 1 : 0) <= MAX_IMAGE_BYTES;
}
export function validateImageContents(value: unknown): ImageContent[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > MAX_IMAGES || !value.every(validImageContent)) throw new Error('Invalid or oversized image attachments.');
  const bytes = value.reduce((sum, image) => sum + image.data.length / 4 * 3 - (image.data.endsWith('==') ? 2 : image.data.endsWith('=') ? 1 : 0), 0);
  if (bytes > MAX_PROMPT_IMAGE_BYTES) throw new Error('Images must total at most 8 MiB per message.');
  return value;
}
export async function imageContent(blob: Blob): Promise<ImageContent> {
  validateImageBlob(blob);
  const data = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1]);
    reader.onerror = () => reject(new Error('Could not read the image.'));
    reader.readAsDataURL(blob);
  });
  return { type: 'image', mimeType: blob.type, data };
}

/** Prefer the synchronous paste payload; never ingest both it and the native fallback. */
export function clipboardImages(data: DataTransfer | null): File[] {
  return Array.from(data?.items ?? []).flatMap(item => {
    if (item.kind !== 'file' || !item.type.startsWith('image/')) return [];
    const file = item.getAsFile(); return file ? [file] : [];
  });
}

/** Some desktop file drags do not provide a MIME type. Never interpret paths or URLs. */
export function droppedImage(file: File): Blob | undefined {
  if (MIME_TYPES.has(file.type)) return file;
  if (file.type && file.type !== 'application/octet-stream') return;
  const extension = /\.(png|jpe?g|webp|gif)$/i.exec(file.name)?.[1].toLowerCase();
  if (!extension) return;
  const mimeType = extension === 'jpg' || extension === 'jpeg' ? 'image/jpeg' : `image/${extension}`;
  return file.slice(0, file.size, mimeType);
}

async function withDecodedImage<T>(blob: Blob, use: (image: HTMLImageElement) => T | Promise<T>): Promise<T> {
  const url = URL.createObjectURL(blob);
  try {
    const image = await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      image.onload = () => {
        if (!image.naturalWidth || !image.naturalHeight || image.naturalWidth * image.naturalHeight > MAX_IMAGE_PIXELS)
          reject(new Error('Image exceeds the 32-megapixel limit.'));
        else resolve(image);
      };
      image.onerror = () => reject(new Error('Image could not be decoded.'));
      image.src = url;
    });
    return await use(image);
  } finally { URL.revokeObjectURL(url); }
}

export async function validateImageDimensions(blob: Blob): Promise<void> {
  validateImageBlob(blob);
  await withDecodedImage(blob, () => {});
}

async function isAnimatedImage(blob: Blob): Promise<boolean> {
  if (blob.type === 'image/gif') return true; // Keep GIF bytes intact rather than guessing frame count.
  if (blob.type === 'image/webp') {
    const prefix = new Uint8Array(await blob.slice(12, 21).arrayBuffer());
    return String.fromCharCode(...prefix.subarray(0, 4)) === 'VP8X' && !!(prefix[8] & 2);
  }
  if (blob.type !== 'image/png') return false;
  // APNG places its animation-control chunk before the first image-data chunk.
  const png = new DataView(await blob.arrayBuffer());
  for (let offset = 8; offset + 12 <= png.byteLength;) {
    const length = png.getUint32(offset), type = png.getUint32(offset + 4);
    if (type === 0x6163544c) return true; // acTL
    if (type === 0x49444154) return false; // IDAT
    offset += length + 12;
  }
  return false;
}

/** Normalize only oversized Composer image imports, before creating a draft reference. */
export async function fitPastedImage(blob: Blob, budget: number, allowPngFallback = false): Promise<Blob> {
  if (!MIME_TYPES.has(blob.type) || !blob.size) throw new Error('Attach a nonempty PNG, JPEG, WebP or GIF image.');
  if (budget <= 0) throw new Error('No image space remains in this draft. Remove an attachment and try again.');
  if (blob.size <= budget) return blob;
  if (blob.size > MAX_RESIZE_SOURCE_BYTES) throw new Error('Image exceeds the 32 MiB resize input limit.');
  if (await isAnimatedImage(blob)) throw new Error('The image exceeds this session’s size limit and cannot be resized without losing animation.');
  return withDecodedImage(blob, async image => {
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Could not resize the image.');
    const factor = (bytes: number) => Math.max(0.25, Math.min(0.85, Math.sqrt(budget / bytes) * 0.95));
    try {
      let scale = factor(blob.size);
      for (let attempt = 0; attempt < 8; attempt++) {
        const width = Math.max(1, Math.floor(image.naturalWidth * scale));
        const height = Math.max(1, Math.floor(image.naturalHeight * scale));
        canvas.width = width; canvas.height = height;
        context.imageSmoothingQuality = 'high';
        context.drawImage(image, 0, 0, width, height);
        const output = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, blob.type, 0.9));
        if (!output?.size || (output.type !== blob.type && !(allowPngFallback && output.type === 'image/png')))
          throw new Error('Could not encode a resized image in a format this session accepts.');
        if (output.size <= budget) return output;
        if (width === 1 && height === 1) break;
        scale *= factor(output.size);
      }
      throw new Error('Could not resize the pasted image to fit this session’s attachment limit.');
    } finally { canvas.width = canvas.height = 0; }
  });
}

export function referencedAttachments(value: unknown): Set<string> {
  const ids = new Set<string>();
  const visit = (node: unknown): void => {
    if (isAttachment(node)) { ids.add(node.id); return; }
    if (Array.isArray(node)) node.forEach(visit);
    else if (node && typeof node === 'object') Object.values(node).forEach(visit);
  };
  visit(value); return ids;
}
