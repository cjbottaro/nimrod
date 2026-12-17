import type { ActionId } from '../src/keybindings';

// Explicit contract, independent of the registry's current default arrays.
export const INTENTIONALLY_UNBOUND_ACTIONS = [
  'minimize-window',
  'toggle-maximize-window',
  'close-window',
  'about',
  'new-with-harness',
  'temporary-with-harness',
  'pin',
  'browse-skills',
  'session-notes',
  'recover-draft',
  'capture-performance',
  'reload-customizations',
  'customize-nimrod',
  'select-theme',
  'mcp',
  'mode',
  'context-window',
  'cancel-configuration',
  'permissions',
  'keybindings',
  'enable-project-extension',
  'disable-project-extension',
  'project-extension-keybindings',
] as const satisfies readonly ActionId[];
