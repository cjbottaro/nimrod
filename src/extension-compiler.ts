import type { PluginObj, types as t } from '@babel/core';
import { availablePlugins, disableScriptTags, transform } from '@babel/standalone';
import solid from 'babel-preset-solid';

// Standalone otherwise scans the document for executable text/babel scripts.
if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') disableScriptTags();

const hostModules = new Set(['@nimrod/sdk', '@nimrod/ui', '@nimrod/cards', '@nimrod/layout', 'solid-js', 'solid-js/store', 'solid-js/web']);
const scripts = ['.js', '.ts', '.jsx', '.tsx'];
type Files = Readonly<Record<string, string>>;

function normalize(path: string): string {
  if (/^(?:\/|\w+:)|[\\?#\0]/.test(path)) throw new Error(`Invalid relative path "${path}"`);
  const result: string[] = [];
  for (const part of path.split('/')) {
    if (!part || part === '.') continue;
    if (part !== '..') result.push(part);
    else if (!result.pop()) throw new Error(`Path escapes the extension: "${path}"`);
  }
  return result.join('/');
}

function resolve(files: Files, importer: string, source: string): string {
  if (hostModules.has(source)) return source;
  if (!/^\.\.?\//.test(source)) throw new Error(`Unsupported import "${source}"`);
  const path = normalize(importer.slice(0, importer.lastIndexOf('/') + 1) + source);
  const candidates = scripts.some(ext => path.endsWith(ext)) || path.endsWith('.css')
    ? [path]
    : [...scripts.map(ext => path + ext), ...scripts.map(ext => (path ? path + '/' : '') + 'index' + ext)];
  const found = candidates.find(candidate => Object.hasOwn(files, candidate));
  if (!found) throw new Error(`Cannot resolve "${source}" in the approved snapshot`);
  return found;
}

type Declaration = t.ImportDeclaration | t.ExportNamedDeclaration | t.ExportAllDeclaration;

function compileScript(filename: string, files: Files) {
  const dependencies = new Set<string>();
  function dependency(node: Declaration, source: string) {
    if (node.attributes?.length || node.assertions?.length) throw new Error('Import attributes are unsupported');
    const id = resolve(files, filename, source);
    if (id.endsWith('.css') && (node.type !== 'ImportDeclaration' || node.specifiers.length)) {
      throw new Error(`CSS requires a side-effect import: import "${source}"`);
    }
    return id;
  }

  const linker: PluginObj = {
    // Inspect original syntax before TypeScript erasure or JSX lowering. This
    // restricts the module graph, not the privileges of trusted extension code.
    pre(file) {
      if (file.ast.program.interpreter) throw new Error('A module cannot have a shebang');
      file.path.traverse({
        enter(path) {
          const node = path.node;
          switch (node.type) {
            case 'ImportDeclaration':
            case 'ExportNamedDeclaration':
            case 'ExportAllDeclaration':
              if (node.source) dependency(node, node.source.value);
              break;
            case 'Import':
            case 'ImportExpression':
              throw path.buildCodeFrameError('Dynamic import() is unsupported');
            case 'MetaProperty':
              if (node.meta.name === 'import') throw path.buildCodeFrameError('import.meta is unsupported');
              break;
            case 'TSImportEqualsDeclaration':
            case 'TSExportAssignment':
              throw path.buildCodeFrameError('Only ES module imports and exports are supported');
            case 'Identifier':
              if (node.name === 'require' && path.isReferencedIdentifier() && !path.scope.hasBinding('require')) {
                throw path.buildCodeFrameError('Use a static import instead of require()');
              }
              break;
            case 'VariableDeclaration':
              if (node.kind === 'await using' && !path.getFunctionParent()) {
                throw path.buildCodeFrameError('Top-level await is unsupported');
              }
              break;
            case 'AwaitExpression':
            case 'ForOfStatement':
              if ((node.type === 'AwaitExpression' || node.await) && !path.getFunctionParent()) {
                throw path.buildCodeFrameError('Top-level await is unsupported');
              }
          }
        },
      });
    },
    visitor: {
      Program: {
        exit(program) {
          // Only runtime edges survive here, including Solid's web helpers.
          for (const statement of program.get('body')) {
            const node = statement.node;
            if (node.type !== 'ImportDeclaration' && node.type !== 'ExportNamedDeclaration'
              && node.type !== 'ExportAllDeclaration') continue;
            if (!node.source) continue;
            const id = dependency(node, node.source.value);
            dependencies.add(id);
            if (id.endsWith('.css')) statement.remove();
            else node.source.value = id;
          }
        },
      },
    },
  };
  const jsx = filename.endsWith('x');
  const typescript = /\.tsx?$/.test(filename);
  const { code } = transform(files[filename], {
    filename, sourceType: 'module', comments: false,
    plugins: typescript ? [['transform-typescript', { isTSX: jsx, allowDeclareFields: true }]] : [],
    // Babel runs presets right-to-left. Solid must finish generating imports
    // before linking and converting the resulting module to a static factory.
    presets: [
      { plugins: [
        availablePlugins['transform-export-namespace-from'], linker,
        [availablePlugins['transform-modules-commonjs'], { importInterop: 'none' }],
      ] },
      ...(jsx ? [[solid, { generate: 'dom', delegateEvents: false }]] : []),
    ],
  });
  if (code == null) throw new Error('Babel returned no code');
  return { code, dependencies };
}

/** Compile only the reachable portion of an already approved in-memory snapshot. */
export function compileExtension(entry: string, files: Files): { code: string; css: string } {
  const root = normalize(entry);
  if (!/\.[jt]sx?$/.test(root) || !Object.hasOwn(files, root)) {
    throw new Error(`Invalid or missing extension entry "${entry}"`);
  }
  const visiting = new Set<string>();
  const emitted = new Set<string>();
  const factories: string[] = [];
  const setup: string[] = [];
  const styles: string[] = [];

  function visit(id: string, importer: string) {
    if (emitted.has(id)) return;
    if (visiting.has(id)) throw new Error(`${importer}: circular import of "${id}"`);
    visiting.add(id);
    const key = JSON.stringify(id);
    if (hostModules.has(id)) {
      const message = JSON.stringify(`${importer}: missing host module "${id}"`);
      setup.push(`if (!Object.hasOwn(modules, ${key})) throw new Error(${message});`,
        `values[${key}] = modules[${key}];`);
    } else if (id.endsWith('.css')) {
      if (/@import\b/i.test(files[id])) throw new Error(`${id}: use script imports instead of CSS @import`);
      styles.push(files[id]);
    } else {
      let script;
      try {
        script = compileScript(id, files);
      } catch (error) {
        throw new Error(`${id}: ${error instanceof Error ? error.message : String(error)}`);
      }
      for (const child of script.dependencies) visit(child, id);
      const name = `factory${factories.length}`;
      factories.push(`function ${name}(exports, require) {\n${script.code}\n}`);
      setup.push(`${name}(values[${key}] = {}, load);`);
    }
    visiting.delete(id);
    emitted.add(id);
  }

  visit(root, root);
  const code = `${factories.join('\n')}
export function instantiate(modules) {
  const values = Object.create(null);
  const load = id => values[id];
  ${setup.join('\n  ')}
  return values[${JSON.stringify(root)}];
}`;
  return { code, css: styles.join('\n') };
}
