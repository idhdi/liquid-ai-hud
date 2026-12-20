// Packs the plugin tarball, installs it into a fresh directory with no access
// to the repository, then imports the bare package name and calls apply().
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const packageDir = fileURLToPath(new URL('..', import.meta.url));
const npmCli = process.env.npm_execpath;
const tempRoot = mkdtempSync(join(tmpdir(), 'liquid-ai-hud-pack-'));

function run(command, args, cwd, options = {}) {
  const result = spawnSync(command, args, { cwd, encoding: 'utf8', ...options });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(
      `${command} ${args.join(' ')} failed (exit ${result.status})\n${result.stdout ?? ''}\n${result.stderr ?? ''}`,
    );
  }
  return result.stdout;
}

function runNpm(args, cwd) {
  if (typeof npmCli === 'string' && existsSync(npmCli)) {
    return run(process.execPath, [npmCli, ...args], cwd);
  }
  return run(
    process.platform === 'win32' ? 'npm.cmd' : 'npm',
    args,
    cwd,
    { shell: process.platform === 'win32' },
  );
}

// The DSH runtime supplies these shipped packages to profile-installed plugins.
// Copy them into the probe directory so plain Node can resolve them the same way.
function provideDshPackages(freshDir) {
  const require = createRequire(import.meta.url);
  for (const name of ['@deepseek-ai/schemastery', '@deepseek-ai/cosmokit']) {
    let manifest;
    try {
      manifest = require.resolve(`${name}/package.json`);
    } catch {
      throw new Error(`Cannot resolve ${name}; run "npm install" at the repository root before dsh-pack-check`);
    }
    const target = join(freshDir, 'node_modules', ...name.split('/'));
    mkdirSync(dirname(target), { recursive: true });
    cpSync(dirname(manifest), target, { recursive: true });
  }
}

try {
  const packed = JSON.parse(runNpm(['pack', '--json', '--pack-destination', tempRoot], packageDir));
  assert.equal(packed.length, 1, 'npm pack must produce one tarball');
  const [info] = packed;
  assert.equal(info.name, 'liquid-ai-hud-dsh');

  const files = new Set(info.files.map((file) => file.path.replaceAll('\\', '/')));
  for (const required of [
    'index.js',
    'client.js',
    'bridge.js',
    'vendor/hud-client.mjs',
    'cordis.patch.yml',
    'locale/en.json',
    'locale/zh.json',
    'icon.svg',
    'README.md',
    'package.json',
  ]) {
    assert.ok(files.has(required), `tarball is missing ${required}`);
  }

  const freshDir = join(tempRoot, 'fresh-profile');
  mkdirSync(freshDir);
  writeFileSync(
    join(freshDir, 'package.json'),
    JSON.stringify({ name: 'liquid-ai-hud-pack-check', private: true, type: 'module' }, null, 2),
  );
  runNpm(
    [
      'install',
      '--offline',
      '--no-audit',
      '--no-fund',
      '--ignore-scripts',
      '--no-package-lock',
      join(tempRoot, info.filename),
    ],
    freshDir,
  );
  provideDshPackages(freshDir);

  const packagedIndex = readFileSync(
    join(freshDir, 'node_modules', 'liquid-ai-hud-dsh', 'index.js'),
    'utf8',
  );
  assert.ok(!packagedIndex.includes('../sdk'), 'packed index.js must not reference ../sdk');

  writeFileSync(
    join(freshDir, 'probe.mjs'),
    [
      "import assert from 'node:assert/strict';",
      "import { readFileSync } from 'node:fs';",
      'import vm from \'node:vm\';',
      "import { apply, Config } from 'liquid-ai-hud-dsh';",
      '',
      "assert.equal(typeof apply, 'function');",
      'const parsed = Config({});',
      "assert.equal(parsed.baseUrl.get(), 'http://127.0.0.1:17861');",
      'assert.equal(parsed.timeoutMs.get(), 1000);',
      'let clientDefinition;',
      "vm.runInNewContext(readFileSync('node_modules/liquid-ai-hud-dsh/client.js', 'utf8'), {",
      '  window: { __ModuleLoader__: { load(value) { clientDefinition = value; } } },',
      '});',
      "assert.equal(clientDefinition.id, 'liquid-ai-hud-dsh');",
      'const clientModule = clientDefinition.factory(() => ({}));',
      "assert.equal(typeof clientModule.apply, 'function');",
      "assert.ok(clientModule.inject.includes('slots') && clientModule.inject.includes('configForms'));",
      'const events = [];',
      'let cleanup;',
      'const ctx = {',
      '  on(event, listener) {',
      "    assert.equal(typeof listener, 'function');",
      '    events.push(event);',
      '    return () => {};',
      '  },',
      '  effect(factory) {',
      '    cleanup = factory();',
      '    return () => {};',
      '  },',
      '};',
      "apply(ctx, { baseUrl: 'http://127.0.0.1:17861', timeoutMs: 1000 });",
      "assert.deepEqual(events, ['agent/status', 'agent/assistant-stream', 'agent/error', 'agent/disposed', 'loader/volatile-update']);",
      "assert.equal(typeof cleanup, 'function');",
      'cleanup();',
      "console.log('ok: liquid-ai-hud-dsh resolved and apply() registered listeners');",
      '',
    ].join('\n'),
  );
  const output = run(process.execPath, ['probe.mjs'], freshDir);
  process.stdout.write(output);
  console.log(
    `PASS pack check: ${info.filename} (${files.size} files) installed in a fresh directory and imported by package name`,
  );
} finally {
  rmSync(tempRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
