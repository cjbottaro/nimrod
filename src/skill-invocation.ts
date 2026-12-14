import { createCardSummary } from './pi/card-shell';

/** Presentation-only input. Harness adapters own recognition and command spelling. */
export interface SkillInvocation {
  label: string;
  content: string;
  location?: string;
  userMessage?: string;
}

/** Bind a harness parser once; unchanged turns skip even parsing the large expansion. */
export function skillUserText(parse: (text: string, command?: string) => SkillInvocation | undefined) {
  const sources = new WeakMap<HTMLElement, { text: string; command?: string }>();
  return (document: Document, text: string, key: string, expanded: Map<string, boolean>,
    markdown: (text: string) => HTMLElement, previous?: HTMLElement, command?: string): HTMLElement => {
    const source = previous && sources.get(previous);
    if (previous && source?.text === text && source.command === command) return previous;
    const skill = parse(text, command);
    if (!skill && !command) return markdown(text);
    const node = skill ? renderSkillInvocation(document, skill, key, expanded, markdown, previous, { command }) : document.createElement('div');
    if (!skill) {
      node.className = 'skill-command-text';
      node.textContent = command!;
    }
    sources.set(node, { text, command });
    return node;
  };
}

const renderedSkills = new WeakMap<HTMLElement, { skill: SkillInvocation; summary: string; inline: boolean }>();

/** Shared user-turn disclosure; never changes the harness's expanded prompt/history. */
export function renderSkillInvocation(
  document: Document,
  skill: SkillInvocation,
  key: string,
  expanded: Map<string, boolean>,
  renderMarkdown: (text: string) => HTMLElement,
  previous?: HTMLElement,
  options: { command?: string; separateMessage?: boolean } = {},
): HTMLElement {
  const inline = !options.separateMessage;
  const summaryText = options.command ?? (inline && skill.userMessage ? `${skill.label} ${skill.userMessage}` : skill.label);
  const prior = previous && renderedSkills.get(previous);
  if (previous && prior && prior.summary === summaryText && prior.inline === inline && prior.skill.content === skill.content
    && prior.skill.location === skill.location && (inline || prior.skill.userMessage === skill.userMessage)) return previous;
  const root = document.createElement('div');
  root.className = 'skill-invocation';
  const details = document.createElement('details');
  details.className = 'tool-card skill-card';
  details.dataset.detailKey = key;
  details.open = previous?.querySelector<HTMLDetailsElement>('.skill-card')?.open ?? expanded.get(key) ?? false;
  const summary = createCardSummary(document);
  const label = document.createElement('span');
  label.className = 'tool-card-preview skill-name';
  if (inline) label.classList.add('skill-command-text');
  label.textContent = summaryText;
  summary.append(label);
  const body = document.createElement('div');
  body.className = 'skill-body';
  let rendered = false;
  const populate = () => {
    if (rendered || !details.open) return;
    rendered = true;
    if (skill.location) {
      const location = document.createElement('div');
      location.className = 'skill-location';
      location.textContent = skill.location;
      body.append(location);
    }
    body.append(renderMarkdown(skill.content));
  };
  // Large skill bodies need not be parsed/highlighted until explicitly inspected.
  populate();
  details.addEventListener('toggle', () => {
    if (!details.isConnected) return;
    expanded.set(key, details.open);
    populate();
  });
  details.append(summary, body);
  root.append(details);
  if (!inline && skill.userMessage) root.append(renderMarkdown(skill.userMessage));
  renderedSkills.set(root, { skill, summary: summaryText, inline });
  return root;
}
