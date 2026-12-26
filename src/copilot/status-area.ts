import type { StatusAreaCapabilities, StatusAreaSnapshot } from '../status-area';
import { presentCopilotUsage, type CopilotUsage } from './usage';

const capabilities: StatusAreaCapabilities = { metrics: { label: 'Copilot-reported usage' } };
const modeLabel = (mode?: string) => mode === 'plan' ? 'Plan' : mode === 'autopilot' ? 'Autopilot' : 'Interactive';
const permissionLabels: Readonly<Record<string, string>> = { manual: 'Manual', assisted: 'Assisted', 'allow-all': 'Allow all' };
export interface CopilotStatusAreaState {
  readonly permissionMode?: string;
  readonly canChangePermissions?: boolean;
  readonly model?: string;
  readonly effort?: string;
  readonly mode?: string;
  readonly supportsModel: boolean;
  readonly supportsThinking: boolean;
  readonly supportsMode: boolean;
  readonly supportsContext: boolean;
  /** Whether the connected session accepts configuration intent (including deferred changes). */
  readonly available: boolean;
  readonly usage?: CopilotUsage;
  readonly quota?: StatusAreaSnapshot['quota'];
  /** Catalog prompt budget for the reported tier, or a standard-tier preview; never measured usage. */
  readonly advertisedContextLimit?: number;
  readonly contextTier?: string;
}

export function createCopilotStatusArea(): (state: CopilotStatusAreaState) => StatusAreaSnapshot {
  let previous: CopilotStatusAreaState | undefined;
  let snapshot: StatusAreaSnapshot | undefined;
  return state => {
    let controls = snapshot?.controls;
    if (!previous || previous.model !== state.model || previous.effort !== state.effort || previous.mode !== state.mode
      || previous.permissionMode !== state.permissionMode || previous.canChangePermissions !== state.canChangePermissions
      || previous.supportsModel !== state.supportsModel || previous.supportsThinking !== state.supportsThinking
      || previous.supportsMode !== state.supportsMode || previous.available !== state.available) {
      const disabled = !state.available;
      controls = [
        ...(state.supportsModel ? [{ id: 'model', label: state.model || 'default model', title: 'Select Copilot model', disabled }] : []),
        ...(state.supportsThinking || state.supportsModel && !state.model ? [{ id: 'thinking', label: state.effort || 'default effort',
          title: state.supportsThinking ? 'Select Copilot reasoning effort' : 'Select a model to choose Copilot reasoning effort', disabled }] : []),
        ...(state.supportsMode && state.mode ? [{ id: 'mode', label: modeLabel(state.mode), title: `Copilot execution mode: ${modeLabel(state.mode)}`, disabled }] : []),
        ...(state.permissionMode && Object.hasOwn(permissionLabels, state.permissionMode) ? [{ id: 'permissions',
          label: permissionLabels[state.permissionMode]!, title: `Copilot permission mode: ${permissionLabels[state.permissionMode]}`, disabled, readOnly: !state.canChangePermissions }] : []),
      ];
    }
    const usage = previous && previous.usage === state.usage && previous.supportsContext === state.supportsContext
      && previous.advertisedContextLimit === state.advertisedContextLimit && previous.contextTier === state.contextTier
      ? { metrics: snapshot?.metrics, metricParts: snapshot?.metricParts, metricsTitle: snapshot?.metricsTitle }
      : presentCopilotUsage(state.usage, state.supportsContext, state.advertisedContextLimit, state.contextTier);
    if (!snapshot || snapshot.controls !== controls || snapshot.metrics !== usage.metrics || snapshot.metricParts !== usage.metricParts
      || snapshot.metricsTitle !== usage.metricsTitle || snapshot.quota !== state.quota)
      snapshot = { capabilities, controlsLabel: 'Copilot configuration', controls: controls || [], ...usage, quota: state.quota };
    previous = state;
    return snapshot;
  };
}
