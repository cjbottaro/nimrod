// Loaded for Nimrod-owned session processes only. Pi owns prompt assembly and history.
interface PromptEvent {
  systemPrompt: string;
  systemPromptOptions?: { sections: Record<string, string> };
}

export default function displayGuidance(pi: {
  on(name: 'before_agent_start', listener: (event: PromptEvent, context: { mode: string }) => { systemPrompt: string } | void): unknown;
}): void {
  const instructions = process.env.NIMROD_PI_DISPLAY_INSTRUCTIONS;
  if (!instructions) return;
  pi.on('before_agent_start', (event, context) => {
    if (context.mode !== 'rpc') return;
    if (event.systemPromptOptions?.sections) event.systemPromptOptions.sections.nimrod_display = instructions;
    else return { systemPrompt: `${event.systemPrompt}\n\n${instructions}` };
  });
}
