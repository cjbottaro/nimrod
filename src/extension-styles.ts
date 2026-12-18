import { tokenize, TokenType, type CSSToken } from '@csstools/css-tokenizer';

// CSS with explicit resource references is never mounted. In declaration values, use
// a positive list so new image/resource functions are not implicitly enabled.
const resourceFunctions = new Set(['url', 'src', 'image', 'image-set', '-webkit-image-set']);
const valueFunctions = new Set(`
  var env calc min max clamp round mod rem abs sign sqrt pow hypot log exp sin cos tan asin acos atan atan2
  rgb rgba hsl hsla hwb lab lch oklab oklch color color-mix light-dark
  linear-gradient radial-gradient conic-gradient repeating-linear-gradient repeating-radial-gradient repeating-conic-gradient
  translate translatex translatey translatez translate3d scale scalex scaley scalez scale3d
  rotate rotatex rotatey rotatez rotate3d skew skewx skewy matrix matrix3d perspective
  blur brightness contrast drop-shadow grayscale hue-rotate invert opacity saturate sepia
  cubic-bezier steps linear minmax repeat fit-content inset rect xywh circle ellipse polygon path
  counter counters
`.trim().split(/\s+/));

function unsupported(reason: string): never {
  throw new Error(`Extension CSS: ${reason}`);
}

function trivia(token: CSSToken | undefined): boolean {
  return token?.[0] === TokenType.Whitespace || token?.[0] === TokenType.Comment;
}

function serialize(tokens: CSSToken[]): string {
  let start = 0, end = tokens.length;
  while (start < end && trivia(tokens[start])) start++;
  while (end > start && trivia(tokens[end - 1])) end--;
  // Keep token boundaries but remove comment payloads, including source map directives.
  return tokens.slice(start, end).map(token => token[0] === TokenType.Comment ? '/**/' : token[1]).join('');
}

export function scopeExtensionCss(css: string, scope: string): string {
  if (!scope || /[^a-z0-9-]/.test(scope)) unsupported('invalid scope');
  const tokens = tokenize({ css }, { onParseError: error => unsupported(error.message) });
  let cursor = 0;
  const prefix = `:where([data-extension-scope="${scope}"])`;
  const peek = () => tokens[cursor]?.[0] ?? TokenType.EOF;
  const skipTrivia = () => { while (trivia(tokens[cursor])) cursor++; };
  function expect(type: TokenType, reason: string) {
    if (peek() !== type) unsupported(reason);
    cursor++;
  }

  function read(mode: 'selector' | 'condition' | 'value'): CSSToken[] {
    const start = cursor;
    const closing: TokenType[] = [];
    while (peek() !== TokenType.EOF) {
      const token = tokens[cursor];
      const type = token[0];
      if (!closing.length && (type === TokenType.OpenCurly || type === TokenType.CloseCurly
        || type === TokenType.Semicolon || (mode === 'selector' && type === TokenType.Comma))) break;
      if (type === TokenType.Function) {
        const name = token[4].value.toLowerCase();
        if (resourceFunctions.has(name)) unsupported(`resource function ${name}() is not supported`);
        if (mode === 'value' && !valueFunctions.has(name)) unsupported(`unsupported value function ${name}()`);
        closing.push(TokenType.CloseParen);
      } else if (type === TokenType.OpenParen) {
        closing.push(TokenType.CloseParen);
      } else if (type === TokenType.OpenSquare) {
        closing.push(TokenType.CloseSquare);
      } else if (type === TokenType.CloseParen || type === TokenType.CloseSquare) {
        if (closing.pop() !== type) unsupported('unbalanced parentheses or brackets');
      } else if (type === TokenType.OpenCurly || type === TokenType.CloseCurly || type === TokenType.Semicolon) {
        unsupported('unexpected block or semicolon');
      } else if (type === TokenType.URL || type === TokenType.BadURL) {
        unsupported('URLs are not supported');
      } else if (type === TokenType.AtKeyword || type === TokenType.CDO || type === TokenType.CDC || type === TokenType.BadString) {
        unsupported('unexpected at-rule or invalid CSS token');
      } else if (type === TokenType.Delim) {
        const char = token[4].value;
        if (char === '<' && mode !== 'condition') unsupported('markup is not supported');
        if (mode === 'selector' && char === '&') unsupported('nesting selectors are not supported');
        if (mode === 'selector' && !closing.length && char === '|') unsupported('column combinators and namespaces are not supported');
      }
      cursor++;
    }
    if (closing.length) unsupported('unbalanced parentheses or brackets');
    return tokens.slice(start, cursor);
  }

  function declarations(): string {
    const output: string[] = [];
    for (;;) {
      skipTrivia();
      if (peek() === TokenType.Semicolon) { cursor++; continue; }
      if (peek() === TokenType.CloseCurly) { cursor++; return output.join(' '); }
      const name = tokens[cursor];
      expect(TokenType.Ident, 'expected a property; nested CSS rules are not supported');
      skipTrivia();
      expect(TokenType.Colon, 'expected a declaration colon');
      const value = serialize(read('value'));
      if (peek() !== TokenType.Semicolon && peek() !== TokenType.CloseCurly) {
        unsupported('expected a declaration end; nested CSS rules are not supported');
      }
      output.push(`${name[1]}: ${value};`);
    }
  }

  function rules(depth: number): string {
    if (depth > 32) unsupported('group rules nested too deeply');
    const output: string[] = [];
    for (;;) {
      skipTrivia();
      const token = tokens[cursor];
      if (peek() === TokenType.EOF && !depth) break;
      if (peek() === TokenType.CloseCurly && depth) { cursor++; break; }
      if (token?.[0] === TokenType.AtKeyword) {
        cursor++;
        const name = token[4].value.toLowerCase();
        if (name !== 'media' && name !== 'supports') unsupported(`@${name} is not supported`);
        const condition = serialize(read('condition'));
        if (!condition) unsupported(`@${name} requires a condition`);
        expect(TokenType.OpenCurly, `@${name} requires a rule block`);
        output.push(`@${name} ${condition} {\n${rules(depth + 1)}\n}`);
        continue;
      }
      const selectors: string[] = [];
      for (;;) {
        skipTrivia();
        const first = tokens[cursor];
        // A relative selector could select a sibling of the scope root rather than
        // a descendant. Later sibling combinators only act on strict descendants.
        if (first?.[0] === TokenType.Delim && ['>', '+', '~'].includes(first[4].value)) {
          unsupported('selectors must not begin with a combinator');
        }
        const selector = serialize(read('selector'));
        if (!selector) unsupported('expected a nonempty selector');
        selectors.push(`${prefix} ${selector}`);
        if (peek() !== TokenType.Comma) break;
        cursor++;
      }
      expect(TokenType.OpenCurly, 'expected a style rule block');
      output.push(`${selectors.join(', ')} { ${declarations()} }`);
    }
    return output.join('\n');
  }

  return rules(0);
}

/** Mount activation-owned CSS on strict descendants of host-marked UI roots. */
export function mountExtensionStyles(doc: Document, scope: string, css: string): () => void {
  const scoped = scopeExtensionCss(css, scope);
  if (!scoped) return () => {};
  const style = doc.createElement('style');
  style.setAttribute('data-extension-styles', scope);
  style.textContent = scoped;
  try {
    doc.head.append(style);
  } catch (error) {
    style.remove();
    throw error;
  }
  return () => style.remove();
}
