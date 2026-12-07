import type { CardPluginContext, ToolCardData } from '../card-plugin-api';
import { webUrl } from '../card-plugin-ui';
import { isRecord } from '../json-rpc-connection';

interface Result {
  url: string;
  domain: string;
  title: string;
  snippet?: string;
}

const previewSize = 5;
const text = (value: unknown) => typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : '';
const count = (n: number, noun: string, plural = `${noun}s`) => `${n} ${n === 1 ? noun : plural}`;

function searchDetails(native: Record<string, unknown>) {
  const action = isRecord(native.action) && native.action.type === 'search' ? native.action : undefined;
  const exactQueries = Array.isArray(action?.queries) ? action.queries.filter((q): q is string => typeof q === 'string' && !!q.trim()) : [];
  const singleQuery = [action?.query, native.query].find((q): q is string => typeof q === 'string' && !!q.trim());
  const queries = exactQueries.length ? exactQueries : singleQuery ? [singleQuery] : [];
  const records = Array.isArray(native.results) ? native.results : undefined;
  const links = new Map<string, Result>();
  const notes: string[] = [];
  for (const record of records ?? []) {
    const url = isRecord(record) ? webUrl(record.url) : undefined;
    if (!url || !isRecord(record)) {
      notes.push(isRecord(record) ? text(record.title) || text(record.snippet) : '');
      continue;
    }
    if (!links.has(url)) links.set(url, { url, domain: new URL(url).hostname, title: text(record.title) || url, snippet: text(record.snippet) });
  }
  return { queries, links: [...links.values()], notes, empty: records?.length === 0, reported: !!records };
}

/** One retained results browser per native invocation; the core owns the outer disclosure and raw output. */
export function mountWebSearchCard(context: CardPluginContext) {
  const { document, summary, body } = context;
  const root = document.createElement('div'); root.className = 'codex-web-search';
  const queries = document.createElement('div'); queries.className = 'codex-web-queries';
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
  const badge = document.createElement('span'); badge.className = 'codex-web-count'; badge.setAttribute('aria-hidden', 'true');
  root.append(queries, toolbar, viewport, more, notes); body.append(root);
  const unregister = context.registerOutput('codex-web-results', viewport);
  let rows: { match: string; result: Result; node?: HTMLLIElement }[] = [];
  let expanded = false;
  let last: { native: unknown; streaming: boolean; stopped: boolean; failed: boolean } | undefined;

  function updateList() {
    const needle = filter.value.trim().toLowerCase().split(/\s+/);
    const matches = rows.filter(row => needle.every(word => row.match.includes(word)));
    const shown = (expanded ? matches : matches.slice(0, previewSize)).map(row => row.node ??= resultRow(row.result));
    const keep = new Set(shown);
    for (const child of Array.from(list.children)) if (!keep.has(child as HTMLLIElement)) child.remove();
    for (const [i, node] of shown.entries()) if (list.children[i] !== node) list.insertBefore(node, list.children[i] ?? null);
    viewport.hidden = !shown.length;
    viewport.classList.toggle('codex-web-results-expanded', expanded);
    viewport.tabIndex = expanded ? 0 : -1;
    more.hidden = matches.length <= previewSize;
    more.setAttribute('aria-expanded', String(expanded && !more.hidden));
    more.textContent = expanded ? 'Show fewer links' : `Show all ${matches.length} links`;
    status.textContent = !rows.length ? '' : !matches.length ? 'No matching links'
      : matches.length === rows.length ? count(rows.length, 'link') : `${matches.length} of ${rows.length} links`;
  }

  function resultRow(result: Result): HTMLLIElement {
    const node = document.createElement('li');
    const link = document.createElement('a'); link.href = result.url; link.textContent = result.title;
    const domain = document.createElement('span'); domain.className = 'codex-web-domain'; domain.textContent = result.domain;
    node.append(link, domain);
    if (result.snippet) { const snippet = document.createElement('p'); snippet.textContent = result.snippet; node.append(snippet); }
    return node;
  }

  const unfilter = context.on(filter, 'input', () => context.mutate(() => { expanded = false; updateList(); }));
  const untoggle = context.on(more, 'click', () => context.mutate(() => { expanded = !expanded; updateList(); }));

  return {
    update(data: Readonly<ToolCardData>, streaming: boolean) {
      const native = data.native;
      if (!isRecord(native)) return;
      const stopped = data.uiPhase === 'stopped', failed = data.isError === true;
      if (last?.native === native && last.streaming === streaming && last.stopped === stopped && last.failed === failed) return;
      const changed = last?.native !== native;
      last = { native, streaming, stopped, failed };
      const details = searchDetails(native);
      const preview = details.queries[0] ? text(details.queries[0]) : undefined;
      const meta = [details.queries.length > 1 ? `+${count(details.queries.length - 1, 'query', 'queries')}` : '',
        details.links.length ? count(details.links.length, 'link') : !streaming && !stopped && !failed && details.empty ? 'No results' : ''].filter(Boolean).join(' · ');
      context.renderPresentation({ title: 'Web search', preview, sections: [], rawInputsPlacement: 'after', rawOutputDisclosure: true });
      if (meta) { badge.textContent = meta; summary.append(badge); } else badge.remove();
      summary.setAttribute('aria-label', ['Web search', meta, preview].filter(Boolean).join('. '));
      const queryList = document.createElement('ul');
      for (const q of details.queries) { const li = document.createElement('li'); li.textContent = q; queryList.append(li); }
      const label = document.createElement('strong'); label.textContent = details.queries.length === 1 ? 'Query' : 'Queries';
      queries.replaceChildren(label, queryList); queries.hidden = !details.queries.length;
      if (changed) rows = details.links.map(result => ({ result, match: `${result.title} ${result.domain} ${result.snippet ?? ''}`.toLowerCase() }));
      toolbar.hidden = !rows.length;
      notes.replaceChildren();
      const message = stopped ? '' : failed ? 'Search failed. See Raw output for details.' : streaming ? 'Waiting for search results…'
        : details.empty ? 'No results returned.' : !details.reported ? 'Codex did not provide a result list.' : '';
      if (message) notes.append(message);
      if (details.notes.length) {
        const omitted = document.createElement('p');
        omitted.textContent = `${count(details.notes.length, 'record')} without a usable link.${details.notes[0] ? ` ${details.notes[0]}` : ''}`;
        notes.append(omitted);
      }
      notes.hidden = !notes.childNodes.length;
      updateList();
    },
    dispose() { unfilter(); untoggle(); unregister(); root.remove(); badge.remove(); summary.removeAttribute('aria-label'); },
  };
}
