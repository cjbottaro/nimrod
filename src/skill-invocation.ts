import { createCardSummary } from './pi/card-shell';

/** Presentation-only input. Harness adapters own recognition and command spelling. */
export interface SkillInvocation {
  label: string;
  content?: string;
  location?: string;
  userMessage?: string;
}

/** Bind a harness parser once; unchanged turns skip even parsing the large expansion. */
export function skillUserText(parse: (text: string, command?: string) => SkillInvocation | undefined) {
  const sources = new WeakMap<HTMLElement, { text: string; command?: string; pending: boolean }>();
  return (document: Document, text: string, key: string, expanded: Map<string, boolean>,
    markdown: (text: string) => HTMLElement, previous?: HTMLElement, command?: string, pending = false): HTMLElement => {
    const source = previous && sources.get(previous);
    if (previous && source?.text === text && source.command === command && source.pending === pending) return previous;
    const skill = parse(text, command) ?? (command ? { label: command } : undefined);
    if (!skill) return markdown(text);
    const node = renderSkillInvocation(document, skill, key, expanded, markdown, previous, { command, pending });
    sources.set(node, { text, command, pending });
    return node;
  };
}

interface SkillCard {
  key: string;
  inline: boolean;
  label: HTMLElement;
  details: HTMLDetailsElement;
  body: HTMLElement;
  content?: string;
  location?: string;
  pending: boolean;
  dirty: boolean;
  renderMarkdown: (text: string) => HTMLElement;
  userMessage?: string;
}
const renderedSkills = new WeakMap<HTMLElement, SkillCard>();

function populate(card: SkillCard): void {
  if (!card.dirty || !card.details.open) return;
  card.dirty = false;
  const document = card.body.ownerDocument;
  if (!card.content) {
    const status = document.createElement('div');
    status.className = 'skill-body-status';
    status.setAttribute('role', 'status');
    if (card.pending) {
      const spinner = document.createElement('span');
      spinner.className = 'tool-card-spinner';
      spinner.setAttribute('aria-hidden', 'true');
      status.append(spinner);
    }
    status.append(card.pending ? 'Waiting for skill instructions…' : 'Skill instructions unavailable.');
    card.body.replaceChildren(status);
    return;
  }
  const markdown = card.renderMarkdown(card.content);
  if (card.location) {
    const location = document.createElement('div');
    location.className = 'skill-location';
    location.textContent = card.location;
    card.body.replaceChildren(location, markdown);
  } else card.body.replaceChildren(markdown);
}

/** Shared user-turn disclosure; never changes the harness's expanded prompt/history. */
export function renderSkillInvocation(
  document: Document,
  skill: SkillInvocation,
  key: string,
  expanded: Map<string, boolean>,
  renderMarkdown: (text: string) => HTMLElement,
  previous?: HTMLElement,
  options: { command?: string; separateMessage?: boolean; pending?: boolean } = {},
): HTMLElement {
  const inline = !options.separateMessage;
  const summaryText = options.command ?? (inline && skill.userMessage ? `${skill.label} ${skill.userMessage}` : skill.label);
  const pending = !skill.content && options.pending === true;
  const prior = previous && renderedSkills.get(previous);
  if (previous && prior?.key === key && prior.inline === inline) {
    if (prior.label.textContent !== summaryText) prior.label.textContent = summaryText;
    if (prior.content !== skill.content || prior.location !== skill.location || prior.pending !== pending) {
      prior.content = skill.content;
      prior.location = skill.location;
      prior.pending = pending;
      prior.renderMarkdown = renderMarkdown;
      prior.dirty = true;
      // Do not keep a stale spinner in the collapsed DOM, or parse a hidden body.
      if (!prior.details.open) prior.body.replaceChildren();
      populate(prior);
    }
    if (!inline && prior.userMessage !== skill.userMessage) {
      const old = prior.details.nextElementSibling;
      if (!skill.userMessage) old?.remove();
      else if (old) old.replaceWith(renderMarkdown(skill.userMessage));
      else previous.append(renderMarkdown(skill.userMessage));
      prior.userMessage = skill.userMessage;
    }
    return previous;
  }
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
  const card: SkillCard = { key, inline, label, details, body, content: skill.content, location: skill.location,
    pending, dirty: true, renderMarkdown, userMessage: skill.userMessage };
  // Large skill bodies need not be parsed/highlighted until explicitly inspected.
  populate(card);
  details.addEventListener('toggle', () => {
    if (!details.isConnected) return;
    expanded.set(key, details.open);
    populate(card);
  });
  details.append(summary, body);
  root.append(details);
  if (!inline && skill.userMessage) root.append(renderMarkdown(skill.userMessage));
  renderedSkills.set(root, card);
  return root;
}
