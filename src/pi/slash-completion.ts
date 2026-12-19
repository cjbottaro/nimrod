import { batch, createMemo, createRenderEffect, createRoot, createSignal, mapArray, onCleanup } from 'solid-js';
import { DEFAULT_AUTOCOMPLETE_ACCEPT, type AutocompleteAccept } from '../autocomplete-settings';
import { matchSlashCommands } from "./slash-matching";
import { installInlineCompletion } from './inline-completion';

import { commandSuggestions, type CommandCatalog, type SlashCommand } from '../session-commands';
export type { SlashCommand } from '../session-commands';

export function slashCommands(raw: unknown): SlashCommand[] {
  const commands = new Map<string, SlashCommand>([
    ["name", { name: "name", description: "Rename this Pi session", source: "GUI", input: { hint: "name" } }],
    ["compact", { name: "compact", description: "Compact the active context", source: "GUI", input: { hint: "focus" } }],
  ]);
  if (Array.isArray(raw)) for (const value of raw) {
    if (!value || typeof value !== "object") continue;
    const { name, description, source } = value as Record<string, unknown>;
    if (source !== 'skill' || typeof name !== 'string' || !/^skill:[^/\s\u0000-\u001f]+$/.test(name) || commands.has(name)) continue;
    commands.set(name, { name, description: typeof description === 'string' ? description : 'Pi skill', source: 'Skill' });
  }
  return [...commands.values()];
}

export function slashQuery(text: string, start: number, end: number): string | undefined {
  if (start !== end || start !== text.length || !/^\/[^\s/]*$/.test(text)) return undefined;
  return text.slice(1).toLowerCase();
}

/** Retain command options by advertised name, not rank or catalog object identity. */
function mountCommandMenu(input: HTMLTextAreaElement, list: HTMLElement) {
  const document = input.ownerDocument;
  return createRoot(dispose => {
    const [commands, setCommands] = createSignal<readonly SlashCommand[]>([], {
      equals: (a, b) => a === b || a.length === b.length && a.every((command, i) => command.name === b[i].name
        && command.description === b[i].description && command.source === b[i].source),
    });
    const [visible, setVisible] = createSignal(false);
    const [selected, setSelected] = createSignal(0);
    const names = createMemo<string[]>(() => commands().map(command => command.name), [], {
      equals: (a, b) => a.length === b.length && a.every((name, i) => name === b[i]),
    });
    let nextId = 0;
    if (list.firstChild) list.replaceChildren();
    const rows = createMemo(mapArray(names, (name, index) => {
      const option = document.createElement('div');
      option.id = `${list.id}-${nextId++}`;
      option.setAttribute('role', 'option');
      option.setAttribute('aria-selected', 'false');
      const label = document.createElement('strong');
      label.textContent = `/${name}`;
      const description = document.createElement('span');
      option.append(label, description);
      createRenderEffect(() => {
        const rank = index();
        const command = commands()[rank];
        if (command?.name !== name) return;
        const position = String(rank);
        const text = `${command.source} · ${command.description}`;
        const title = command.source === 'Extension'
          ? `${command.description} — provided by a Pi extension; RPC UI compatibility depends on that extension.`
          : command.description;
        if (option.dataset.index !== position) option.dataset.index = position;
        if (description.textContent !== text) description.textContent = text;
        if (option.getAttribute('title') !== title) option.title = title;
      });
      onCleanup(() => option.remove());
      return option;
    }));

    function expand(value: boolean): void {
      const hidden = !value;
      if (list.hidden !== hidden) list.hidden = hidden;
      const expanded = String(value);
      if (input.getAttribute('aria-expanded') !== expanded) input.setAttribute('aria-expanded', expanded);
    }
    let highlighted: HTMLElement | undefined;
    createRenderEffect((previous: readonly HTMLElement[] | undefined) => {
      const options = rows();
      if (options !== previous) {
        let cursor = list.firstElementChild;
        for (const option of options) {
          if (option !== cursor) list.insertBefore(option, cursor);
          cursor = option.nextElementSibling;
        }
      }
      const next = visible() ? options[selected()] : undefined;
      if (next !== highlighted) {
        highlighted?.setAttribute('aria-selected', 'false');
        next?.setAttribute('aria-selected', 'true');
        if (next) input.setAttribute('aria-activedescendant', next.id);
        highlighted = next;
      }
      if (!next && input.hasAttribute('aria-activedescendant')) input.removeAttribute('aria-activedescendant');
      expand(!!next);
      // Measure only after the retained nodes are ordered, selected and visible.
      if (next) {
        const top = next.offsetTop;
        if (top < list.scrollTop) list.scrollTop = top;
        else if (top + next.offsetHeight > list.scrollTop + list.clientHeight) {
          list.scrollTop = top + next.offsetHeight - list.clientHeight;
        }
      }
      return options;
    });
    onCleanup(() => { expand(false); input.removeAttribute('aria-activedescendant'); });
    return {
      show(matches: SlashCommand[], index: number) {
        batch(() => { setCommands(matches); setSelected(index); setVisible(true); });
      },
      hide: () => setVisible(false),
      dispose,
    };
  }, null);
}

/** Suggestions only insert text; execution remains the normal submission path. */
export function installSlashCompletion(input: HTMLTextAreaElement, list: HTMLElement, onInsert: (text: string) => void, resolve: (raw: unknown) => SlashCommand[] = slashCommands, acceptWith: () => AutocompleteAccept = () => DEFAULT_AUTOCOMPLETE_ACCEPT) {
  let commands = resolve(undefined);
  let catalogRevision: number | undefined;
  let ownerGeneration: number | undefined;
  let pendingCatalog: CommandCatalog | undefined;
  let matches: SlashCommand[] = [];
  let argumentCommand: SlashCommand | undefined;
  let argumentPrefix = '';
  let argumentQuery = '';
  let valueStage = false;
  let valueChoices: { name: string; description: string }[] = [];
  let argumentSelected = false;
  let selected = 0;
  let previousQuery: string | undefined;
  let dismissed: string | undefined;
  let composing = false;
  let active = true;
  let open = false;
  let disposed = false;
  const document = input.ownerDocument;
  const listeners = new (document.defaultView!.AbortController)();
  const options = { signal: listeners.signal };
  const inline = installInlineCompletion(input, `${list.id}-inline-status`);
  input.setAttribute("aria-autocomplete", "both");
  input.setAttribute("aria-controls", list.id);

  const menu = mountCommandMenu(input, list);
  function close(): void { open = false; menu.hide(); inline.hide(); }
  function clearSelection(): void {
    if (matches.length) matches = [];
    previousQuery = undefined;
    argumentSelected = false;
    argumentCommand = undefined;
    if (valueChoices.length) valueChoices = [];
    selected = 0;
  }
  function draw(): void {
    open = true;
    if (argumentCommand) {
      menu.hide();
      const candidate = matches[selected];
      const hint = (valueStage ? argumentCommand.input?.valueHint : argumentCommand.input?.hint)?.trim()
        || (matches.length ? matches.map(choice => choice.name).join('|') : '');
      const placeholder = /^[\[<]/.test(hint) ? hint : argumentCommand.input?.required ? `<${hint}>` : `[${hint}]`;
      const completing = !!candidate && (!!argumentQuery || argumentSelected);
      const suffix = completing ? candidate.name.slice(argumentQuery.length) : argumentQuery || !hint ? '' : placeholder;
      const separator = input.value === argumentPrefix.trimEnd() ? ' ' : '';
      const announcement = candidate && (completing || !hint)
        ? `${candidate.name}${candidate.description ? `: ${candidate.description}` : ''}. ${selected + 1} of ${matches.length}. Tab to complete; Up and Down to choose.`
        : suffix ? `${argumentCommand.input?.required ? 'Required' : 'Optional'}: ${hint}` : '';
      inline.show(suffix ? `${separator}${suffix}` : '', announcement);
      return;
    }
    inline.hide();
    menu.show(matches, selected);
  }
  function refresh(): void {
    if (disposed) return;
    if (!active || input.readOnly || input.disabled || composing || document.activeElement !== input
      || input.selectionStart !== input.selectionEnd || input.selectionEnd !== input.value.length || dismissed === input.value) { close(); return; }
    let query = slashQuery(input.value, input.selectionStart, input.selectionEnd);
    argumentCommand = undefined;
    valueStage = false;
    valueChoices = [];
    // An exact command can show its hint without requiring a trailing space.
    const args = /^\/([^\s/]+)(?:([ \t])([\s\S]*))?$/.exec(input.value);
    if (query === undefined && !args) { clearSelection(); close(); return; }
    // Only expand the latest revision when a focused slash query can use it.
    if (pendingCatalog) {
      commands = commandSuggestions(pendingCatalog.commands);
      pendingCatalog = undefined;
    }
    const command = args && commands.find(command => command.name.toLowerCase() === args[1].toLowerCase());
    if (command?.input) {
      argumentCommand = command;
      argumentPrefix = args![2] ? input.value.slice(0, args![1].length + 2) : `${input.value} `;
      argumentQuery = args![3] ?? '';
      const first = /^([^\s]+)(?:\s+([\s\S]*))?$/.exec(argumentQuery);
      const firstChoice = first && command.input.choices?.find(choice => choice.name.toLowerCase() === first[1].toLowerCase());
      if (command.input.valueHint && first && firstChoice) {
        valueStage = true;
        valueChoices = command.input.valueChoices?.[firstChoice.name] ?? [];
        argumentPrefix = `${argumentPrefix}${first[1]} `;
        argumentQuery = first[2] ?? '';
      }
      query = argumentQuery.toLowerCase();
    }
    if (query === undefined) { clearSelection(); close(); return; }
    const context = argumentCommand ? `${argumentPrefix}${valueStage ? 'value' : 'argument'} ${query}` : query;
    const previous = context === previousQuery ? matches[selected]?.name : undefined;
    previousQuery = context;
    // Inline suffixes must be literal prefix completions, not fuzzy rewrites.
    matches = argumentCommand
      ? (valueStage ? valueChoices : argumentCommand.input?.choices ?? []).filter(choice => choice.name.toLowerCase().startsWith(query!))
        .map(choice => ({ ...choice, source: argumentCommand!.source }))
      : matchSlashCommands(commands, query);
    const retained = previous === undefined ? -1 : matches.findIndex(command => command.name === previous);
    // A fallback highlight is not an arrow choice, even for an unchanged query.
    if (retained < 0) argumentSelected = false;
    if (!matches.length && !(argumentCommand && (valueStage ? argumentCommand.input?.valueHint : argumentCommand.input?.hint) && !argumentQuery)) { close(); return; }
    selected = retained >= 0 ? retained : Math.max(0, matches.findIndex(command => command.name.toLowerCase() === query));
    draw();
  }
  function enterSubmits(): boolean {
    const query = argumentCommand ? argumentQuery.toLowerCase() : slashQuery(input.value, input.selectionStart, input.selectionEnd);
    const exact = matches.some(match => match.name.toLowerCase() === query);
    // A fully typed command/argument needs no completion. An explicit arrow
    // choice may still select a different (longer) candidate.
    if (exact && (!argumentSelected || matches[selected]?.name.toLowerCase() === query)) return true;
    return !!argumentCommand && !argumentSelected && !argumentQuery.trim();
  }
  function accept(index: number): void {
    const command = matches[index];
    if (!command || input.readOnly || input.disabled) return;
    const text = argumentCommand ? `${argumentPrefix}${command.name} ` : `/${command.name} `;
    close();
    input.value = text;
    input.setSelectionRange(text.length, text.length);
    onInsert(text);
    refresh();
  }
  input.addEventListener("input", () => { dismissed = undefined; refresh(); }, options);
  input.addEventListener("focus", refresh, options);
  input.addEventListener("click", refresh, options);
  input.addEventListener("keyup", event => { if (["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) refresh(); }, options);
  // Covers mouse/keyboard selections as well as programmatic caret moves.
  document.addEventListener('selectionchange', () => { if (document.activeElement === input) refresh(); }, options);
  input.addEventListener("blur", () => { composing = false; close(); }, options);
  document.defaultView!.addEventListener("blur", close, options);
  document.defaultView!.addEventListener("focus", refresh, options);
  document.addEventListener("visibilitychange", () => { if (document.hidden) close(); else refresh(); }, options);
  input.addEventListener("compositionstart", () => { composing = true; close(); }, options);
  input.addEventListener("compositionend", () => { composing = false; refresh(); }, options);
  input.addEventListener("keydown", event => {
    if (event.isComposing || event.keyCode === 229) return;
    // Selection/lock changes may arrive before a selectionchange event.
    if (input.readOnly || input.disabled || input.selectionStart !== input.selectionEnd || input.selectionEnd !== input.value.length) { close(); return; }
    if (!open) return;
    // Autocomplete must not hijack the composer's normal Enter behavior in Tab-only mode.
    if (event.key === 'Enter' && acceptWith() === 'tab') return;
    if (event.key === "Escape") {
      event.preventDefault(); event.stopImmediatePropagation(); dismissed = input.value; close();
    } else if (matches.length && !(event.key === 'Enter' && enterSubmits()) && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey && ["ArrowUp", "ArrowDown", "Tab", "Enter"].includes(event.key)) {
      event.preventDefault(); event.stopImmediatePropagation();
      if (event.key === "Enter" || event.key === "Tab") accept(selected);
      else { argumentSelected = true; selected = (selected + (event.key === "ArrowDown" ? 1 : -1) + matches.length) % matches.length; draw(); }
    }
  }, options);
  list.addEventListener("mousedown", event => {
    const target = event.target as HTMLElement | null;
    const option = target?.closest<HTMLElement>("[data-index]");
    if (!option || !list.contains(option) || list.hidden || !active || !open || argumentCommand) return;
    event.preventDefault();
    accept(Number(option.dataset.index));
  }, options);
  close();
  return {
    refresh,
    setActive(value: boolean) { if (disposed) return; active = value; if (value) refresh(); else close(); },
    dispose() {
      if (disposed) return;
      disposed = true; active = false; open = false;
      listeners.abort(); menu.dispose(); inline.dispose();
    },
    // Only the mounted session port calls this path; its revision spans owner replacement.
    setCatalog(catalog: CommandCatalog | undefined) {
      if (disposed || (catalog?.revision === catalogRevision && catalog?.ownerGeneration === ownerGeneration)) return;
      if (!catalog?.commands.length || catalog.ownerGeneration !== ownerGeneration) clearSelection();
      ownerGeneration = catalog?.ownerGeneration;
      catalogRevision = catalog?.revision;
      pendingCatalog = catalog;
      commands = [];
      refresh();
    },
    // Legacy standalone hosts supply raw command records with no revision contract.
    setCommands(raw: unknown) {
      if (disposed) return;
      const next = resolve(raw);
      if (JSON.stringify(next) === JSON.stringify(commands)) return;
      commands = next;
      refresh();
    },
  };
}
