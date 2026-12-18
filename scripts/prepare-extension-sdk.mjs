import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const script = fileURLToPath(import.meta.url);
const root = path.resolve(path.dirname(script), '..');
const sourceDir = path.join(root, 'src');
const modules = path.join(root, 'node_modules');
const solid = path.join(modules, 'solid-js');
const tsLib = path.join(modules, 'typescript/lib');
const nestedCss = path.join(solid, 'node_modules/csstype');
const css = existsSync(path.join(nestedCss, 'index.d.ts')) ? nestedCss : path.join(modules, 'csstype');
const publicNames = ['extension-api', 'extension-ui-api', 'extension-sdk', 'card-plugin-api', 'extension-cards-api', 'extension-layout-api'];
const sourceFiles = publicNames.map(name => path.join(sourceDir, `${name}.ts`));
const declarationNames = publicNames.map(name => `types/${name}.d.ts`);
const typescript = path.join(tsLib, 'typescript.js');
const libs = ['ES2022', 'DOM', 'DOM.Iterable'];
const compilerOptions = {
  target: 'ES2022', module: 'ESNext', moduleResolution: 'Bundler', lib: libs,
  strict: true, jsx: 'preserve', jsxImportSource: 'solid-js', types: [], libReplacement: false,
};
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const readJson = file => JSON.parse(readFileSync(file, 'utf8'));
const json = value => `${JSON.stringify(value, null, 2)}\n`;

function filesUnder(directory) {
  return readdirSync(directory, { withFileTypes: true, recursive: true })
    .filter(entry => !entry.isDirectory())
    .map(entry => path.join(entry.parentPath, entry.name)).sort();
}

function stage(out, cargo) {
  const tracked = new Map();
  const assets = new Map();
  const input = file => {
    const bytes = readFileSync(file);
    tracked.set(file, digest(bytes));
    return bytes;
  };
  const copy = (file, name) => assets.set(name, input(file));
  const solidTypeDirs = ['types', 'store/types', 'web/types'].map(dir => path.join(solid, dir));
  const solidTypes = solidTypeDirs[0];
  const solidFiles = solidTypeDirs.flatMap(filesUnder).filter(file => file.endsWith('.d.ts'));
  const cssTypes = path.join(css, 'index.d.ts');
  for (const file of solidFiles) copy(file, `vendor/solid-js/${path.relative(solid, file)}`);
  copy(path.join(solid, 'jsx-runtime.d.ts'), 'vendor/solid-js/jsx-runtime.d.ts');
  copy(path.join(solid, 'LICENSE'), 'vendor/solid-js/LICENSE');
  copy(cssTypes, 'vendor/csstype/index.d.ts');
  copy(path.join(css, 'LICENSE'), 'vendor/csstype/LICENSE');
  copy(path.join(root, 'LICENSE'), 'LICENSE');
  for (const file of [script, typescript, ...sourceFiles]) input(file);
  const libFiles = new Set();
  // Only the standard libraries reachable from the configured targets affect emit.
  function trackLib(name) {
    const file = path.join(tsLib, `lib.${name.toLowerCase()}.d.ts`);
    if (libFiles.has(file)) return;
    libFiles.add(file);
    for (const [, ref] of input(file).toString('utf8').matchAll(/^\s*\/\/\/\s*<reference lib="([^"]+)"/gm)) trackLib(ref);
  }
  for (const lib of libs) trackLib(lib);
  if (cargo) {
    // Watch Solid's type directories too so that new declaration files are noticed.
    for (const file of [...tracked.keys(), ...solidTypeDirs, out]) console.log(`cargo:rerun-if-changed=${file}`);
  }
  const fingerprint = digest(json([...tracked].map(([file, hash]) => [path.relative(root, file), hash])));
  const tsconfig = {
    compilerOptions: {
      ...compilerOptions, noEmit: true, allowJs: true, allowImportingTsExtensions: true,
      isolatedModules: true, verbatimModuleSyntax: true,
      paths: {
        '@nimrod/sdk': ['./types/extension-sdk.d.ts'],
        '@nimrod/ui': ['./types/extension-ui-api.d.ts'],
        '@nimrod/cards': ['./types/extension-cards-api.d.ts'],
        '@nimrod/layout': ['./types/extension-layout-api.d.ts'],
        'solid-js': ['./vendor/solid-js/types/index.d.ts'],
        'solid-js/store': ['./vendor/solid-js/store/types/index.d.ts'],
        'solid-js/web': ['./vendor/solid-js/web/types/index.d.ts'],
        'solid-js/jsx-runtime': ['./vendor/solid-js/jsx-runtime.d.ts'],
        'solid-js/jsx-dev-runtime': ['./vendor/solid-js/types/jsx.d.ts'],
        csstype: ['./vendor/csstype/index.d.ts'],
      },
    },
    typeAcquisition: { enable: false },
    // Inherited by the extension's own tsconfig, not relative to this kit or cwd.
    include: ['${configDir}/**/*.ts', '${configDir}/**/*.tsx', '${configDir}/**/*.js', '${configDir}/**/*.jsx'],
  };
  assets.set('tsconfig.json', json(tsconfig));
  const outputNames = [...assets.keys(), ...declarationNames].sort();
  const stamp = path.join(out, '.fingerprint');
  if (existsSync(stamp)) {
    try {
      const cached = readJson(stamp);
      const actual = filesUnder(out).map(file => path.relative(out, file)).filter(name => name !== '.fingerprint').sort();
      if (cached.input === fingerprint && json(actual) === json(outputNames) &&
          outputNames.every(name => cached.files[name] === digest(readFileSync(path.join(out, name))))) return;
    } catch {
      // A partial or damaged generated kit is disposable.
    }
  } else if (existsSync(out) && readdirSync(out).length > 0) {
    throw new Error(`Refusing to replace a non-SDK directory: ${out}`);
  }

  return emit();

  async function emit() {
    const { default: ts } = await import(pathToFileURL(typescript).href);
    const config = ts.convertCompilerOptionsFromJson({
      ...compilerOptions,
      declaration: true, emitDeclarationOnly: true, noEmitOnError: true,
      rootDir: sourceDir, outDir: path.join(out, 'types'),
      paths: { 'solid-js': [path.join(solidTypes, 'index.d.ts')], csstype: [cssTypes] },
    }, root);
    const fail = diagnostics => {
      if (diagnostics.length) throw new Error(ts.formatDiagnostics(diagnostics, {
        getCanonicalFileName: file => file, getCurrentDirectory: () => root, getNewLine: () => '\n',
      }));
    };
    fail(config.errors);
    const program = ts.createProgram(sourceFiles, config.options);
    const allowed = new Set([...sourceFiles, ...solidFiles, cssTypes, ...libFiles]);
    for (const file of program.getSourceFiles()) {
      if (!allowed.has(file.fileName)) throw new Error(`Unexpected public SDK type dependency: ${file.fileName}`);
    }
    fail(ts.getPreEmitDiagnostics(program));
    const result = program.emit(undefined, (file, data) => {
      const name = path.relative(out, file);
      if (!declarationNames.includes(name)) throw new Error(`Unexpected SDK output: ${file}`);
      assets.set(name, data);
    });
    fail(result.diagnostics);
    if (result.emitSkipped || !declarationNames.every(name => assets.has(name))) throw new Error('SDK declaration emit incomplete');

    assets.set('.fingerprint', json({ input: fingerprint, files: Object.fromEntries(outputNames.map(name => [name, digest(assets.get(name))])) }));
    mkdirSync(path.dirname(out), { recursive: true });
    const temp = mkdtempSync(`${out}.tmp-`);
    try {
      for (const [name, data] of assets) {
        const file = path.join(temp, name);
        mkdirSync(path.dirname(file), { recursive: true });
        writeFileSync(file, data);
      }
      chmodSync(temp, 0o755);
      rmSync(out, { recursive: true, force: true });
      renameSync(temp, out);
    } finally {
      rmSync(temp, { recursive: true, force: true });
    }
  }
}

let out = path.join(root, 'src-tauri/resources/extension-sdk');
let cargo = false;
const args = process.argv.slice(2);
while (args.length) {
  const arg = args.shift();
  if (arg === '--cargo') cargo = true;
  else if (arg === '--out-dir' && path.isAbsolute(args[0] ?? '')) out = path.resolve(args.shift());
  else throw new Error('Usage: node scripts/prepare-extension-sdk.mjs [--out-dir /absolute/path] [--cargo]');
}
await stage(out, cargo);
