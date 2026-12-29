import createDOMPurify, { type WindowLike } from "dompurify";
import { measureWork, type PerformanceProbe } from '../performance-diagnostics';
import hljs from "highlight.js/lib/common";
import elixir from "highlight.js/lib/languages/elixir";
import erlang from "highlight.js/lib/languages/erlang";
import { marked, type Token, type Tokens } from "marked";
import { setCodeIcon } from './code-actions';
import { imageLinkKind } from '../image-link';
import { audioLinkKind } from '../audio-link';

export const MARKDOWN_OPTIONS = { breaks: true, gfm: true } as const;
interface MarkdownRenderOptions { detectUnlabeledCode?: boolean; mermaidFences?: boolean; markMediaLinks?: boolean; }
export interface SafeMarkdownRenderer {
  render(markdown: string, options?: MarkdownRenderOptions): string;
  renderTokens(tokens: Token[]): string;
  renderCode(source: string, language?: string): string;
}

// The common bundle omits BEAM languages. Register these locally; no runtime fetches.
hljs.registerLanguage('elixir', elixir);
hljs.registerLanguage('erlang', erlang);

// Relevance is a heuristic, not a probability. Reject weak and closely tied guesses.
const AUTO_DETECT_MIN_RELEVANCE = 6;
const AUTO_DETECT_MIN_LEAD = 2;
const AUTO_DETECT_MIN_RATIO = 1.5;

const SANITIZE_OPTIONS = {
  ALLOWED_TAGS: [
    "a", "blockquote", "br", "code", "del", "details", "div", "em", "h1", "h2", "h3", "h4", "h5", "h6",
    "hr", "input", "li", "ol", "p", "pre", "span", "strong", "summary", "table", "tbody", "td", "th", "thead", "tr", "ul",
  ],
  ALLOWED_ATTR: ["checked", "class", "colspan", "href", "start", "title", "type"],
  ALLOW_DATA_ATTR: false,
  ALLOWED_URI_REGEXP: /^(?:(?:https?|file):|[^:\s?#]*[./][^:\s?#]*:\d+(?::\d+)?$|[a-z]:[\\/]|(?!(?:[a-z][a-z0-9+.-]*:|\/\/))[^\s])/i,
  FORBID_ATTR: ["style"],
};

/**
 * Render GitHub-flavoured Markdown without exposing a raw HTML or executable URL sink.
 * Highlight.js receives only textContent and its output is sanitized again before insertion.
 */
export function createSafeMarkdownRenderer(window: Window, probe?: PerformanceProbe): SafeMarkdownRenderer {
  const purifier = createDOMPurify(window as unknown as WindowLike);

  const highlightCode = (code: Element, source: string, language?: string): void => {
    const normalized = language?.trim().toLowerCase();
    if (!normalized || !hljs.getLanguage(normalized)) return;
    const result = measureWork(probe, 'markdown-highlight', () => hljs.highlight(source, { language: normalized, ignoreIllegals: true }));
    code.innerHTML = purifier.sanitize(result.value, SANITIZE_OPTIONS);
  };

  return {
    renderCode(source: string, language = ''): string {
      const root = window.document.createElement('div');
      const pre = window.document.createElement('pre');
      const code = window.document.createElement('code');
      code.textContent = source;
      highlightCode(code, source, language);
      pre.append(code); root.append(pre);
      decorateCodeBlock(window.document, code, language.trim() || 'plain text');
      root.querySelector('.code-popout')?.remove();
      return root.innerHTML;
    },
    render(markdown, options): string {
      // Match only complete fenced blocks from Marked's code tokens, not raw HTML or an open streaming fence.
      const marker = options?.mermaidFences && /\bmermaid\b/i.test(markdown) ? `nimrod-mermaid-${window.crypto.randomUUID()}` : undefined;
      const linkMarker = options?.markMediaLinks && /[\[(<.:]/.test(markdown)
        ? `nimrod-media-link-${window.crypto.randomUUID()}` : undefined;
      const embedMarker = linkMarker && `${linkMarker}-embed`;
      const renderer = marker || linkMarker ? new marked.Renderer() : undefined;
      if (renderer && linkMarker) {
        const mark = (link: string, embed = false) => link.replace(/^<a /, `<a class="${linkMarker}${embed ? ` ${embedMarker}` : ''}" `);
        let linkDepth = 0;
        renderer.link = function (token) {
          linkDepth++;
          try {
            const link = marked.Renderer.prototype.link.call(this, token);
            return imageLinkKind(token.href) || audioLinkKind(token.href) ? mark(link) : link;
          } finally { linkDepth--; }
        };
        renderer.image = function (token) {
          // Route local Markdown embeds through the same validated preview path
          // as ordinary links. Never emit a webview image URL for these files.
          if (linkDepth || !isSafeLink(token.href) || imageLinkKind(token.href) !== 'local')
            return marked.Renderer.prototype.image.call(this, token);
          const text = token.text || 'Linked image';
          return mark(marked.Renderer.prototype.link.call(this, {
            ...token, type: 'link', text, tokens: [{ type: 'text', raw: text, text }],
          }), true);
        };
      }
      if (renderer && marker) renderer.code = function (token) {
        return marked.Renderer.prototype.code.call(this, closedMermaidFence(token) ? { ...token, lang: marker } : token);
      };
      const html = measureWork(probe, 'markdown-parse', () => marked.parse(markdown || '', { ...MARKDOWN_OPTIONS, async: false, renderer }));
      return renderHtml(html, options, marker, linkMarker, embedMarker);
    },
    renderTokens(tokens): string {
      return renderHtml(measureWork(probe, 'markdown-parse', () => marked.parser(tokens, MARKDOWN_OPTIONS)));
    },
  };

  function renderHtml(html: string, options: MarkdownRenderOptions = {}, mermaidMarker?: string, linkMarker?: string, embedMarker?: string): string {
    const root = window.document.createElement("div");
    measureWork(probe, 'markdown-sanitize', () => { root.innerHTML = purifier.sanitize(html, SANITIZE_OPTIONS); });

    measureWork(probe, 'markdown-decorate', () => {
      for (const code of root.querySelectorAll("pre > code")) {
        const source = code.textContent || "";
        const language = languageFromClass(code.className);
        const mermaid = mermaidMarker !== undefined && language === mermaidMarker;
        const explicitLanguage = mermaid ? 'mermaid' : language;
        if (mermaid) code.className = 'language-mermaid';
        let label = explicitLanguage || "plain text";
        if (explicitLanguage) {
          // Any explicit label wins, including plain text and unsupported languages.
          highlightCode(code, source, explicitLanguage);
        } else if (options.detectUnlabeledCode) {
          const result = measureWork(probe, 'markdown-auto-highlight', () => hljs.highlightAuto(source));
          const runnerUp = result.secondBest?.relevance ?? 0;
          if (result.language && result.relevance >= AUTO_DETECT_MIN_RELEVANCE
            && result.relevance - runnerUp >= AUTO_DETECT_MIN_LEAD
            && result.relevance >= runnerUp * AUTO_DETECT_MIN_RATIO) {
            code.innerHTML = purifier.sanitize(result.value, SANITIZE_OPTIONS);
            label = `${result.language} (detected)`;
          }
        }
        decorateCodeBlock(window.document, code, label);
        if (mermaid) code.closest('.code-block')?.setAttribute('data-mermaid-fence', '');
      }

      for (const link of root.querySelectorAll("a")) {
        const href = link.getAttribute("href") || "";
        if (!isSafeLink(href)) link.removeAttribute("href");
        else if (linkMarker && link.classList.contains(linkMarker)) {
          link.classList.remove(linkMarker);
          const embed = !!embedMarker && link.classList.contains(embedMarker);
          if (embed) link.classList.remove(embedMarker);
          link.setAttribute('data-markdown-media-link', embed ? 'embed' : '');
        }
      }
    });

    // Everything derived from Markdown was sanitized before decoration. The header is
    // constructed with DOM APIs, so it cannot carry raw Markdown attributes or handlers.
    return measureWork(probe, 'markdown-serialize', () => root.innerHTML);
  }
}

function closedMermaidFence(token: Tokens.Code): boolean {
  const opening = /^ {0,3}(`{3,}|~{3,})[ \t]*mermaid[ \t]*\r?\n/i.exec(token.raw);
  if (!opening) return false;
  const fence = opening[1];
  return new RegExp(`^ {0,3}${fence[0]}{${fence.length},}[ \\t]*(?:\\r?\\n|$)`, 'm').test(token.raw.slice(opening[0].length));
}

export function isSafeLink(value: string): boolean {
  if (!value || /[\u0000-\u0020\u007f]/.test(value) || value.startsWith('//') || value.startsWith('#')) return false;
  if (/^file:/i.test(value)) {
    try { const url = new URL(value); return !url.hostname || url.hostname === 'localhost'; } catch { return false; }
  }
  if (/^[^:\s?#]*[./][^:\s?#]*:\d+(?::\d+)?$/.test(value) || /^[a-z]:[\\/]/i.test(value)) return true;
  if (/^[a-z][a-z0-9+.-]*:/i.test(value)) return isSafeExternalHttpUrl(value);
  return true; // Project-relative/absolute file; Rust validates existence on click.
}

export function isSafeExternalHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

export function codeBlockSource(block: Element): string | undefined {
  const code = block.querySelector("pre > code");
  return code ? code.textContent || "" : undefined;
}

function decorateCodeBlock(document: Document, code: Element, label: string): void {
  const pre = code.parentElement;
  if (!pre || pre.tagName !== "PRE") return;

  const block = document.createElement("div");
  block.className = "code-block";
  const header = document.createElement("div");
  header.className = "code-block-header";
  const language = document.createElement("span");
  language.className = "code-language";
  language.textContent = label;
  const copy = document.createElement("button");
  copy.className = "code-copy code-action";
  copy.type = "button";
  copy.title = 'Copy to clipboard';
  setCodeIcon(copy, 'copy');
  copy.setAttribute("aria-label", `Copy ${label} code`);
  const popout = document.createElement('button');
  popout.className = 'code-popout code-action';
  popout.type = 'button';
  popout.title = 'Pop out a read-only snapshot in a separate window. Keep it visible while the conversation continues.';
  popout.setAttribute('aria-label', 'Pop out code block');
  setCodeIcon(popout, 'popout');
  const status = document.createElement("span");
  status.className = "code-copy-status";
  status.setAttribute("role", "status");
  status.setAttribute("aria-live", "polite");

  pre.replaceWith(block);
  header.append(language, popout, copy, status);
  block.append(header, pre);
}

function languageFromClass(className: string): string | undefined {
  const match = /(?:^|\s)language-([^\s]+)(?:\s|$)/i.exec(className);
  return match?.[1];
}
