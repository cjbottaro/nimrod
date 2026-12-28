import assert from 'node:assert/strict';
import test from 'node:test';
import { chmodSync, copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

// Only disposable files and intercepted exec calls: never invokes open or Nimrod.
function fixture() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'nimrod-cli-')));
  const repo = join(root, 'checkout with spaces');
  const workspace = join(root, 'project ü');
  const launcher = join(repo, 'bin/nimrod');
  const installer = join(repo, 'scripts/install-cli.sh');
  const app = join(repo, 'src-tauri/target/release/bundle/macos/Nimrod.app');
  for (const directory of [workspace, dirname(launcher), dirname(installer), join(app, 'Contents/MacOS')]) mkdirSync(directory, { recursive: true });
  copyFileSync('bin/nimrod', launcher); chmodSync(launcher, 0o755);
  copyFileSync('scripts/install-cli.sh', installer);
  writeFileSync(join(app, 'Contents/MacOS/nimrod'), 'fixture only', { mode: 0o755 });
  const run = (args: string[], script = launcher, extraEnv: Record<string, string> = {}) => spawnSync('/bin/bash', ['-c', `
    script=$1; shift
    uname() { printf '%s\\n' "$FIXTURE_OS"; }
    exec() { printf '%s\\0' "$@"; }
    nohup() { printf '%s\\0' "$@" > "$FIXTURE_LAUNCH_ARGS"; }
    source "$script" "$@"
    status=$?
    wait
    exit "$status"
  `, '_', script, ...args], { cwd: workspace, encoding: 'utf8', env: { ...process.env, NIMROD_APP: '', FIXTURE_OS: 'Darwin', ...extraEnv } });
  return { root, repo, workspace, launcher, installer, app, run, close: () => rmSync(root, { recursive: true, force: true }) };
}

const posix = process.platform !== 'win32';
test('packaged launcher resolves its owning app through a Homebrew-style symlink, including moved apps', { skip: !posix }, () => {
  const f = fixture();
  try {
    const app = join(f.root, 'Custom Applications', 'Nimrod.app');
    const launcher = join(app, 'Contents/Resources/bin/nimrod');
    mkdirSync(dirname(launcher), { recursive: true });
    mkdirSync(join(app, 'Contents/MacOS'), { recursive: true });
    copyFileSync(f.launcher, launcher); chmodSync(launcher, 0o755);
    writeFileSync(join(app, 'Contents/MacOS/nimrod'), 'fixture only', { mode: 0o755 });
    const bin = join(f.root, 'brew bin'); mkdirSync(bin);
    const link = join(bin, 'nimrod');
    symlinkSync('../Custom Applications/Nimrod.app/Contents/Resources/bin/nimrod', link);
    const result = f.run(['.'], link);
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(result.stdout.split('\0').filter(Boolean), ['/usr/bin/open', '-n', '-a', app, '--args', '--workspace', f.workspace]);
    const override = f.run(['.'], link, { NIMROD_APP: f.app });
    assert.equal(override.status, 0, override.stderr);
    assert.ok(override.stdout.includes(f.app));
  } finally { f.close(); }
});
test('Bash launcher resolves current directory and passes exact launch arguments without shell interpolation', { skip: !posix }, () => {
  const f = fixture();
  try {
    for (const args of [[], ['.'], [f.workspace]]) {
      const result = f.run(args);
      assert.equal(result.status, 0, result.stderr);
      assert.deepEqual(result.stdout.split('\0').filter(Boolean), ['/usr/bin/open', '-n', '-a', f.app, '--args', '--workspace', f.workspace]);
    }
    const special = join(f.workspace, '$(not-a-command); space'); mkdirSync(special);
    const result = f.run(['$(not-a-command); space']);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout.split('\0').at(-2), special);
  } finally { f.close(); }
});

test('CLI actions execute the control client synchronously on macOS and Linux, preserving arguments', { skip: !posix }, () => {
  const f = fixture();
  try {
    const args = ['--json', '--action', 'reload-customizations', '--project', f.workspace];
    const mac = f.run(args);
    assert.equal(mac.status, 0, mac.stderr);
    assert.deepEqual(mac.stdout.split('\u0000').filter(Boolean), [join(f.app, 'Contents/MacOS/nimrod'), ...args]);
    assert.doesNotMatch(mac.stdout, /\/usr\/bin\/open|nohup/);
    const linuxApp = join(f.root, 'linux nimrod'); writeFileSync(linuxApp, 'intercepted fixture executable', { mode: 0o755 });
    const linux = f.run(args, f.launcher, { FIXTURE_OS: 'Linux', NIMROD_APP: linuxApp });
    assert.equal(linux.status, 0, linux.stderr);
    assert.deepEqual(linux.stdout.split('\u0000').filter(Boolean), [linuxApp, ...args]);
    const defaultProject = f.run(['--action', 'reload-customizations']);
    assert.deepEqual(defaultProject.stdout.split('\u0000').filter(Boolean), [join(f.app, 'Contents/MacOS/nimrod'), '--action', 'reload-customizations']);
  } finally { f.close(); }
});

test('Linux desktop launcher forwards the validated app ID with the canonical directory', { skip: !posix }, () => {
  const f = fixture();
  try {
    const linuxApp = join(f.root, 'linux nimrod');
    const capture = join(f.root, 'argv');
    writeFileSync(linuxApp, 'intercepted fixture executable', { mode: 0o755 });
    symlinkSync(f.workspace, join(f.root, 'alias'));
    const env = { FIXTURE_OS: 'Linux', NIMROD_APP: linuxApp, FIXTURE_LAUNCH_ARGS: capture };
    const args = ['--desktop-app-id', 'nimrod-fixture', '../alias'];
    assert.notEqual(f.run(args).status, 0, 'macOS must not silently ignore this flag');
    for (const bad of [args.slice(0, 2), ['--desktop-app-id', 'org.gnome.Nautilus', '.'], ['--desktop-app-id', 'nimrod-fixture.desktop', '.']]) {
      assert.notEqual(f.run(bad, f.launcher, env).status, 0);
      assert.equal(existsSync(capture), false);
    }
    const launched = f.run(args, f.launcher, env);
    assert.equal(launched.status, 0, launched.stderr);
    assert.deepEqual(readFileSync(capture, 'utf8').split('\u0000').filter(Boolean),
      [linuxApp, '--desktop-app-id', 'nimrod-fixture', '--workspace', f.workspace]);
    assert.equal(f.run(['.'], f.launcher, env).status, 0);
    assert.deepEqual(readFileSync(capture, 'utf8').split('\u0000').filter(Boolean),
      [linuxApp, '--workspace', f.workspace]);
  } finally { f.close(); }
});

test('Bash launcher canonicalizes aliases and supports directories beginning with a dash', { skip: !posix }, () => {
  const f = fixture();
  try {
    symlinkSync(f.workspace, join(f.root, 'alias'));
    assert.equal(f.run(['../alias']).stdout.split('\0').at(-2), f.workspace);
    mkdirSync(join(f.workspace, '-project'));
    const result = f.run(['--', '-project']);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout.split('\0').at(-2), join(f.workspace, '-project'));
    mkdirSync(join(f.workspace, 'extension'));
    const literal = f.run(['--', 'extension']);
    assert.equal(literal.status, 0, literal.stderr);
    assert.equal(literal.stdout.split('\0').at(-2), join(f.workspace, 'extension'));
  } finally { f.close(); }
});

test('Bash launcher rejects invalid input and missing builds before asking the OS to launch', { skip: !posix }, () => {
  const f = fixture();
  try {
    writeFileSync(join(f.workspace, 'file'), 'not a directory');
    for (const args of [['missing'], ['file'], ['a', 'b'], ['--unknown'], ['']]) {
      const result = f.run(args); assert.notEqual(result.status, 0); assert.equal(result.stdout, '');
    }
    const result = f.run(['.'], f.launcher, { NIMROD_APP: join(f.root, 'missing.app') });
    assert.notEqual(result.status, 0); assert.match(result.stderr, /Build not found/); assert.equal(result.stdout, '');
    const help = f.run(['--help'], f.launcher, { NIMROD_APP: join(f.root, 'missing.app') });
    assert.equal(help.status, 0); assert.match(help.stdout, /Usage: nimrod/); assert.match(help.stdout, /Open or focus a project/); assert.doesNotMatch(help.stdout, /workspace|\/usr\/bin\/open/);
    assert.match(f.run(['missing']).stderr, /Not a project directory/);
    assert.match(f.run(['a', 'b']).stderr, /Expected one project directory/);
  } finally { f.close(); }
});

test('extension skill launcher reads exact checkout and packaged bytes without an executable', { skip: !posix }, () => {
  const f = fixture();
  try {
    const refs = ['manifest', 'lifecycle', 'sdk', 'ui', 'sidebar', 'actions', 'settings', 'processes', 'cards', 'layout', 'styling', 'themes', 'examples', 'testing'];
    const source = resolve('.agents/skills/project-extensions/authoring');
    const sourceLauncher = resolve('bin/nimrod');
    const resources = join(f.root, 'Moved Nimrod.app/Contents/Resources');
    const folder = 'resources/customization/extension-skill/';
    const config = JSON.parse(readFileSync('src-tauri/tauri.conf.json', 'utf8'));
    const staged = config.bundle.resources as Record<string, string>;
    const input = Object.keys(staged).find(key => staged[key] === folder);
    assert.ok(input);
    assert.equal(resolve('src-tauri', input), source);
    const packaged = join(resources, folder);
    cpSync(source, packaged, { recursive: true });
    const packagedLauncher = join(resources, staged['../bin/nimrod']!);
    mkdirSync(dirname(packagedLauncher), { recursive: true });
    copyFileSync(sourceLauncher, packagedLauncher);
    const link = join(f.root, 'installed launcher');
    symlinkSync('Moved Nimrod.app/Contents/Resources/bin/nimrod', link);

    const run = (launcher: string, args: string[]) => spawnSync('/bin/bash', ['-c', `
      script=$1; shift
      uname() { printf '%s\\n' 'Unexpected platform probe' >&2; return 117; }
      exec() { printf '%s\\n' 'Unexpected exec' >&2; return 117; }
      nohup() { printf '%s\\n' 'Unexpected launch' >&2; return 117; }
      source "$script" extension "$@"
    `, '_', launcher, ...args], { cwd: f.workspace, env: { ...process.env, NIMROD_APP: join(f.root, 'nonexistent override') } });
    const expectBytes = (launcher: string, args: string[], expected: Buffer) => {
      const result = run(launcher, args);
      assert.ifError(result.error);
      assert.equal(result.status, 0, result.stderr.toString());
      assert.equal(result.stderr.length, 0);
      assert.deepEqual(result.stdout, expected);
    };
    for (const ref of [null, ...refs]) {
      const args = ref === null ? [] : [ref];
      const file = ref === null ? 'SKILL.md' : `references/${ref}.md`;
      const expected = readFileSync(join(source, file));
      expectBytes(sourceLauncher, args, expected);
      expectBytes(link, args, readFileSync(join(packaged, file)));
      assert.deepEqual(readFileSync(join(packaged, file)), expected);
    }

    // Different packaged bytes prove the launcher is not falling back to the checkout.
    const raw = Buffer.from('---\r\nname: fixture\r\n---\r\n# Unicode: ü\nNo trailing newline');
    writeFileSync(join(packaged, 'SKILL.md'), raw);
    expectBytes(link, [], raw);
    writeFileSync(join(packaged, 'references/unknown.md'), 'not an allowed reference');
    for (const launcher of [sourceLauncher, link]) {
      for (const args of [['unknown'], ['../SKILL'], ['references/cards'], ['/cards'], ['cards.md'], [''], ['--'], ['--help'], ['--action'], ['cards', 'layout']]) {
        const result = run(launcher, args);
        assert.ifError(result.error);
        assert.notEqual(result.status, 0, JSON.stringify(args));
        assert.equal(result.stdout.length, 0);
        assert.match(result.stderr.toString(), /^nimrod: (Unknown extension reference|Usage:)/);
      }
    }
    rmSync(join(packaged, 'references/cards.md'));
    const missing = run(link, ['cards']);
    assert.ifError(missing.error);
    assert.notEqual(missing.status, 0);
    assert.equal(missing.stdout.length, 0);
    assert.match(missing.stderr.toString(), /Cannot read extension skill/);
  } finally { f.close(); }
});

test('installed symlink resolves its checkout and installer refuses to replace another command', { skip: !posix }, () => {
  const f = fixture();
  try {
    const bin = join(f.root, 'user bin');
    const install = () => spawnSync('/bin/bash', [f.installer, bin], { encoding: 'utf8' });
    assert.equal(install().status, 0);
    const link = join(bin, 'nimrod'); assert.equal(readlinkSync(link), f.launcher);
    assert.equal(install().status, 0); // idempotent
    const run = f.run(['.'], link); assert.equal(run.status, 0, run.stderr); assert.ok(run.stdout.includes(f.app));
    rmSync(link); writeFileSync(link, 'existing command');
    assert.notEqual(install().status, 0); assert.equal(readFileSync(link, 'utf8'), 'existing command');
    rmSync(link); symlinkSync(join(bin, 'absent-command'), link);
    assert.notEqual(install().status, 0); assert.equal(readlinkSync(link), join(bin, 'absent-command'));
    assert.equal(existsSync(join(f.root, '.bashrc')), false);
  } finally { f.close(); }
});
