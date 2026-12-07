import type { CardPlugin, CardPresentation, ToolCardData } from '../card-plugin-api';
import { definePresentationPlugin, rawToolPresentation, shellPresentation, displayFilePath } from '../card-plugin-ui';
import { isRecord } from '../json-rpc-connection';
import { toolImagePreview } from '../tool-image-preview';
import { mountWebSearchCard } from './web-search-card';

export function codexImagePath(data: Readonly<ToolCardData>): string | undefined {
  const native = data.native;
  if (!data.isError && data.uiPhase !== 'stopped' && data.toolStatus === 'result'
    && isRecord(native) && native.type === 'imageView' && typeof native.completedAtMs === 'number'
    && typeof native.path === 'string') return native.path;
}
/** Native Codex tool records use the same public presentation components as plugins. */
export const codexToolPlugin: CardPlugin = definePresentationPlugin<ToolCardData>({
  id: 'nimrod.codex.tool', supports: data => data.source?.backend === 'codex',
  mount(context) {
    const preview = toolImagePreview(context);
    return { update: data => preview.update(codexImagePath(data)) ?? codexToolPresentation(data, context.projectDirectory), dispose: preview.dispose };
  },
});

const codexWebSearchPlugin: CardPlugin = {
  apiVersion: 2, id: 'nimrod.codex.web-search', supports: data => data.source?.backend === 'codex',
  mount(context) {
    let search: ReturnType<typeof mountWebSearchCard> | undefined;
    return {
      update(data, state) {
        const native = data.native;
        if (isRecord(native) && native.type === 'webSearch'
          && (native.action == null || isRecord(native.action) && native.action.type === 'search')) {
          (search ??= mountWebSearchCard(context)).update(data, state.streaming);
        } else {
          search?.dispose(); search = undefined;
          context.renderPresentation(rawToolPresentation(data));
        }
      },
      dispose() { search?.dispose(); },
    };
  },
};

export function codexCards(data: Readonly<ToolCardData>): CardPlugin {
  return data.name === 'webSearch' ? codexWebSearchPlugin : codexToolPlugin;
}

function codexToolPresentation(data: Readonly<ToolCardData>, projectDirectory?: string): CardPresentation {
  const native = isRecord(data.native) ? data.native : {};
  const raw = rawToolPresentation(data);
  if (native.type === 'commandExecution') {
    // Codex owns the aggregated final snapshot and exit status; no Copilot preview parsing.
    const exit = ['finished', 'result'].includes(data.toolStatus || '') && Number.isSafeInteger(native.exitCode) && native.exitCode !== 0
      ? `Exit code ${native.exitCode}` : undefined;
    const sections = exit ? [{ key: 'result', label: 'Command output',
      text: `${data.resultOutput || data.executionOutput || ''}\x1b[0m${data.resultOutput || data.executionOutput ? '\n\n' : ''}${exit}` }] : raw.sections;
    return shellPresentation({ title: 'Run command', command: typeof native.command === 'string' ? native.command : undefined, sections });
  }
  if (native.type === 'fileChange' && Array.isArray(native.changes)) {
    const sections: CardPresentation['sections'] = native.changes.filter(isRecord).filter(change => typeof change.path === 'string' && typeof change.diff === 'string').map((change, index) => ({ key: `file:${index}`, label: displayFilePath(change.path as string, projectDirectory), text: change.diff as string, format: 'diff' as const }));
    // Only server terminal status claims application. Pending changes remain requested edits.
    return { title: native.status === 'completed' ? 'Changed files' : native.status === 'failed' || native.status === 'declined' ? 'File changes not completed' : 'Requested file changes',
      preview: `${sections.length} ${sections.length === 1 ? 'file' : 'files'}`, rawInputsPlacement: 'after', sections: sections.length ? sections : raw.sections };
  }
  return raw;
}
