import type { ToolCardData } from '../card-plugin-api';
import { acpToolPresentation } from '../acp/card-plugins';
import { definePresentationPlugin } from '../card-plugin-ui';
import { isRecord } from '../json-rpc-connection';
import { toolImagePreview } from '../tool-image-preview';

/** Antigravity's native image-read result carries a path and a MIME marker, not bytes. */
export function antigravityImagePath(data: Readonly<ToolCardData>): string | undefined {
  const native = data.native;
  if (data.isError || data.uiPhase === 'stopped' || !isRecord(native) || native.name !== 'read_file'
    || native.kind !== 'read' || native.status !== 'completed'
    || typeof native.rawOutput !== 'string' || !/^Showing binary file of type image\/[\w.+-]+$/.test(native.rawOutput)
    || !isRecord(native.rawInput) || typeof native.rawInput.Path !== 'string') return;
  return native.rawInput.Path;
}

export const antigravityToolPlugin = definePresentationPlugin<ToolCardData>({
  id: 'nimrod.antigravity.tool', supports: data => data.source?.backend === 'antigravity',
  mount(context) {
    const preview = toolImagePreview(context);
    return { update: data => preview.update(antigravityImagePath(data)) ?? acpToolPresentation(data), dispose: preview.dispose };
  },
});
