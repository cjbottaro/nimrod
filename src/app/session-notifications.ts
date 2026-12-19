import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import type { HarnessSessionEffects } from '../harness-host';
import { notificationPreview, sessionNotifications, type NotificationDispatch, type NotificationClick } from '../notifications';
import { locked, blocked, type Tab, type ProjectWindow } from './project-session';

interface NotificationHost {
  enabled(): boolean;
  error(message: string): void;
  progress(message: string): void;
  updateTab(tab: Tab): void;
  beginNavigation(): () => boolean;
  show(tab: Tab): void;
}

/** The runtime token is required for both delivery and click-through. Native
 * focus is asynchronous; navigation elsewhere supersedes a pending click. */
export function projectNotifications(scope: ProjectWindow, host: NotificationHost) {
  const { tabs } = scope;
  const previewResponse = notificationPreview(window);
  const notifySession = sessionNotifications({
    focused: () => getCurrentWindow().isFocused(),
    prepare: () => invoke('prepare_notifications'),
    send: (kind, target) => invoke<NotificationDispatch>('notify_session', { kind, session: target.session, target: target.target, selected: target.selected(), ...(target.preview ? { preview: target.preview } : {}) }),
  }, host.enabled, host.error, host.progress);

  function attention(tab: Tab, current: () => boolean, selected: () => boolean): HarnessSessionEffects['attention'] {
    return (kind, token, label, response, signal) => {
      const valid = () => current() && tab.token === token && !tab.closing && !tab.reloading && !tab.deleting && !signal?.aborted && (kind === 'failed' || !tab.ended);
      if (!valid()) return;
      if (kind === 'failed') tab.failed = true;
      else if (kind === 'completed' && (!selected() || scope.settingsOpen)) tab.unread = true;
      host.updateTab(tab);
      void notifySession(kind, { valid, selected: () => selected() && !scope.settingsOpen, session: label,
        target: { session: tab.id, token }, preview: kind === 'completed' ? previewResponse(response) : undefined });
    };
  }

  function listenForClicks() {
    // A global (Any-target) listener also receives emit_to events for OTHER windows.
    return listen<NotificationClick>('nimrod-notification-click', event => {
      const target = event.payload;
      const tab = tabs.find(tab => tab.id === target?.session && tab.token === target?.token);
      const valid = () => scope.ready && !scope.unloading && !!tab && tabs.includes(tab) && tab.token === target.token &&
        !tab.starting && !tab.closing && !tab.reloading && !tab.deleting && !locked(tab) && !blocked(tab);
      if (!valid()) return;
      const current = host.beginNavigation();
      void (async () => {
        try { await invoke('focus_notification_window'); }
        catch (error) { host.error(`Could not focus notification window: ${String(error)}`); }
        if (!current() || !valid() || !tab) return;
        host.show(tab);
        tab.view.scrollToBottom();
      })();
    }, { target: { kind: 'WebviewWindow', label: getCurrentWindow().label } });
  }

  return { attention, listenForClicks };
}
