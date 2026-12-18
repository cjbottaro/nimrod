// Bundled contribution. Installed extensions import these same components from @nimrod/layout.
import { Action, Group, SidebarLayout, Slot, Value } from '@nimrod/layout';

export function activate() {
  return { layout, projectBar };
}

function layout() {
  return <div class="default-workspace">
    <Slot name="project-bar" />
    <SidebarLayout class="sidebar-layout">
      <Slot name="session-sidebar" />
      <Slot name="sidebar-resizer" />
      <Slot name="content" />
    </SidebarLayout>
  </div>;
}

function projectBar() {
  return <div class="project-bar-content">
    <div class="project-bar-left">
      <Action name="sidebar" class="secondary">☰</Action>
      <Group as="div" class="project-bar-project" part="project-identity" title="project.path">
        <Value part="project-name" name="project.name" />
        <Value part="workspace-label" name="project.parent" />
        <Action name="settings">
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/></svg>
        </Action>
      </Group>
    </div>
    <Group part="project-session" visible="session.present" title="session.title">
      <Value part="project-session-name" name="session.title" />
    </Group>
    <div class="project-bar-right">
      <Value part="mode-badge" name="session.badge" title="session.badgeTitle" />
      <Action name="reload" class="secondary">
        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><path d="M20 7v5h-5"/><path d="M20 12a8 8 0 1 0-2.3 5.7M20 7v5"/></svg>
      </Action>
      <Action name="delete">
        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7M14 10v7"/></svg>
      </Action>
    </div>
  </div>;
}
