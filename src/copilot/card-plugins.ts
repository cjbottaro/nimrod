import { copilotToolResult } from './tool-result';
import { createPatchPresentation } from './patch-card';
import { definePresentationPlugin, rawToolPresentation, shellPresentation, consoleOutputSuffix, fileReadPresentation, searchPresentation, argumentRecord, firstString, webUrl, displayWebUrl, markdownWebLink, questionAnswerPresentation, webSearchPresentation, webFetchPresentation, type WebSource, namedToolPresentation, codeSearchText, type CodeSearchFile, type CardPlugin, type CardPresentation, type CardSection, type CardPluginContext, type ToolCardData } from '@nimrod/cards';

function isCopilot(data: Readonly<ToolCardData>): boolean {
  return data.source?.backend === 'copilot-sdk' && ['copilot', 'copilot-cli'].includes((data.source?.agent || '').toLowerCase());
}
function object(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}
function requestedRange(value: unknown): string | undefined {
  if (!Array.isArray(value) || value.length !== 2) return;
  const [start, end] = value;
  if (!Number.isSafeInteger(start) || start < 1 || !Number.isSafeInteger(end)) return;
  if (end === -1) return `from line ${start}`;
  if (end < start) return;
  return start === end ? `line ${start}` : `lines ${start}–${end}`;
}
function searchScope(value: unknown): string | string[] | undefined {
  if (typeof value === 'string' && value.trim()) return value;
  if (Array.isArray(value) && value.length && value.every(path => typeof path === 'string' && path.trim())) return value as string[];
}

// Callbacks receive immutable snapshots. Reuse the existing flattened string after checking it
// once per SDK result object, avoiding repeated serialization on lifecycle-only updates.
const serializedOutputs = new WeakMap<object, string>();
function copilotSections(data: Readonly<ToolCardData>): CardPresentation['sections'] {
  const sections = rawToolPresentation(data).sections;
  if (data.isError) {
    const errors = sections.map(section => section.key === 'result' ? { ...section, label: 'Error', format: 'text' as const } : section);
    const complete = object(object(data.native)?.['tool.execution_complete']);
    const error = object(complete?.error), result = object(complete?.result);
    const message = typeof error?.message === 'string' ? error.message : typeof result?.message === 'string' ? result.message : undefined;
    const expected = error ? serializedOutputs.get(error) ?? JSON.stringify(error, null, 2) : result ? serializedOutputs.get(result) ?? copilotToolResult(result) : undefined;
    if (message !== undefined && expected !== undefined) {
      if (error) serializedOutputs.set(error, expected); else if (result) serializedOutputs.set(result, expected);
      return errors.map(section => section.key === 'result' && section.text === expected ? { ...section, text: message } : section);
    }
    return errors;
  }
  const native = nativeResult(data);
  return native?.text !== undefined ? sections.map(section => section.key === 'result' && section.text === native.source ? { ...section, text: native.text as string } : section) : sections;
}

/** Only transform the exact current native result; unrelated live/standard output stays intact. */
function nativeResult(data: Readonly<ToolCardData>): { output: Record<string, unknown>; source: string; text?: string } | undefined {
  const native = object(data.native);
  const output = object(object(native?.['tool.execution_complete'])?.result);
  const source = rawToolPresentation(data).sections.find(section => section.key === 'result')?.text;
  if (!native || !output || source === undefined) return;
  const literal = serializedOutputs.get(output) ?? copilotToolResult(output);
  if (source !== literal) return;
  serializedOutputs.set(output, literal);
  return { output, source, text: typeof output.content === 'string' ? output.content : typeof output.detailedContent === 'string' ? output.detailedContent : undefined };
}
interface SearchAnswer { text: string; sources: WebSource[]; }
const searchAnswers = new WeakMap<object, SearchAnswer | null>();
function searchAnswer(value: unknown): SearchAnswer | undefined {
  const structured = object(value);
  if (!structured) return;
  if (searchAnswers.has(structured)) return searchAnswers.get(structured) || undefined;
  const text = object(structured.text);
  if (structured.type !== 'output_text' || typeof text?.value !== 'string') { searchAnswers.set(structured, null); return; }
  const answer = text.value, sources: WebSource[] = [], sourceIds = new Map<string, number>();
  const replacements: { start: number; end: number; text: string }[] = [];
  let codePointOffsets: number[] | undefined;
  for (const annotation of Array.isArray(text.annotations) ? text.annotations : []) {
    const item = object(annotation), citation = object(item?.url_citation), url = webUrl(citation?.url);
    if (!item || !citation || !url) continue;
    let number = sourceIds.get(url);
    if (number === undefined) {
      sources.push({ url, title: typeof citation.title === 'string' && citation.title.trim() ? citation.title : new URL(url).hostname });
      number = sources.length; sourceIds.set(url, number);
    }
    const rawStart = item.start_index, rawEnd = item.end_index;
    if (typeof rawStart !== 'number' || typeof rawEnd !== 'number' || !Number.isSafeInteger(rawStart) || !Number.isSafeInteger(rawEnd) || rawStart < 0 || rawEnd <= rawStart) continue;
    let start = rawStart, end = rawEnd;
    const marker = /^【[^【】\r\n]+†source】$/;
    if (!marker.test(answer.slice(start, end))) {
      // Some producers count Unicode code points rather than JavaScript UTF-16 units.
      if (!codePointOffsets) {
        codePointOffsets = [0];
        for (const point of answer) codePointOffsets.push(codePointOffsets[codePointOffsets.length - 1] + point.length);
      }
      if (end >= codePointOffsets.length) continue;
      const mappedStart = codePointOffsets[start], mappedEnd = codePointOffsets[end];
      if (!marker.test(answer.slice(mappedStart, mappedEnd))) continue;
      start = mappedStart; end = mappedEnd;
    }
    if (end <= answer.length) replacements.push({ start, end, text: markdownWebLink(`[${number}]`, url) });
  }
  replacements.sort((a, b) => a.start - b.start);
  let result = '', position = 0;
  for (const replacement of replacements) {
    if (replacement.start < position) continue;
    result += answer.slice(position, replacement.start) + replacement.text; position = replacement.end;
  }
  const parsed = { text: result + answer.slice(position), sources };
  searchAnswers.set(structured, parsed); return parsed;
}
function webSearch(data: Readonly<ToolCardData>, query: string): CardPresentation {
  const raw = { ...rawToolPresentation(data), sections: data.isError ? copilotSections(data) : rawToolPresentation(data).sections }, native = !data.isError ? nativeResult(data) : undefined;
  const answer = native?.text !== undefined ? searchAnswer(native.output.structuredContent) : undefined;
  const sections = answer ? raw.sections.map(section => section.key === 'result' && section.text === native!.source
    ? { ...section, label: 'Answer', text: answer.text, format: 'markdown' as const, webLinks: true } : section) : raw.sections;
  return webSearchPresentation({ query, sections, sources: answer?.sources });
}
function fetchSections(data: Readonly<ToolCardData>, requestedUrl: string): CardPresentation['sections'] {
  if (data.isError) return copilotSections(data);
  const sections = rawToolPresentation(data).sections, native = nativeResult(data);
  if (!native) return sections;
  if (native.text === undefined) return sections;
  let text = native.text;
  const rawPrefix = /^Content type [^\r\n]+ cannot be simplified to markdown\. Here is the raw content:\r?\n/.exec(text);
  if (rawPrefix) text = text.slice(rawPrefix[0].length);
  const header = /^Contents of (https?:\/\/\S+?)(?: \(redirected from (https?:\/\/\S+?)\))?:\r?\n/.exec(text);
  const url = webUrl(header?.[1]), from = webUrl(header?.[2]);
  if (!header || !url || (url !== requestedUrl && from !== requestedUrl)) return sections;
  text = text.slice(header[0].length);
  const partial = /\n*<note>(Content truncated\. Call the fetch tool with a start_index of \d+ to get more content\.)<\/note>\s*$/.exec(text);
  if (partial) text = text.slice(0, partial.index);
  const result: CardSection[] = [];
  result.push({ key: url !== requestedUrl ? 'fetch-redirect' : 'fetch-source', label: url !== requestedUrl ? 'Redirected to' : 'Page', text: markdownWebLink(displayWebUrl(url), url), format: 'markdown', webLinks: true });
  result.push({ key: 'result', label: rawPrefix ? 'Raw content' : 'Content', text, format: rawPrefix ? 'text' : 'markdown',
    ...(rawPrefix ? {} : { webLinks: true, baseUrl: url }) });
  if (partial) result.push({ key: 'fetch-partial', label: 'Partial content', text: partial[1] });
  return sections.flatMap(section => section.key === 'result' && section.text === native.source ? result : [section]);
}

const repositoryResults = new WeakMap<object, string | null>();
function repositoryResult(output: Record<string, unknown>): string | undefined {
  if (repositoryResults.has(output)) return repositoryResults.get(output) ?? undefined;
  const structured = object(output.structuredContent);
  if (!structured || !Array.isArray(structured.items)) { repositoryResults.set(output, null); return; }
  const files: CodeSearchFile[] = [];
  for (const item of structured.items) {
    const file = object(item);
    if (!file || typeof file.path !== 'string' || !file.path || file.text_matches !== undefined && !Array.isArray(file.text_matches)) { repositoryResults.set(output, null); return; }
    const fragments: string[] = [];
    for (const match of (file.text_matches as unknown[] | undefined) || []) {
      const fragment = object(match)?.fragment;
      if (typeof fragment !== 'string') { repositoryResults.set(output, null); return; }
      fragments.push(fragment);
    }
    files.push({ path: file.path, fragments });
  }
  const text = codeSearchText({ files, totalCount: typeof structured.total_count === 'number' ? structured.total_count : undefined, incomplete: structured.incomplete_results === true,
    notice: typeof output.content === 'string' && output.content.startsWith('Output too large to read at once (') && output.content.includes('Saved to:') ? 'Agent text preview was clipped; showing structured results.' : undefined });
  repositoryResults.set(output, text); return text;
}
/** Compact only the CLI's exact write-report shape; SELECT/unknown output stays literal. */
function sqlResultText(text: string): string {
  if (!/^Executed \d+ statement\(s\):(?:\n\n\d+\. (?:UPDATE|INSERT|DELETE)\n   \d+ row\(s\) (?:updated|inserted|deleted)\.)+$/.test(text)) return text;
  return Array.from(text.matchAll(/(\d+)\. (UPDATE|INSERT|DELETE)\n   (\d+) row\(s\) (updated|inserted|deleted)\./g),
    match => `${match[1]}. ${match[2]} — ${match[3]} ${match[3] === '1' ? 'row' : 'rows'} ${match[4]}`).join('\n');
}
/** Native SQL presentation only: never parse queries or reconstruct task/database state. */
function sqlPresentation(data: Readonly<ToolCardData>, input: Record<string, unknown> | undefined, summaryOnly: boolean): CardPresentation | undefined {
  const start = object(object(data.native)?.['tool.execution_start']);
  if (data.name !== 'sql' || start?.mcpServerName !== undefined || start?.mcpToolName !== undefined || typeof input?.query !== 'string' || !input.query.trim()) return;
  if (summaryOnly) return namedToolPresentation({ title: 'SQL', preview: firstString(input, ['description']), sections: [] });
  const complete = object(object(data.native)?.['tool.execution_complete']);
  const native = !data.isError && !data.uiPhase && ['finished', 'result'].includes(data.toolStatus || '') && complete?.success === true ? nativeResult(data) : undefined;
  const metrics = native?.text !== undefined ? object(object(complete?.toolTelemetry)?.metrics) : undefined;
  const counts: string[] = [];
  for (const [key, singular, plural] of [['statementCount', 'statement', 'statements'], ['rowsAffected', 'row affected', 'rows affected'], ['rowsReturned', 'row returned', 'rows returned']]) {
    const count = metrics?.[key];
    if (typeof count === 'number' && Number.isSafeInteger(count) && count >= 0) counts.push(`${count} ${count === 1 ? singular : plural}`);
  }
  const sections = data.isError ? copilotSections(data) : rawToolPresentation(data).sections;
  // Fence length is derived from the literal query, so SQL containing Markdown cannot
  // escape its code block. This is display-only, not a SQL formatter/parser.
  let fenceLength = 3;
  for (const match of input.query.matchAll(/`+/g)) fenceLength = Math.max(fenceLength, match[0].length + 1);
  const fence = '`'.repeat(fenceLength);
  return namedToolPresentation({ title: 'SQL', preview: firstString(input, ['description']), sections: [
    ...sections.map(section => {
      if (section.key !== 'result') return section;
      const result = native?.text !== undefined && section.text === native.source
        ? { ...section, label: ['Results', ...counts].join(' · '), text: sqlResultText(native.text), format: 'text' as const } : section;
      return result;
    }),
    { key: 'sql-query', label: 'Query', text: `${fence}sql\n${input.query}\n${fence}`, format: 'markdown' },
  ] });
}
/** Completed questions are a read-only transcript exchange, never a second decision surface. */
function questionPresentation(data: Readonly<ToolCardData>, input: Record<string, unknown> | undefined, summaryOnly: boolean): CardPresentation | undefined {
  if (data.name !== 'ask_user' || data.isError || data.uiPhase || !['finished', 'result'].includes(data.toolStatus || '')) return;
  const complete = object(object(data.native)?.['tool.execution_complete']);
  if (complete?.success !== true) return;
  const question = firstString(input, ['question', 'message']);
  const native = nativeResult(data);
  if (!question?.trim() || !native?.text) return;
  const properties = object(object(input?.requestedSchema)?.properties);
  const detail = properties && typeof native.output.detailedContent === 'string' ? native.output.detailedContent : undefined;
  const text = detail?.startsWith('User responded:\n') ? detail : native.text;
  const prefix = /^User (?:selected|responded):(?: |\r?\n)/.exec(text);
  if (!prefix) return; // Cancellation, unavailable input and unknown schemas stay literal.
  const answer = text.slice(prefix[0].length);
  if (!answer.trim()) return;
  if (summaryOnly) return questionAnswerPresentation({ question, answer, sections: [] });
  const options: string[] = [];
  if (Array.isArray(input?.choices)) {
    for (const choice of input.choices) if (typeof choice === 'string') options.push(choice);
  } else if (properties) {
    for (const [key, value] of Object.entries(properties)) {
      const field = object(value);
      if (!field) continue;
      const choices = Array.isArray(field.enum) ? field.enum.filter((choice): choice is string => typeof choice === 'string')
        : Array.isArray(field.oneOf) ? field.oneOf.flatMap(value => {
          const option = object(value);
          return typeof option?.title === 'string' ? [option.title] : typeof option?.const === 'string' ? [option.const] : [];
        }) : [];
      if (choices.length) options.push(`${typeof field.title === 'string' ? field.title : key}:\n${choices.map(choice => `  • ${choice}`).join('\n')}`);
    }
  }
  // Escape literal SDK labels before adding list markup: options are not agent-authored Markdown.
  const list = options.map(option => `1. ${option.replace(/[^\p{L}\p{N}\s]/gu, character => `&#${character.codePointAt(0)};`).replace(/\r\n|\r|\n/g, '<br>')}`).join('\n');
  return questionAnswerPresentation({ question, answer, sections: options.length ? [{ key: 'question-options', label: 'Available options', text: list, format: 'markdown' }] : [] });
}
/** A completed plan decision is read-only; its native outcome is not inferred from approval-looking prose. */
function planPresentation(data: Readonly<ToolCardData>, input: Record<string, unknown> | undefined): CardPresentation | undefined {
  if (data.name !== 'exit_plan_mode' || data.isError || data.uiPhase || !['finished', 'result'].includes(data.toolStatus || '')) return;
  const complete = object(object(data.native)?.['tool.execution_complete']);
  if (complete?.success !== true) return;
  const native = nativeResult(data);
  const outcome = native?.output.detailedContent;
  if (typeof outcome !== 'string' || !outcome.trim()) return;
  const summary = firstString(input, ['summary']);
  return questionAnswerPresentation({ question: 'Plan review', answer: outcome,
    sections: summary ? [{ key: 'plan-summary', label: 'Plan summary', text: summary, format: 'markdown' }] : [] });
}
/** One retained console viewport; final SDK summaries/metadata are not a second log. */
function shellCard(data: Readonly<ToolCardData>, command: string | undefined): CardPresentation {
  const sections = copilotSections(data);
  const native = nativeResult(data);
  const exits = Array.isArray(native?.output.contents) ? native.output.contents.map(object).filter(item => item?.type === 'shell_exit') : [];
  // Only interpret the concrete native shell-exit shape, never exit-looking command text.
  const exit = exits.length === 1 && typeof exits[0]?.shellId === 'string'
    && Number.isSafeInteger(exits[0]?.exitCode) ? exits[0] : undefined;
  const nativeText = typeof native?.output.detailedContent === 'string' ? native.output.detailedContent : native?.text;
  let final = data.resultOutput ? nativeText !== undefined && !data.isError ? nativeText
    : sections.find(section => section.key === 'result')?.text || '' : '';
  if (exit && native) {
    final = nativeText ?? (typeof exit.outputPreview === 'string' ? exit.outputPreview : '');
    const footer = `<shellId: ${exit.shellId} completed with exit code ${exit.exitCode}>`;
    const withoutTrailingNewline = final.replace(/\r?\n$/, '');
    if (withoutTrailingNewline.endsWith(footer)) final = withoutTrailingNewline.slice(0, -footer.length).replace(/\r?\n$/, '');
  }
  const live = data.executionOutput || '';
  const extension = consoleOutputSuffix(live, final);
  // Concrete shell-exit responses are agent-facing previews, not extra stdout.
  // Unknown independent final text/errors remain visible rather than being discarded.
  let text = !live ? final : extension !== undefined ? live + extension
    : !final || live.includes(final) || (exit && !data.isError) ? live : `${live}\n\n${final}`;
  if (!text && exit && typeof exit.outputPreview === 'string') text = exit.outputPreview;
  if (exit && exit.exitCode !== 0) text += `${text ? '\n\n' : ''}Exit code ${exit.exitCode}`;
  const output: CardSection[] = text ? [{ key: 'result', label: 'Command output', text }] : [];
  // Errors remain literal, not interpreted as terminal controls.
  return shellPresentation({ title: data.title || String(data.name || 'tool'), command, sections: output,
    format: data.isError ? 'text' : 'console' });
}

/** Late names/categories/SDK metadata update content inside the same mounted adapter. */
function copilotPresentation(data: Readonly<ToolCardData>, context: CardPluginContext, patch: ReturnType<typeof createPatchPresentation>, summaryOnly: boolean): CardPresentation {
  const raw = summaryOnly ? { title: data.title || String(data.name || 'tool'), sections: [] } : rawToolPresentation(data);
  if (!isCopilot(data)) return raw;
  const start = object(object(data.native)?.['tool.execution_start']);
  // Native apply_patch arguments are literal patch strings, not JSON records.
  const input = data.name === 'apply_patch' && start?.mcpServerName === undefined && start?.mcpToolName === undefined ? undefined : argumentRecord(data.arguments);
  const sections = !summaryOnly && data.isError ? copilotSections(data) : raw.sections;
  // Native MCP operations with a coincidentally matching name are not built-in questions.
  const decision = !start?.mcpServerName && !start?.mcpToolName ? questionPresentation(data, input, summaryOnly) ?? planPresentation(data, input) : undefined;
  if (decision) return decision;
  if (typeof start?.mcpServerName === 'string' && typeof start.mcpToolName === 'string') {
    // The built-in web search is delivered through GitHub MCP, not only as a
    // bare search-category tool. Match its concrete identity before MCP fallback.
    if (start.mcpServerName === 'github-mcp-server' && start.mcpToolName === 'web_search' && typeof input?.query === 'string') return summaryOnly ? webSearchPresentation({ query: input.query, sections: [] }) : webSearch(data, input.query);
    if (start.mcpServerName === 'github-mcp-server' && start.mcpToolName === 'search_code' && typeof input?.query === 'string') {
      const native = !summaryOnly && !data.isError ? nativeResult(data) : undefined;
      const text = native ? repositoryResult(native.output) : undefined;
      return namedToolPresentation({ title: 'GitHub code search', preview: input.query, sections: text !== undefined
        ? raw.sections.map(section => section.key === 'result' && section.text === native!.source ? { ...section, label: 'Results', text } : section) : sections });
    }
    if (start.mcpServerName === 'github-mcp-server' && start.mcpToolName === 'get_file_contents'
      && typeof input?.owner === 'string' && typeof input.repo === 'string' && typeof input.path === 'string') {
      return namedToolPresentation({ title: 'GitHub contents', preview: `${input.owner}/${input.repo}/${input.path}`, sections: summaryOnly || data.isError ? sections : copilotSections(data) });
    }
    return namedToolPresentation({ title: raw.title, preview: `${start.mcpServerName} · ${start.mcpToolName}`, sections });
  }
  if (data.name === 'apply_patch' && start?.mcpServerName === undefined && start?.mcpToolName === undefined) {
    const complete = object(object(data.native)?.['tool.execution_complete']);
    const native = !data.isError && !data.uiPhase && ['finished', 'result'].includes(data.toolStatus || '') && complete?.success === true ? nativeResult(data) : undefined;
    const detail = native?.output.detailedContent;
    const diff = typeof detail === 'string' && /^\s*diff --git /u.test(detail) ? detail : undefined;
    // The short native summary is useful beside the diff; exact rich output stays in Raw output.
    const output = diff !== undefined && native ? raw.sections.flatMap(section => {
      if (section.key !== 'result' || section.text !== native.source) return [section];
      const summary = native.output.content;
      return typeof summary === 'string' && summary.trim() ? [{ ...section, text: summary }] : [];
    }) : sections;
    return patch(data, context.projectDirectory, output, diff);
  }
  const sql = sqlPresentation(data, input, summaryOnly);
  if (sql) return sql;
  if (data.kind === 'execute') {
    const command = firstString(input, ['command', 'cmd']);
    return summaryOnly ? shellPresentation({ title: raw.title, command, sections: [] }) : shellCard(data, command);
  }
  if (data.kind === 'read') {
    if (typeof input?.path === 'string' && input.path.trim()) return fileReadPresentation({ path: input.path, projectDirectory: context.projectDirectory, range: requestedRange(input.view_range), sections: summaryOnly ? [] : copilotSections(data) });
    if (typeof input?.pattern === 'string' && searchScope(input.paths)) return searchPresentation({ title: 'Find files', query: input.pattern, projectDirectory: context.projectDirectory, scope: searchScope(input.paths), sections: summaryOnly ? [] : copilotSections(data) });
  }
  if (data.kind === 'search' && typeof input?.query === 'string') return summaryOnly ? webSearchPresentation({ query: input.query, sections: [] }) : webSearch(data, input.query);
  if (typeof input?.pattern === 'string' && typeof input.output_mode === 'string') return searchPresentation({ query: input.pattern, projectDirectory: context.projectDirectory,
    scope: searchScope(input.paths), glob: typeof input.glob === 'string' ? input.glob : undefined, sections: summaryOnly ? [] : copilotSections(data) });
  if (data.kind === 'fetch') {
    const url = webUrl(input?.url);
    if (url) return webFetchPresentation({ url, startIndex: typeof input?.start_index === 'number' ? input.start_index : undefined, sections: summaryOnly ? [] : fetchSections(data, url) });
  }
  if (data.name === 'skill' && typeof input?.skill === 'string') return namedToolPresentation({ title: 'Use skill', preview: input.skill, sections: summaryOnly ? [] : copilotSections(data) });
  return { ...raw, sections };
}
function adapter(id: string, kinds?: readonly string[]): CardPlugin {
  return Object.assign(definePresentationPlugin<ToolCardData>({ id,
    matches: kinds ? isCopilot : undefined, supports: data => kinds ? isCopilot(data) : data.source?.backend === 'copilot-sdk',
    mount: context => {
      const patch = createPatchPresentation();
      return { update(data, state) {
        const presentation = copilotPresentation(data, context, patch, !!state.summaryOnly);
        // Keep the retained Raw inputs node in one place through generation, execution and errors.
        return isCopilot(data) ? { ...presentation, rawInputsPlacement: 'after' as const } : presentation;
      }, dispose() {} };
    } }), { targets: [{ backend: 'copilot-sdk' }], ...(kinds ? { kinds } : { allTools: true as const }) });
}
export const copilotToolPlugin = adapter('nimrod.copilot.tool');
export const copilotShellPlugin = adapter('nimrod.copilot.shell', ['execute']);
export const copilotReadPlugin = adapter('nimrod.copilot.read', ['read']);
export const copilotSearchPlugin = adapter('nimrod.copilot.search', ['other', 'search']);
export const copilotFetchPlugin = adapter('nimrod.copilot.fetch', ['fetch']);
export function bundledCopilotPlugin(data: Readonly<ToolCardData>): CardPlugin {
  if (!isCopilot(data)) return copilotToolPlugin;
  if (data.kind === 'execute') return copilotShellPlugin;
  if (data.kind === 'read') return copilotReadPlugin;
  if (data.kind === 'fetch') return copilotFetchPlugin;
  return ['other', 'search'].includes(data.kind || 'other') ? copilotSearchPlugin : copilotToolPlugin;
}
