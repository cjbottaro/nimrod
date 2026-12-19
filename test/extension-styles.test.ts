import assert from 'node:assert/strict';
import test from 'node:test';
import { JSDOM } from 'jsdom';
import { mountExtensionStyles } from '../src/extension-styles';

const prefix = ':where([data-extension-scope="ext-1"])';

test('extension rules match only strict descendants and cleanup affects only that mount', () => {
  const { window } = new JSDOM(`
    <div id="root" data-extension-scope="ext-1" class="chip">
      <div id="owned" class="chip"></div><button id="sibling"></button>
    </div>
    <button id="outside"></button>
    <div data-extension-scope="ext-2"><div id="unowned" class="chip"></div></div>
  `);
  try {
    const { document } = window;
    const dispose = mountExtensionStyles(document, 'ext-1', '.chip, .chip + button { color: red }');
    const disposeOther = mountExtensionStyles(document, 'ext-2', '.chip { color: blue }');
    const sheet = document.querySelector<HTMLStyleElement>('style[data-extension-styles="ext-1"]')?.sheet;
    assert.ok(sheet);
    const rule = sheet.cssRules[0] as CSSStyleRule;
    assert.equal(rule.selectorText, `${prefix} .chip, ${prefix} .chip + button`);
    assert.deepEqual([...document.querySelectorAll(rule.selectorText)].map(element => element.id), ['owned', 'sibling']);
    dispose();
    dispose();
    assert.deepEqual([...document.querySelectorAll('style')].map(node => node.dataset.extensionStyles), ['ext-2']);
    disposeOther();
    assert.equal(document.querySelector('style'), null);
  } finally { window.close(); }
});

test('selector lists preserve functional pseudos, pseudo-elements, strings and escapes inside group rules', () => {
  const { window } = new JSDOM();
  try {
    const { document } = window;
    const css = String.raw`
      @media (min-width: 20rem), (prefers-reduced-motion: reduce) {
        @supports (display: grid) {
          .row:is(.chosen, .active):not([data-label="x,y"]) > button:hover::before,
          .tag\,draft:nth-child(2n of .visible, .pinned) { color: var(--accent, rgb(1, 2, 3)); }
        }
      }
    `;
    const dispose = mountExtensionStyles(document, 'ext-1', css);
    assert.equal(document.querySelector('style')?.textContent, [
      '@media (min-width: 20rem), (prefers-reduced-motion: reduce) {',
      '@supports (display: grid) {',
      `${prefix} .row:is(.chosen, .active):not([data-label="x,y"]) > button:hover::before, `
        + String.raw`${prefix} .tag\,draft:nth-child(2n of .visible, .pinned) { color: var(--accent, rgb(1, 2, 3)); }`,
      '}', '}',
    ].join('\n'));
    dispose();
  } finally { window.close(); }
});

test('unsafe and malformed sheets fail atomically without attaching even temporarily', () => {
  const { window } = new JSDOM();
  try {
    const { document } = window;
    const observer = new window.MutationObserver(() => {});
    observer.observe(document.head, { childList: true });
    for (const css of [
      '@import "https://example.invalid/remote.css";',
      String.raw`@media print { @\69mport "remote.css"; }`,
      '@font-face { font-family: example; src: url(remote.woff2) }',
      '@keyframes animation { to { opacity: 1 } }',
      '@layer defaults { .row { color: red } }',
      '@supports (display: flex) { @namespace svg url(example.svg); }',
      '.row { background: url(../asset.png) }',
      String.raw`.row { --nested: var(--missing, U\52 L("https://example.invalid/asset")) }`,
      '.row { fill: url(#local) }',
      '.row { cursor: url("data:image/png;base64,AA"), auto }',
      '.row { background: -webkit-image-set("//example.invalid/asset" 1x) }',
      String.raw`.row { background: \69 mage-set("remote.png" 1x) }`,
      '.row { background: image("remote.png") }',
      '.row { background: src("remote.png") }',
      '.row { background: paint(unapproved) }',
      '.row, /**/ + .outside { color: red }',
      '.row, ~ .outside { color: red }',
      '.row || .outside { color: red }',
      '.row, { color: red }',
      '.row { & + .outside { color: red } }',
      '.row { @media print { color: red } }',
      ':is(&) { color: red }',
      '.row:not(.other { color: red }',
      '.row { color: red',
      '.row { color: red } /* unterminated',
      '<style>.outside { color: red }</style>',
      '<!-- .outside { color: red } -->',
    ]) {
      assert.throws(() => mountExtensionStyles(document, 'ext-1', `.valid { opacity: 1 } ${css}`), /Extension CSS:/, css);
      assert.deepEqual(observer.takeRecords(), [], css);
    }
    assert.throws(() => mountExtensionStyles(document, 'ext-1\n', '.row { color: red }'), /invalid scope/);
    assert.equal(document.querySelector('style'), null);
  } finally { window.close(); }
});

test('comments cannot add external source maps and quoted content is text, not markup', () => {
  const { window } = new JSDOM();
  try {
    const { document } = window;
    const dispose = mountExtensionStyles(document, 'ext-1', `
      /*# sourceMappingURL=https://example.invalid/leading.css.map */
      .chip::after { content: "</style><b>literal</b>"; color: /*# sourceMappingURL=remote.map */ red; }
    `);
    assert.equal(document.querySelector('b'), null);
    const style = document.querySelector('style')!;
    assert.match(style.textContent!, /content: "<\/style><b>literal<\/b>"/);
    assert.doesNotMatch(style.textContent!, /sourceMappingURL/);
    dispose();
    mountExtensionStyles(document, 'ext-1', '/* no rules */')();
    assert.equal(document.querySelector('style'), null);
  } finally { window.close(); }
});

test('a failed DOM insertion leaves no mounted style', () => {
  const { window } = new JSDOM();
  try {
    const { document } = window;
    const append = document.head.append.bind(document.head);
    document.head.append = (...nodes) => {
      append(...nodes);
      throw new Error('insertion failed');
    };
    assert.throws(() => mountExtensionStyles(document, 'ext-1', '.row { opacity: 1 }'), /insertion failed/);
    assert.equal(document.querySelector('style'), null);
  } finally { window.close(); }
});
