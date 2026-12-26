import { definePresentationPlugin, rawToolPresentation, shellPresentation, argumentRecord, firstString,
  type CardPlugin, type CardUpdateState, type ToolCardData } from '@nimrod/cards';

export function acpToolPresentation(data: Readonly<ToolCardData>, state?: Readonly<CardUpdateState>) {
  const raw = rawToolPresentation(data);
  return data.kind === 'execute' ? shellPresentation({ title: raw.title,
    command: firstString(argumentRecord(data.arguments), ['command', 'cmd', 'script']), sections: state?.summaryOnly ? [] : raw.sections }) : raw;
}

/** Standards-based fallback without agent-specific schemas or installation. */
export const acpToolPlugin = acpToolRenderer('acp');
export function acpToolRenderer(backend: string): CardPlugin {
  return Object.assign(definePresentationPlugin<ToolCardData>({
    id: `nimrod.${backend}.tool`, supports: data => data.source?.backend === backend,
    mount: () => ({ update: acpToolPresentation, dispose() {} }),
  }), { allTools: true as const, targets: [{ backend }] });
}
