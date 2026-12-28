import type { ToolCardData } from './card-plugin-api';
import type { ToolImageSource } from './tool-image-preview';
import { isRecord } from './json-rpc-connection';

export function codexImagePath(data: Readonly<ToolCardData>): string | undefined {
  const native = data.native;
  if (!data.isError && data.uiPhase !== 'stopped' && data.toolStatus === 'result'
    && isRecord(native) && native.type === 'imageView' && typeof native.completedAtMs === 'number'
    && typeof native.path === 'string') return native.path;
}

export function antigravityImagePath(data: Readonly<ToolCardData>): string | undefined {
  const native = data.native;
  if (data.isError || data.uiPhase === 'stopped' || !isRecord(native) || native.name !== 'read_file'
    || native.kind !== 'read' || native.status !== 'completed'
    || typeof native.rawOutput !== 'string' || !/^Showing binary file of type image\/[\w.+-]+$/.test(native.rawOutput)
    || !isRecord(native.rawInput) || typeof native.rawInput.Path !== 'string') return;
  return native.rawInput.Path;
}

/** Read authority stays with the immutable tool event, not the renderer. */
export function observedToolImage(data: Readonly<ToolCardData>): ToolImageSource | undefined {
  if (data.source?.backend === 'codex') {
    const native = data.native;
    if (isRecord(native) && native.type === 'imageGeneration' && native.status === 'completed'
      && data.toolStatus === 'result' && data.uiPhase !== 'stopped' && !data.isError
      && typeof native.result === 'string' && native.result) {
      const name = typeof native.savedPath === 'string' ? native.savedPath.split(/[\\/]/).pop() : undefined;
      return { base64: native.result, name: name || 'Generated image' };
    }
    return codexImagePath(data);
  }
  if (data.source?.backend === 'antigravity') return antigravityImagePath(data);
}
