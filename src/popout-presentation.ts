import { createRenderEffect, createRoot, createSignal, onCleanup } from 'solid-js';
import { setCodeIcon, showCopyResult } from './pi/code-actions';
import { codeBlockSource, createSafeMarkdownRenderer } from './pi/safe-markdown';
import { createPopoutTrim } from './popout-trim';
import { responseMarkdown, type ResponseTrim } from './response-markdown';
import type { PopoutSnapshot } from './session-popouts';

const LANGUAGE_TITLES: Record<string, string> = {
  markdown: 'Markdown', md: 'Markdown', mkd: 'Markdown', mkdown: 'Markdown',
  typescript: 'TypeScript', ts: 'TypeScript', javascript: 'JavaScript', js: 'JavaScript',
  python: 'Python', py: 'Python', rust: 'Rust', rs: 'Rust',
  json: 'JSON', html: 'HTML', xml: 'XML', css: 'CSS', sql: 'SQL', yaml: 'YAML', yml: 'YAML',
  bash: 'Bash', sh: 'Shell', shell: 'Shell', text: 'Plain text', plaintext: 'Plain text', 'plain text': 'Plain text',
};

export function isMarkdownLanguage(language: string): boolean {
  return ['markdown', 'md', 'mkdown', 'mkd'].includes(language.trim().toLowerCase());
}

// Read headings from the sanitized, rendered document: Markdown syntax, entities,
// inline formatting and fenced examples should not leak into the native title.
export function popoutTitle(text: string, language: string, rendered: Element): string {
  const clean = (value: string) => value.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  const markdown = isMarkdownLanguage(language);
  const heading = markdown ? Array.from(rendered.querySelectorAll('h1, h2, h3, h4, h5, h6'))
    .map(node => clean(node.textContent || '')).find(Boolean) : undefined;
  const firstLine = markdown ? undefined : text.split(/\r?\n/).find(line => clean(line));
  const fallback = clean(LANGUAGE_TITLES[language.trim().toLowerCase()] || language) || 'Plain text';
  const label = heading || (firstLine ? clean(firstLine) : fallback);
  // Bound work and avoid splitting a Unicode code point in a long first line.
  const characters = Array.from(label.slice(0, 162));
  return characters.length > 80 ? characters.slice(0, 79).join('') + '…' : label;
}

export interface PopoutViewSnapshot extends PopoutSnapshot { trim?: ResponseTrim; }

interface PopoutPresentationHost {
  title(title: string): void;
  copy(source: string): Promise<void>;
  openLink(href: string): Promise<void>;
  saveTrim(trim: ResponseTrim | null): Promise<void>;
  report(message: string): void;
}

/** Retained reference viewport. Only the sanitized Markdown leaf repaints on a trim frame. */
export function createPopoutPresentation(win: Window, host: PopoutPresentationHost) {
  return createRoot(dispose => {
    const document = win.document;
    const realm = win as Window & typeof globalThis;
    const content = document.createElement('main'); content.className = 'popout-content';
    content.setAttribute('aria-label', 'Pop-out content');
    const rendered = document.createElement('div'); rendered.className = 'markdown popout-document';
    content.append(rendered);
    document.body.append(content);
    onCleanup(() => content.remove());

    const [snapshot, show] = createSignal<PopoutViewSnapshot>();
    createRenderEffect(() => {
      const capture = snapshot();
      if (!capture) return;
      const renderer = createSafeMarkdownRenderer(win);
      const isMarkdown = isMarkdownLanguage(capture.language);
      const paint = (html: string) => {
        rendered.innerHTML = html;
        rendered.querySelectorAll('.code-popout').forEach(button => button.remove());
      };
      paint(isMarkdown ? renderer.render(capture.text) : renderer.renderCode(capture.text, capture.language));
      // Resolve the title from the full sanitized capture, never the kept range.
      const title = popoutTitle(capture.text, capture.language, rendered);
      document.title = title;
      host.title(title);

      const markdown = isMarkdown && capture.response ? responseMarkdown(capture.text) : undefined;
      const initialRange = markdown && markdown.valid(capture.trim) ? capture.trim : undefined;
      const [preview, setPreview] = createSignal<{ range: ResponseTrim; reveal: keyof ResponseTrim } | undefined>(
        initialRange && { range: initialRange, reveal: 'start' },
      );
      if (markdown) createRenderEffect(() => {
        const kept = preview();
        if (!kept) return;
        paint(renderer.renderTokens(markdown.tokens(kept.range)));
        content.scrollTop = kept.reveal === 'start' ? 0 : content.scrollHeight;
      });

      let copySource = () => capture.text;
      let toolbar: HTMLElement | undefined;
      rendered.classList.toggle('popout-markdown', isMarkdown && !capture.response);
      if (isMarkdown) {
        toolbar = document.createElement(capture.response ? 'header' : 'div');
        toolbar.className = capture.response ? 'popout-response-toolbar' : 'popout-copy-source';
        const copy = document.createElement('button'); copy.type = 'button';
        copy.className = 'code-copy code-action'; copy.dataset.copySnapshot = 'true';
        copy.title = 'Copy Markdown source to clipboard'; copy.setAttribute('aria-label', 'Copy Markdown source');
        setCodeIcon(copy, 'copy');
        const status = document.createElement('span'); status.className = 'code-copy-status';
        status.setAttribute('role', 'status'); status.setAttribute('aria-live', 'polite');
        toolbar.append(copy, status);
        if (capture.response) content.before(toolbar); else document.body.append(toolbar);
        if (markdown) {
          const trim = createPopoutTrim(win, {
            initial: initialRange ?? markdown.full, full: markdown.full,
            preview: (range, reveal) => setPreview({ range, reveal }),
            save: value => host.saveTrim(value),
            report: error => host.report(`Could not save response trim: ${String(error)}`),
          });
          toolbar.prepend(trim.track);
          // Copy reflects the current cuts even before the next preview frame.
          copySource = () => markdown.source(trim.range());
          onCleanup(trim.dispose);
        }
      }

      let retired = false;
      const click = async (event: MouseEvent) => {
        const target = event.target instanceof realm.Element ? event.target : null;
        if (!target || (!rendered.contains(target) && !toolbar?.contains(target))) return;
        const copy = target.closest<HTMLButtonElement>('button.code-copy');
        if (copy && !copy.disabled) {
          const status = copy.parentElement?.querySelector<HTMLElement>('.code-copy-status');
          const block = copy.closest('.code-block');
          const source = copy.dataset.copySnapshot ? copySource() : block ? codeBlockSource(block) : undefined;
          if (source === undefined || !status) return;
          copy.disabled = true;
          try {
            await host.copy(source);
            if (!retired && copy.isConnected) showCopyResult(copy, status, true);
          } catch (error) {
            if (retired) return;
            copy.disabled = false; status.textContent = ''; setCodeIcon(copy, 'copy');
            host.report(`Could not copy source: ${String(error)}`);
          }
          return;
        }
        const link = target.closest('a');
        if (link) {
          event.preventDefault();
          const href = link.getAttribute('href');
          if (href) {
            try { await host.openLink(href); }
            catch (error) { if (!retired) host.report(`Could not open link: ${error}`); }
          }
        }
      };
      document.body.addEventListener('click', click);
      onCleanup(() => {
        retired = true;
        document.body.removeEventListener('click', click);
        toolbar?.remove();
        rendered.replaceChildren();
      });
    });
    return { show, dispose };
  });
}
