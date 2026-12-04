import { PermissionPicker } from '../permission-picker';
import type { HarnessSessionHost } from '../harness-host';
import type { AcpPermissionRequest } from './client';
import { renderPermissionDetails } from './tool-state';

export function acpPermissions(host: HarnessSessionHost, label: string) {
  const { ui, effects, lifetime } = host;
  const canPresent = () => lifetime.current() && !lifetime.closing() && ui.canPresent();
  const picker = new PermissionPicker<string | undefined>({
    canPresent, changed: effects.input,
    start: dismiss => ui.palette.startRetainedSelection(`${label} permission`, dismiss),
    banner(count, review) {
      if (!count) { effects.resolve('permission'); return; }
      effects.notice({ id: 'permission', operation: `${label} permission`,
        message: `Waiting for permission · ${count} ${count === 1 ? 'request' : 'requests'}`,
        presentation: 'pending-action', severity: 'info', dismissible: false,
        actions: [{ label: 'Review requests', enabled: canPresent, run: review }] });
    },
  });
  return {
    request(request: AcpPermissionRequest, signal: AbortSignal) {
      if (signal.aborted || !lifetime.current() || lifetime.closing()) return Promise.resolve(undefined);
      const result = picker.request(renderPermissionDetails(ui.document, request.toolCall), [
        ...request.options.map(option => ({ id: 'option:' + option.optionId, label: option.name, detail: option.kind, value: option.optionId })),
        { id: 'cancel', label: 'Cancel request', value: undefined },
      ], signal);
      if (host.ownership.token) effects.attention('input', host.ownership.token, label, undefined, signal);
      return result;
    },
    setActive: (active: boolean) => picker.setActive(active),
    dispose: () => picker.dispose(),
  };
}
