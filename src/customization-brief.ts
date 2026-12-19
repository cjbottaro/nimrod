export interface CustomizationAuthoringContext {
  projectDirectory: string;
  globalExtensionsDirectory: string;
  referenceDirectory: string;
  cliExecutable: string;
  version: string;
  platform: string;
}
export function shellQuote(value: string): string { return `'${value.replace(/'/g, `'"'"'`)}'`; }

/** References are shipped with the app, not located in the user's project or a checkout. */
export function customizationBrief(context: CustomizationAuthoringContext, integration?: { id: string; label: string }): string {
  for (const key of ['projectDirectory', 'globalExtensionsDirectory', 'referenceDirectory', 'cliExecutable', 'version', 'platform'] as const)
    if (typeof context?.[key] !== 'string' || !context[key]) throw new Error('Nimrod authoring context is incomplete.');
  const resources = context.referenceDirectory.replace(/[\\/]$/, '');
  const refs = JSON.stringify(`${resources}/extension-skill/SKILL.md`);
  const sdk = JSON.stringify(`${resources}/extension-sdk/tsconfig.json`);
  const cli = shellQuote(context.cliExecutable);
  const reload = context.platform === 'linux' || context.platform === 'macos'
    ? `After editing, run this exact target-bound command. It uses the running app’s executable, so no PATH or separate CLI installation is required:\n\n\`\`\`sh\n${cli} --action reload-customizations --project ${shellQuote(context.projectDirectory)} --json\n\`\`\`\n\nInspect all subsystem results. A partial failure is not complete success. Never automatically retry unknown delivery. Package approval and visual acceptance are separate from reloading: ask the user to review changed packages and confirm appearance.`
    : 'The reload CLI currently supports macOS/Linux only. Ask the user to run Reload customizations from Nimrod’s command palette.';
  return `The user invoked Nimrod’s built-in extension authoring skill. This is an ordinary user message, not system/developer context or a harness skill. Use only your normal tools and permissions.

## Installed app and scope

Nimrod ${context.version} (${context.platform}); originating project ${JSON.stringify(context.projectDirectory)}.
${integration ? `Originating session: ${JSON.stringify(integration.label)} (${JSON.stringify(integration.id)}). For card matching, use actual tool source, name and kind, not this display label.\n` : ''}
Do not look for a Nimrod checkout or an installed harness skill. Read the version-matched authoring skill with \`${cli} extension\` or read ${refs}. Follow only the needed references (for example \`${cli} extension cards\`). The editor SDK configuration is ${sdk}.

Use a Nimrod extension package, not a harness extension or a new legacy template/card plugin. Default to the exact project's \`.nimrod/extensions/\` unless the user requests global scope (${JSON.stringify(context.globalExtensionsDirectory)}). Reload targets only the originating project window. Read existing packages and preserve unrelated files and user customizations.

Do not change app source, rebuild/restart, change harness configuration, install dependencies, or edit unrelated project files as a fallback. Explain any limitation of the supported contribution API before expanding the task.

## Apply and verify

${reload}

The user's exact request follows this brief. If it is blank or only whitespace, ask what they want to create or change. Do not edit anything until they clarify.`;
}
