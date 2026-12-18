/** Runtime surface of @nimrod/sdk. Never import UI code or IPC here. */
import type { ExtensionModule } from './extension-api';
export type * from './extension-api';

export const sdkVersion = 2 as const;

/** Give plain JavaScript and TypeScript authors one contextually typed entry. */
export function defineExtension(module: ExtensionModule): ExtensionModule {
  return module;
}
