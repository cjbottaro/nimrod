import { createMemo, createRoot, createSignal, onCleanup, untrack } from 'solid-js';
import { updateQuestionAnswerSummary } from '../question-answer-summary';
import type { CardPresentation, CardSection } from './card-renderer';
import { bindCardValue, createCardSummary, setCardSummaryLabel } from './card-shell';

/** Retained host UI in the existing plugin slots, not a second plugin runtime. */
export function mountCardPresentation(summary: HTMLElement, body: HTMLElement, shared: boolean,
  paintOutput: (part: CardSection, output: HTMLElement) => void, removeOutput: (key: string) => void, disclosed?: (open: boolean, paint: () => void) => void,
  initialOpen = false, dispatch?: (work: () => void, kind: 'output-disclosure') => void) {
  return createRoot(dispose => {
    const doc = body.ownerDocument;
    const [presentation, setPresentation] = createSignal<CardPresentation>({ title: '', sections: [] }, { equals: false });
    let title: HTMLElement | undefined, preview: HTMLElement | undefined, stats: HTMLElement | undefined;
    let disclosure: HTMLDetailsElement | undefined, list: HTMLElement | undefined;
    const sections = new Map<string, { node: HTMLElement; label: HTMLElement; output: HTMLElement }>();
    const members = new Map<string, { node: HTMLElement; title: HTMLElement; preview: HTMLElement }>();

    const showMetadata = bindCardValue(() => {
      const p = presentation();
      return [p.rawInputsPlacement ?? 'before', String(p.rawOutputDisclosure === true), p.inputDisclosure?.label, p.inputDisclosure?.field] as const;
    }, ([placement, raw, label, field]) => {
      body.dataset.rawInputsPlacement = placement;
      body.dataset.rawOutputDisclosure = raw;
      if (label !== undefined && field !== undefined) { body.dataset.inputLabel = label; body.dataset.inputField = field; }
      else { delete body.dataset.inputLabel; delete body.dataset.inputField; }
    }, equalTuple);
    const showTitle = bindCardValue(() => presentation().title, value => {
      title ??= span('tool-card-title');
      if (!title.parentNode) summary.append(title);
      setText(title, value);
    });
    const showQuestion = bindCardValue(() => {
      const p = presentation();
      return p.questionAnswer ? [p.title, p.questionAnswer.answer] as const : undefined;
    }, value => updateQuestionAnswerSummary(summary, value && { question: value[0], answer: value[1] }), equalTuple);
    const showPreview = bindCardValue(() => presentation().questionAnswer ? undefined : presentation().preview, value => {
      if (value === undefined) { preview?.remove(); preview = undefined; return; }
      preview ??= span('tool-card-preview');
      if (!preview.parentNode) summary.append(preview);
      setText(preview, value);
    });
    const showStats = bindCardValue(() => {
      const p = presentation();
      return p.diffStats && !p.questionAnswer ? [p.diffStats.added, p.diffStats.removed] as const : undefined;
    }, value => {
      if (!value) {
        stats?.remove(); stats = undefined; return;
      }
      if (!stats) {
        stats = span('tool-card-diff-stats');
        stats.append(span('hljs-addition'), doc.createTextNode(' '), span('hljs-deletion'));
        summary.append(stats);
      }
      const [added, removed] = value;
      setText(stats.querySelector('.hljs-addition')!, `+${added}`);
      setText(stats.querySelector('.hljs-deletion')!, `−${removed}`);
      stats.setAttribute('aria-label', diffDescription(added, removed));
    }, equalTuple);
    const summaryLabel = createMemo(() => {
      const p = presentation();
      if (p.questionAnswer) return `Question: ${p.title}. Answer: ${p.questionAnswer.answer}`;
      if (p.diffStats) return [p.title, p.preview, diffDescription(p.diffStats.added, p.diffStats.removed)].filter(Boolean).join('. ');
      return null;
    });
    let outputOpen = initialOpen;
    function toggleOutput() {
      if (dispatch) dispatch(applyOutput, 'output-disclosure'); else applyOutput();
    }
    function applyOutput() {
      if (!disclosure || !disclosed || outputOpen === disclosure.open) return;
      outputOpen = disclosure.open;
      disclosed(outputOpen, () => updateSections(outputOpen ? untrack(presentation).sections : []));
    }
    onCleanup(() => { disclosure?.removeEventListener('toggle', toggleOutput); disclosure = undefined; });
    const showDisclosure = bindCardValue(() => presentation().outputDisclosure, value => {
      if (value !== undefined) {
        if (!disclosure) {
          disclosure = doc.createElement('details'); disclosure.className = 'tool-raw-inputs card-output-disclosure';
          disclosure.append(createCardSummary(doc)); body.prepend(disclosure);
          if (disclosed) {
            disclosure.open = outputOpen;
            disclosure.addEventListener('toggle', toggleOutput);
          }
          for (const section of childrenWithClass(body, 'tool-section')) disclosure.append(section);
        }
        setCardSummaryLabel(disclosure.querySelector('summary')!, value);
      } else if (disclosure) {
        for (const section of childrenWithClass(disclosure, 'tool-section')) body.insertBefore(section, disclosure);
        disclosure.removeEventListener('toggle', toggleOutput);
        disclosure.remove(); disclosure = undefined;
      }
    });

    function updateSections(parts: CardPresentation['sections']) {
      const parent = disclosure ?? body;
      if (shared) {
        // A mixed DOM plugin may replace/adopt helper nodes between calls. Do not
        // retain stale references or overwrite plugin text on an unchanged source.
        sections.clear();
        for (const node of childrenWithClass(parent, 'tool-section')) sections.set(node.dataset.outputKind!, {
          node, label: node.querySelector<HTMLElement>('.tool-label')!, output: node.querySelector<HTMLElement>('.tool-output')!,
        });
      }
      let at = nextSection(parent.firstElementChild);
      const active = new Set<string>();
      for (const part of parts) {
        active.add(part.key);
        let entry = sections.get(part.key);
        if (!entry) {
          const node = doc.createElement('div'); node.className = 'tool-section'; node.dataset.outputKind = part.key;
          const label = doc.createElement('div'); label.className = 'tool-label';
          const output = doc.createElement('pre'); output.className = 'tool-output'; output.tabIndex = 0;
          node.append(label, output); sections.set(part.key, entry = { node, label, output });
        }
        const { node, label, output } = entry;
        setText(label, part.label);
        const hide = part.hideLabel === true;
        if (label.hidden !== hide) label.hidden = hide;
        if (output.getAttribute('aria-label') !== part.label) output.setAttribute('aria-label', part.label);
        output.classList.toggle('tool-output-wrapped', part.wrap === true);
        output.classList.toggle('tool-output-web-markdown', part.format === 'markdown' && part.webLinks === true);
        paintOutput(part, output);
        if (node !== at) parent.insertBefore(node, at);
        at = nextSection(node.nextElementSibling);
      }
      for (const [key, { node }] of sections) if (!active.has(key)) { node.remove(); sections.delete(key); removeOutput(key); }
    }

    function updateMembers(parts: CardPresentation['members']) {
      if (!parts) { list?.remove(); list = undefined; members.clear(); return; }
      if (!list) { list = doc.createElement('ul'); list.className = 'card-plugin-members'; body.append(list); }
      if (shared) {
        members.clear();
        for (const node of Array.from(list.children) as HTMLElement[]) members.set(node.dataset.memberKey!, {
          node, title: node.querySelector<HTMLElement>('.tool-card-title')!, preview: node.querySelector<HTMLElement>('.tool-card-preview')!,
        });
      }
      const active = new Set<string>();
      parts.forEach((part, index) => {
        active.add(part.key);
        let entry = members.get(part.key);
        if (!entry) {
          const node = doc.createElement('li'); node.dataset.memberKey = part.key;
          const title = span('tool-card-title'), preview = span('tool-card-preview'); node.append(title, preview);
          members.set(part.key, entry = { node, title, preview });
        }
        setText(entry.title, part.title); setText(entry.preview, part.preview || '');
        const at = list!.children[index];
        if (at !== entry.node) list!.insertBefore(entry.node, at || null);
      });
      for (const [key, { node }] of members) if (!active.has(key)) { node.remove(); members.delete(key); }
    }

    function span(className: string) { const node = doc.createElement('span'); node.className = className; return node; }
    return { dispose, update(value: CardPresentation) {
      if (shared) {
        title = summary.querySelector<HTMLElement>('.tool-card-title') ?? undefined;
        preview = summary.querySelector<HTMLElement>('.tool-card-preview') ?? undefined;
        stats = summary.querySelector<HTMLElement>('.tool-card-diff-stats') ?? undefined;
        disclosure = childrenWithClass(body, 'card-output-disclosure')[0] as HTMLDetailsElement | undefined;
        list = childrenWithClass(body, 'card-plugin-members')[0];
      }
      setPresentation(value);
      showMetadata(shared); showTitle(shared); showQuestion(shared); showPreview(shared); showStats(shared);
      // A late preview belongs ahead of line counts, even when counts have not changed.
      if (stats && summary.lastElementChild !== stats) summary.append(stats);
      const label = untrack(summaryLabel);
      if (summary.getAttribute('aria-label') !== label) {
        if (label === null) summary.removeAttribute('aria-label'); else summary.setAttribute('aria-label', label);
      }
      showDisclosure(shared);
      updateSections(disclosed && disclosure && !disclosure.open ? [] : value.sections);
      updateMembers(value.members);
    } };
  }, null);
}

function diffDescription(added: number, removed: number) {
  return `${added} ${added === 1 ? 'line' : 'lines'} added, ${removed} ${removed === 1 ? 'line' : 'lines'} removed`;
}
function equalTuple(a: readonly unknown[] | undefined, b: readonly unknown[] | undefined): boolean {
  return a === b || !!(a && b && a.length === b.length && a.every((value, i) => value === b[i]));
}
function setText(node: Element, value: string) { if (node.textContent !== value) node.textContent = value; }
function childrenWithClass(parent: HTMLElement, className: string) {
  return (Array.from(parent.children) as HTMLElement[]).filter(child => child.classList.contains(className));
}
function nextSection(node: Element | null): Element | null {
  while (node && !node.classList.contains('tool-section')) node = node.nextElementSibling;
  return node;
}
