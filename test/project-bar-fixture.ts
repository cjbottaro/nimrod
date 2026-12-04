import { readFileSync } from 'node:fs';

// Standalone controller tests don't boot the app's template runtime. Mount the
// bundled Project bar markup and supply the action IDs those controllers use.
export function mountProjectBarFixture(document: Document): void {
  const bar = document.createElement('header');
  bar.id = 'workspace-bar';
  document.getElementById('workspace-shell')!.prepend(bar);
  bar.innerHTML = readFileSync('src/ui-templates/project-bar.html', 'utf8');
  bar.querySelector('[data-nimrod-action="settings"]')!.id = 'open-settings';
}
