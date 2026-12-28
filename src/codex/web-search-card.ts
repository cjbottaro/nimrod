import { batch, createMemo, createRoot, createSignal, onCleanup, untrack } from 'solid-js';
import { argumentRecord, bindCardValue, webUrl, type CardPluginContext, type ToolCardData } from '@nimrod/cards';

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && argumentRecord(value) !== undefined;

interface Result {
  url: string;
  domain: string;
  title: string;
  snippet: string;
  searchable: string;
}

type SearchPhase = 'streaming' | 'stopped' | 'failed' | 'complete';
const sameValues = (a: readonly unknown[], b: readonly unknown[]) => a.length === b.length && a.every((value, i) => value === b[i]);
const previewSize = 5;
const text = (value: unknown) => typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : '';
const count = (n: number, noun: string, plural = `${noun}s`) => `${n} ${n === 1 ? noun : plural}`;

function searchQueries(native: Record<string, unknown>) {
  const action = isRecord(native.action) && native.action.type === 'search' ? native.action : undefined;
  const exactQueries = Array.isArray(action?.queries) ? action.queries.filter((q): q is string => typeof q === 'string' && !!q.trim()) : [];
  const singleQuery = [action?.query, native.query].find((q): q is string => typeof q === 'string' && !!q.trim());
  return exactQueries.length ? exactQueries : singleQuery ? [singleQuery] : [];
}

function searchDetails(native: Record<string, unknown>) {
  const queries = searchQueries(native);
  const records = Array.isArray(native.results) ? native.results : undefined;
  const links = new Map<string, Result>();
  const notes: string[] = [];
  for (const record of records ?? []) {
    const url = isRecord(record) ? webUrl(record.url) : undefined;
    if (!url || !isRecord(record)) {
      notes.push(isRecord(record) ? text(record.title) || text(record.snippet) : '');
      continue;
    }
    if (links.has(url)) continue;
    const domain = new URL(url).hostname, title = text(record.title) || url, snippet = text(record.snippet);
    links.set(url, { url, domain, title, snippet, searchable: `${title} ${domain} ${snippet}`.toLowerCase() });
  }
  return { queries, links, notes, empty: records?.length === 0, reported: !!records };
}

function summaryParts(details: { queries: string[]; empty: boolean; links: { size: number } }, phase: SearchPhase) {
  const { queries, empty } = details;
  const total = details.links.size;
  const preview = queries[0] ? text(queries[0]) : undefined;
  const meta = [queries.length > 1 ? `+${count(queries.length - 1, 'query', 'queries')}` : '',
    total ? count(total, 'link') : phase === 'complete' && empty ? 'No results' : ''].filter(Boolean).join(' · ');
  return [preview, meta] as const;
}

function paintHeader(context: CardPluginContext, badge: HTMLElement, [preview, meta]: ReturnType<typeof summaryParts>) {
  const { summary } = context;
  context.renderPresentation({ title: 'Web search', preview, sections: [], rawInputsPlacement: 'after', rawOutputDisclosure: true });
  if (meta) {
    setText(badge, meta);
    if (summary.lastChild !== badge) summary.append(badge);
  } else badge.remove();
  summary.setAttribute('aria-label', ['Web search', meta, preview].filter(Boolean).join('. '));
}

export function paintCollapsedSearch(context: CardPluginContext, native: Record<string, unknown>, complete: boolean) {
  const badge = context.document.createElement('span');
  badge.className = 'codex-web-count'; badge.setAttribute('aria-hidden', 'true');
  // The closed header needs the distinct URL count, not titles, snippets or a search index.
  const records = Array.isArray(native.results) ? native.results : undefined;
  const links = new Set<string>();
  for (const record of records ?? []) {
    const url = isRecord(record) ? webUrl(record.url) : undefined;
    if (url) links.add(url);
  }
  paintHeader(context, badge, summaryParts({ queries: searchQueries(native), links, empty: records?.length === 0 },
    complete ? 'complete' : 'streaming'));
  return () => { badge.remove(); context.summary.removeAttribute('aria-label'); };
}

/** One retained results browser per native invocation; the core owns the outer disclosure and raw output. */
export function mountWebSearchCard(context: CardPluginContext, memory = { needle: '', expanded: false }) {
  return createRoot(dispose => {
    const { document, summary, body } = context;
    const root = document.createElement('div'); root.className = 'codex-web-search';
    const queries = document.createElement('div'); queries.className = 'codex-web-queries';
    const queryLabel = document.createElement('strong'), queryList = document.createElement('ul');
    queries.append(queryLabel, queryList);
    const toolbar = document.createElement('div'); toolbar.className = 'codex-web-toolbar';
    const filter = document.createElement('input'); filter.type = 'search'; filter.placeholder = 'Filter links…';
    filter.setAttribute('aria-label', 'Filter search results'); filter.autocomplete = 'off'; filter.spellcheck = false;
    const status = document.createElement('span'); status.setAttribute('role', 'status');
    toolbar.append(filter, status);
    const viewport = document.createElement('div'); viewport.className = 'codex-web-results'; viewport.tabIndex = 0;
    viewport.setAttribute('role', 'region'); viewport.setAttribute('aria-label', 'Search results');
    const list = document.createElement('ol'); viewport.append(list);
    const more = document.createElement('button'); more.type = 'button'; more.className = 'utility-button codex-web-more';
    more.setAttribute('aria-expanded', 'false');
    const notes = document.createElement('div'); notes.className = 'codex-web-notes';
    const message = document.createTextNode(''), omitted = document.createElement('p');
    notes.append(message);
    const badge = document.createElement('span'); badge.className = 'codex-web-count'; badge.setAttribute('aria-hidden', 'true');
    root.append(queries, toolbar, viewport, more, notes); body.append(root);
    const unregister = context.registerOutput('codex-web-results', viewport);

    const [native, setNative] = createSignal<Record<string, unknown>>();
    const [phase, setPhase] = createSignal<SearchPhase>('complete');
    filter.value = memory.needle;
    const [needle, setNeedle] = createSignal(memory.needle);
    const [expanded, setExpanded] = createSignal(memory.expanded);
    const details = createMemo(() => searchDetails(native() ?? {}));
    const links = createMemo(() => details().links);
    const words = createMemo(() => needle().trim().toLowerCase().split(/\s+/));
    const matches = createMemo(() => {
      const terms = words();
      return [...links().values()].filter(result => terms.every(word => result.searchable.includes(word)));
    });
    const mounted = new Map<string, ReturnType<typeof resultRow>>();
    let disposed = false;

    const paintSummary = bindCardValue(() => summaryParts(details(), phase()),
      parts => paintHeader(context, badge, parts), sameValues);
    const paintQueries = bindCardValue(() => details().queries, values => {
      queries.hidden = !values.length;
      setText(queryLabel, values.length === 1 ? 'Query' : 'Queries');
      for (const [i, value] of values.entries()) {
        const item = queryList.children[i] ?? queryList.appendChild(document.createElement('li'));
        setText(item, value);
      }
      while (queryList.children.length > values.length) queryList.lastElementChild!.remove();
    }, sameValues);
    const paintNotes = bindCardValue(() => {
      const state = phase();
      const { notes, empty, reported } = details();
      const message = state === 'stopped' ? '' : state === 'failed' ? 'Search failed. See Raw output for details.'
        : state === 'streaming' ? 'Waiting for search results…'
          : empty ? 'No results returned.' : !reported ? 'Codex did not provide a result list.' : '';
      const unusable = notes.length ? `${count(notes.length, 'record')} without a usable link.${notes[0] ? ` ${notes[0]}` : ''}` : '';
      return [message, unusable] as const;
    }, ([value, unusable]) => {
      if (message.data !== value) message.data = value;
      if (unusable) {
        setText(omitted, unusable);
        if (!omitted.parentNode) notes.append(omitted);
      } else omitted.remove();
      notes.hidden = !value && !unusable;
    }, sameValues);
    const refreshRows = bindCardValue(links, latest => {
      for (const [url, row] of mounted) {
        const result = latest.get(url);
        if (result) row.update(result);
        else mounted.delete(url);
      }
    });
    const paintRows = bindCardValue(() => {
      const results = matches();
      return (expanded() ? results : results.slice(0, previewSize)).map(result => result.url);
    }, keys => {
      const latest = links();
      const visible = keys.map(url => {
        let row = mounted.get(url);
        if (!row) {
          row = resultRow(document, latest.get(url)!);
          mounted.set(url, row);
        }
        return row.node;
      });
      placeRows(list, visible);
      viewport.hidden = !visible.length;
    }, sameValues);
    const paintViewport = bindCardValue(expanded, open => {
      viewport.classList.toggle('codex-web-results-expanded', open);
      viewport.tabIndex = open ? 0 : -1;
    });
    const paintMore = bindCardValue(() => [expanded(), matches().length] as const, ([open, total]) => {
      more.hidden = total <= previewSize;
      more.setAttribute('aria-expanded', String(open && !more.hidden));
      setText(more, open ? 'Show fewer links' : `Show all ${total} links`);
    }, sameValues);
    const paintStatus = bindCardValue(() => {
      const total = links().size, matched = matches().length;
      return !total ? '' : !matched ? 'No matching links' : matched === total ? count(total, 'link') : `${matched} of ${total} links`;
    }, value => {
      toolbar.hidden = !value;
      setText(status, value);
    });

    // Pull retained bindings synchronously: the card host samples scroll and
    // summary metadata before an enclosing Solid batch may have flushed.
    function paintResults() { paintRows(); paintViewport(); paintMore(); paintStatus(); }
    const unfilter = context.on(filter, 'input', () => context.mutate(() => {
      batch(() => { setExpanded(false); setNeedle(filter.value); });
      paintResults();
    }));
    const untoggle = context.on(more, 'click', () => context.mutate(() => {
      setExpanded(open => !open);
      paintResults();
    }));
    onCleanup(() => {
      disposed = true;
      memory.needle = untrack(needle); memory.expanded = untrack(expanded);
      unfilter(); untoggle(); unregister(); mounted.clear();
      root.remove(); badge.remove(); summary.removeAttribute('aria-label');
    });

    return {
      update(data: Readonly<ToolCardData>, streaming: boolean) {
        const next = data.native;
        if (disposed || !isRecord(next)) return;
        const state = data.uiPhase === 'stopped' ? 'stopped' : data.isError === true ? 'failed' : streaming ? 'streaming' : 'complete';
        if (untrack(native) === next && untrack(phase) === state) return;
        batch(() => { setNative(next); setPhase(state); });
        paintSummary(); paintQueries(); paintNotes(); refreshRows(); paintResults();
      },
      dispose,
    };
  }, null);
}

function resultRow(document: Document, result: Result) {
  const node = document.createElement('li');
  const link = document.createElement('a'); link.href = result.url;
  const domain = document.createElement('span'); domain.className = 'codex-web-domain'; domain.textContent = result.domain;
  const snippet = document.createElement('p');
  node.append(link, domain);
  function update(next: Result) {
    setText(link, next.title);
    if (next.snippet) {
      setText(snippet, next.snippet);
      if (!snippet.parentNode) node.append(snippet);
    } else snippet.remove();
  }
  update(result);
  return { node, update };
}

function placeRows(list: HTMLOListElement, rows: readonly HTMLLIElement[]) {
  const wanted = new Set<Element>(rows);
  for (const child of Array.from(list.children)) if (!wanted.has(child)) child.remove();
  const active = list.ownerDocument.activeElement;
  const focused = rows.find(row => row.contains(active));
  let anchor: Element | null = null;
  for (let i = rows.length - 1; i >= 0; --i) {
    const row = rows[i];
    // Move siblings around a surviving focused row, not the row itself.
    if (row !== focused && (row.parentNode !== list || row.nextElementSibling !== anchor)) list.insertBefore(row, anchor);
    anchor = row;
  }
}

function setText(node: Element, value: string) { if (node.textContent !== value) node.textContent = value; }
