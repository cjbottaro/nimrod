import type { TranscriptMaterialization } from './transcript-materialization';

export const materializationStats = new WeakMap<HTMLElement, TranscriptMaterialization>();

/** Called only after an explicit performance capture. Count elements, never
 * labels, tool names, identifiers, payloads or plugin-specific data. */
export function cardSnapshot(viewport: HTMLElement) {
  const counts = materializationStats.get(viewport)?.counts();
  if (!counts) return;
  const bodies = viewport.querySelectorAll('.card-plugin-body, .reasoning-body, .parallel-tool-list');
  const deferredBodies = [...bodies].filter(body => body.hasAttribute('data-deferred')).length;
  const elements = (selector: string) => viewport.querySelectorAll(selector).length;
  return {
    ...counts, mountedBodies: bodies.length - deferredBodies, deferredBodies,
    summaryElements: elements(':is(.tool-card, .custom-message-card, .transcript-activity) > summary, :is(.tool-card, .custom-message-card, .transcript-activity) > summary *'),
    bodyElements: elements(':is(.card-plugin-body, .reasoning-body, .parallel-tool-list) *:not(.tool-raw-inputs, .tool-raw-inputs *)'),
    rawElements: elements('.tool-raw-inputs, .tool-raw-inputs *'),
    rawDisclosures: elements('.tool-raw-inputs'), openRaw: elements('.tool-raw-inputs[open]'),
  };
}
