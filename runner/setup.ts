// Builds the targets, or the ones named as arguments, into .build.
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { functionBundle, worldBundle } from './target.ts';

const root = path.join(import.meta.dirname, '..');
const build = path.join(root, '.build');
// The fork isn't on npm: it is built from GitHub, or from the last commit of the
// checkout WORKFLOW_FORK names.
const fork = process.env.WORKFLOW_FORK
  ? { url: path.resolve(process.env.WORKFLOW_FORK), commit: 'HEAD' }
  : { url: 'https://github.com/eriicafes/vercel-workflow.git', commit: '0d8b78ff3c679bb7fd5090b5fc0dae56d456794b' };
// The packages the fork changes. The rest come from npm, as in the js target.
const forkPackages = ['core', 'builders'];

const targets: Record<string, () => void> = {
  js: () => buildNode('js', {}),
  fork: () => {
    const source = path.join(build, 'fork-source');
    rmSync(source, { recursive: true, force: true });
    mkdirSync(source, { recursive: true });
    run(source, 'git', 'init', '--quiet');
    run(source, 'git', 'fetch', '--depth=1', fork.url, fork.commit);
    run(source, 'git', 'checkout', '--quiet', 'FETCH_HEAD');
    const pnpm = `pnpm@${readJson(path.join(source, 'package.json')).packageManager.split('@')[1].split('+')[0]}`;
    const inSource = (...args: string[]) => run(source, 'npx', '-y', pnpm, ...args);
    const filters = forkPackages.flatMap((name) => ['--filter', `@workflow/${name}...`]);
    inSource('install', '--frozen-lockfile', ...filters);
    inSource(...filters, 'build');
    const overrides: Record<string, string> = {};
    for (const name of forkPackages) {
      const out = path.join(build, `fork-${name}.tgz`);
      run(path.join(source, 'packages', name), 'npx', '-y', pnpm, 'pack', '--out', out);
      overrides[`@workflow/${name}`] = `file:${out}`;
    }
    buildNode('fork', overrides);
  },
  go: () => run(path.join(root, 'targets/go'), 'go', 'tool', 'workflow', 'build', '-o', path.join(build, 'go'), '.'),
  rust: () => {
    const target = path.join(build, 'rust-target');
    run(path.join(root, 'targets/rust'), 'cargo', 'build', '--release', '--locked', '--target-dir', target);
    cpSync(path.join(target, 'release/workflow-benchmarks-rust'), path.join(build, 'rust'));
  },
};

mkdirSync(build, { recursive: true });
const names = process.argv.slice(2);
for (const name of names.length ? names : Object.keys(targets)) {
  console.log(`\n== ${name}`);
  targets[name]();
}

function buildNode(name: string, overrides: Record<string, string>) {
  const dir = path.join(build, name);
  // pnpm keeps an installed tarball when another replaces it at the same path.
  rmSync(dir, { recursive: true, force: true });
  cpSync(path.join(root, 'targets/node'), dir, { recursive: true });
  const settings = {
    packages: [],
    overrides,
    allowBuilds: { '@swc/core': true, 'cbor-extract': true, esbuild: true },
    // The fork's core may be tried on the day it is published.
    minimumReleaseAgeExclude: ['@eriicafes/workflow-native'],
  };
  // JSON is YAML.
  writeFileSync(path.join(dir, 'pnpm-workspace.yaml'), JSON.stringify(settings, null, 2));
  run(dir, 'pnpm', 'install', '--no-frozen-lockfile');
  run(dir, 'pnpm', 'exec', 'workflow', 'build');
  run(dir, 'pnpm', 'exec', 'tsc');
  // Bundled, as an app is deployed to a serverless platform. It sits beside the
  // generated bundles, which find their assets relative to themselves.
  const banner = "import { createRequire as nodeRequire } from 'node:module'; const require = nodeRequire(import.meta.url);";
  const esbuild = (...args: string[]) =>
    run(dir, 'pnpm', 'exec', 'esbuild', ...args, '--bundle', '--platform=node', '--format=esm', '--external:pg-native', `--banner:js=${banner}`);
  esbuild('node_modules/@workflow/world-postgres/dist/index.js', `--outfile=${worldBundle}`);
  esbuild('server.ts', '--splitting', '--out-extension:.js=.mjs', '--entry-names=function', '--chunk-names=function-[hash]', `--outdir=${path.dirname(functionBundle)}`);
}

function run(cwd: string, command: string, ...args: string[]) {
  console.log(`$ ${command} ${args.join(' ')}`);
  execFileSync(command, args, { cwd, stdio: 'inherit' });
}

function readJson(file: string) {
  return JSON.parse(readFileSync(file, 'utf8'));
}
