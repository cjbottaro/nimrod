import { definePresentationPlugin, type ToolCardData } from '@nimrod/cards';
import { acpToolPresentation } from '../acp/card-plugins';

export const antigravityToolPlugin = Object.assign(definePresentationPlugin<ToolCardData>({
  id: 'nimrod.antigravity.tool', supports: data => data.source?.backend === 'antigravity',
  mount(context) {
    const preview = context.toolImagePreview?.();
    return { update: (data, state) => preview?.update() ?? acpToolPresentation(data, state), dispose() { preview?.dispose(); } };
  },
}), { allTools: true as const, targets: [{ backend: 'antigravity' }] });
