/** Inspection survives view recreation; records contain no elements, callbacks or payloads. */
interface Offset { top: number; left: number; follow: boolean }
export interface CardInspection {
  parallelOpen?: boolean;
  input?: boolean;
  recovery?: boolean;
  output?: boolean;
  positions?: Map<string, Offset>;
  rawPositions?: Map<string, Offset>;
}
export type InspectionLookup = (key: string, create?: boolean) => CardInspection | undefined;

export function rememberPosition(memory: CardInspection | undefined, key: string, output: HTMLElement, streaming: boolean, raw = false) {
  if (!memory || !output.clientHeight) return;
  const field = raw ? 'rawPositions' : 'positions';
  (memory[field] ??= new Map()).set(key, { top: output.scrollTop, left: output.scrollLeft,
    follow: streaming && output.scrollTop + output.clientHeight >= output.scrollHeight - 2 });
}

/** Initial alignment belongs here, not to a subsequent transcript frame. A
 * saved zero is a real reading position. Never override newer user motion. */
export function revealOutput(output: HTMLElement, saved: Offset | undefined, streaming: boolean, current: () => boolean) {
  if (!saved && !streaming) return;
  const restore = () => {
    if (!output.isConnected || !current()) return;
    if (saved && !output.scrollLeft) output.scrollLeft = saved.left;
    if (!output.scrollTop) output.scrollTop = !saved || saved.follow ? output.scrollHeight : saved.top;
  };
  if (output.isConnected) restore();
  else queueMicrotask(restore);
}
