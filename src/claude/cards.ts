import type { HarnessCardRenderer } from '../card-renderers';
import { genericCards } from '../card-renderers';
import { argumentRecord, defineToolPlugin, firstString, normalizedToolName, rawToolPresentation, shellPresentation } from '../card-plugin-ui';

const bash = defineToolPlugin('claude.bash', ['bash'], (data) => {
  const raw = rawToolPresentation(data);
  const native = argumentRecord(data.native);
  const presentation = shellPresentation({ ...raw, command: firstString(argumentRecord(data.arguments), ['command']) });
  // Keep the SDK's structured result inspectable without treating it as console output.
  return native && Object.hasOwn(native, 'result')
    ? { ...presentation, sections: [...presentation.sections, { key: 'native', label: 'Native details', text: JSON.stringify(native, null, 2) }] }
    : presentation;
});

const files = ['edit', 'write'];
const fileEdit = defineToolPlugin('claude.file-edit', files, (data) => {
  const raw = rawToolPresentation(data);
  const result = argumentRecord(argumentRecord(data.native)?.result);
  const path = argumentRecord(data.arguments)?.file_path;
  const preview = typeof path === 'string' ? path : undefined;
  if (!Array.isArray(result?.structuredPatch) || data.isError) return { ...raw, preview };
  const hunks: string[] = [];
  for (const part of result.structuredPatch) {
    const hunk = argumentRecord(part);
    if (
      !hunk ||
      ![hunk.oldStart, hunk.oldLines, hunk.newStart, hunk.newLines].every(Number.isSafeInteger) ||
      !Array.isArray(hunk.lines) ||
      !hunk.lines.every((line) => typeof line === 'string')
    )
      return { ...raw, preview };
    hunks.push(`@@ -${hunk.oldStart},${hunk.oldLines} +${hunk.newStart},${hunk.newLines} @@\n${hunk.lines.join('\n')}`);
  }
  return {
    ...raw,
    preview,
    rawOutputDisclosure: true,
    sections: hunks.length
      ? [{ key: 'patch', label: 'Reported changes', format: 'diff', text: hunks.join('\n') }]
      : raw.sections,
  };
});

export const claudeCards: HarnessCardRenderer = (data) =>
  bash.supports(data) ? bash : files.includes(normalizedToolName(data.name)) ? fileEdit : genericCards(data);
