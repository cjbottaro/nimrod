// Regenerate the packaged HTML references from the public TSX contributions:
// node --import tsx --import ./test/solid-client.mjs src/ui-templates/generate.mjs
import { writeFileSync } from 'node:fs';
import { activate } from './defaults.tsx';
import { prepareExtensionLayout } from './prepare.ts';

const { layout, projectBar } = activate();
for (const [file, kind, component] of [
  ['layout.html', 'layout', layout],
  ['project-bar.html', 'projectBar', projectBar],
]) {
  const container = document.createElement('div');
  container.innerHTML = prepareExtensionLayout(kind, component);
  // Ignore compiler insertion markers and normalize attribute order.
  for (const element of container.querySelectorAll('*')) {
    for (const node of [...element.childNodes]) if (node.nodeType === 8) node.remove();
    const names = element.getAttributeNames().sort();
    for (const name of names) {
      const value = element.getAttribute(name);
      element.removeAttribute(name);
      element.setAttribute(name, value);
    }
  }
  const html = [...container.children].map(node => node.outerHTML).join('\n') + '\n';
  writeFileSync(new URL(file, import.meta.url), html);
}
