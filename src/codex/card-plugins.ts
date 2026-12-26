import { argumentRecord, definePresentationPlugin, rawToolPresentation, shellPresentation, displayFilePath,
  type CardPlugin, type CardPresentation, type ToolCardData } from '@nimrod/cards';
import { mountWebSearchCard, paintCollapsedSearch } from './web-search-card';

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && argumentRecord(value) !== undefined;
/** Native Codex tool records use the same public presentation components as plugins. */
export const codexToolPlugin: CardPlugin = Object.assign(definePresentationPlugin<ToolCardData>({
  id: 'nimrod.codex.tool', supports: data => data.source?.backend === 'codex',
  mount(context) {
    const preview = context.toolImagePreview?.();
    return { update: (data, state) => preview?.update() ?? codexToolPresentation(data, context.projectDirectory, state.summaryOnly), dispose() { preview?.dispose(); } };
  },
}), { allTools: true as const, targets: [{ backend: 'codex' }] });

export const codexWebSearchPlugin: CardPlugin = {
  apiVersion: 2, lazyBody: true, id: 'nimrod.codex.web-search', tools: ['websearch'], targets: [{ backend: 'codex' }], supports: data => data.source?.backend === 'codex',
  mount(context) {
    const memory = { needle: '', expanded: false };
    let search: ReturnType<typeof mountWebSearchCard> | undefined;
    let clearHeader: (() => void) | undefined;
    return {
      update(data, state) {
        clearHeader?.(); clearHeader = undefined;
        const native = data.native;
        if (isRecord(native) && native.type === 'webSearch'
          && (native.action == null || isRecord(native.action) && native.action.type === 'search')) {
          if (state.summaryOnly) {
            search?.dispose(); search = undefined;
            clearHeader = paintCollapsedSearch(context, native, !state.streaming && !data.isError && data.uiPhase !== 'stopped');
          } else (search ??= mountWebSearchCard(context, memory)).update(data, state.streaming);
        } else {
          search?.dispose(); search = undefined;
          context.renderPresentation(rawToolPresentation(data));
        }
      },
      dispose() { clearHeader?.(); search?.dispose(); },
    };
  },
};

export function codexCards(data: Readonly<ToolCardData>): CardPlugin {
  return data.name === 'webSearch' ? codexWebSearchPlugin : codexToolPlugin;
}

function codexToolPresentation(data: Readonly<ToolCardData>, projectDirectory?: string, summaryOnly = false): CardPresentation {
  const native = isRecord(data.native) ? data.native : {};
  const raw = rawToolPresentation(data);
  if (native.type === 'imageGeneration') {
    return { ...raw, title: 'Generate image', sections: [], rawOutputDisclosure: true,
      preview: !data.isError && data.uiPhase !== 'stopped' && data.toolStatus === 'result' && native.status === 'completed'
        ? 'Preview unavailable' : undefined };
  }
  if (native.type === 'commandExecution') {
    if (summaryOnly) return shellPresentation({ title: 'Run command', command: typeof native.command === 'string' ? native.command : undefined, sections: [] });
    // Codex owns the aggregated final snapshot and exit status; no Copilot preview parsing.
    const exit = ['finished', 'result'].includes(data.toolStatus || '') && Number.isSafeInteger(native.exitCode) && native.exitCode !== 0
      ? `Exit code ${native.exitCode}` : undefined;
    const sections = exit ? [{ key: 'result', label: 'Command output',
      text: `${data.resultOutput || data.executionOutput || ''}\x1b[0m${data.resultOutput || data.executionOutput ? '\n\n' : ''}${exit}` }] : raw.sections;
    return shellPresentation({ title: 'Run command', command: typeof native.command === 'string' ? native.command : undefined, sections });
  }
  if (native.type === 'fileChange' && Array.isArray(native.changes)) {
    const files = native.changes.filter(isRecord).filter(change => typeof change.path === 'string' && typeof change.diff === 'string');
    const sections: CardPresentation['sections'] = summaryOnly ? [] : files.map((change, index) => ({ key: `file:${index}`, label: displayFilePath(change.path as string, projectDirectory), text: change.diff as string, format: 'diff' as const }));
    // Only server terminal status claims application. Pending changes remain requested edits.
    return { title: native.status === 'completed' ? 'Changed files' : native.status === 'failed' || native.status === 'declined' ? 'File changes not completed' : 'Requested file changes',
      preview: `${files.length} ${files.length === 1 ? 'file' : 'files'}`, rawInputsPlacement: 'after', sections: summaryOnly || sections.length ? sections : raw.sections };
  }
  return raw;
}
