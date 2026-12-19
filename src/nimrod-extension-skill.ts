import { findCommand, type CommandCatalog, type SlashCommand } from './session-commands';

export const NIMROD_EXTENSION_COMMAND = 'nimrod-extension';
const skill: SlashCommand = {
  name: NIMROD_EXTENSION_COMMAND,
  source: 'Skill',
  description: 'Create or edit a Nimrod extension',
  input: { hint: 'what to create or change' },
};

export function nimrodExtensionAvailable(catalog?: CommandCatalog): boolean {
  // Native commands and aliases keep ownership of conflicting spellings.
  return !catalog || !findCommand(catalog.commands, skill.name);
}

const augmented = new WeakMap<CommandCatalog, CommandCatalog>();
export function withNimrodExtensionSkill(catalog: CommandCatalog): CommandCatalog {
  if (!nimrodExtensionAvailable(catalog)) return catalog;
  let result = augmented.get(catalog);
  if (!result) {
    result = { ...catalog, commands: [...catalog.commands, skill] };
    augmented.set(catalog, result);
  }
  return result;
}

/** Consume one separating whitespace character, never trim the request. */
export function nimrodExtensionRequest(text: string): string | undefined {
  const match = /^\/nimrod-extension(?:\s([\s\S]*))?$/i.exec(text.trimStart());
  return match ? match[1] ?? '' : undefined;
}
