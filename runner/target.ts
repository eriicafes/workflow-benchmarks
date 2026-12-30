import { execFile, execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as sleep } from 'node:timers/promises';
import type { Database } from './databases.ts';

const build = path.join(import.meta.dirname, '../.build');
export const PORT = 41873;
/** The entry of the bundled Node targets, in their directory. */
export const functionBundle = '.well-known/workflow/v1/function.mjs';
/** Their Postgres World, which the SDK would otherwise load from node_modules. */
export const worldBundle = '.well-known/workflow/v1/world.mjs';

type Target = {
  title: string;
  command: string;
  args: string[];
  /** What changes when it runs as a serverless platform would run it. */
  asFunction?: { args?: string[]; env: Record<string, string> };
  cwd: string;
  env?: Record<string, string>;
  /** Prepares a Postgres database. The Go and Rust Worlds do so when they open it. */
  migrate?: string;
  /** The variable naming the directory that keeps compiled code between processes. */
  cacheEnv?: string;
};

export type StartedRun = { id: string; at: number; startMs: number };

type Routes = {
  start: [{ workflow: string; inputs: unknown[]; concurrency: number }, StartedRun[]];
  resume: [{ token: string; value: number }, { at: number }];
  result: [{ id: string }, number];
  cpu: [Record<string, never>, number];
};

export type Process = Awaited<ReturnType<typeof startTarget>>;

const node = (dir: string, env = {}) => ({
  command: process.execPath,
  args: ['server.ts'],
  asFunction: { args: [functionBundle], env: { WORKFLOW_TARGET_WORLD: path.join(build, dir, worldBundle) } },
  cwd: path.join(build, dir),
  env: { NODE_ENV: 'production', ...env },
  migrate: path.join(build, dir, 'node_modules/.bin/bootstrap'),
  cacheEnv: 'NODE_COMPILE_CACHE',
});

export const targets: Record<string, Target> = {
  js: { title: 'JS SDK 5.13.2', ...node('js') },
  'fork-js': { title: 'Fork, native core off', ...node('fork', { WORKFLOW_NATIVE: '0' }) },
  fork: { title: 'Fork, native core', ...node('fork', { WORKFLOW_NATIVE: '1' }) },
  go: {
    title: 'Go',
    command: path.join(build, 'go'),
    args: [],
    cwd: build,
    // It caches by default, but a platform's instances start empty.
    asFunction: { env: { WORKFLOW_CORE_CACHE_DIR: 'off' } },
    cacheEnv: 'WORKFLOW_CORE_CACHE_DIR',
  },
  rust: { title: 'Rust', command: path.join(build, 'rust'), args: [], cwd: build },
};

export function migrate(name: string, database: Database) {
  const { migrate, cwd } = targets[name];
  if (!migrate || database.env.WORLD !== 'postgres') return;
  execFileSync(migrate, { cwd, env: { ...process.env, ...database.env }, stdio: ['ignore', 'ignore', 'inherit'] });
}

type StartOptions = {
  port?: number;
  env?: Record<string, string>;
  /** Runs the target as a serverless platform would. */
  asFunction?: boolean;
};

/** Starts a target's process on a database, and stops it with close. */
export async function startTarget(name: string, database: Database, options: StartOptions = {}) {
  const target = targets[name];
  const port = options.port ?? PORT;
  const asFunction = options.asFunction ? target.asFunction : undefined;
  const env = {
    ...process.env,
    ...database.env,
    ...target.env,
    ...asFunction?.env,
    PORT: String(port),
    WORKFLOW_LOCAL_BASE_URL: `http://127.0.0.1:${port}`,
    ...options.env,
  };
  const spawnedAt = performance.now();
  const child = spawn(target.command, asFunction?.args ?? target.args, { cwd: target.cwd, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  child.stderr.on('data', (chunk) => {
    log = (log + chunk).slice(-20_000);
  });
  const exited = once(child, 'exit');
  const lines = createInterface(child.stdout);
  await Promise.race([
    new Promise<void>((resolve) => {
      lines.on('line', (line) => (line === 'ready' ? resolve() : (log += `${line}\n`)));
    }),
    exited.then(() => {
      throw new Error(`${name} exited:\n${log}`);
    }),
  ]);
  const readyMs = performance.now() - spawnedAt;

  let peakRssMb = 0;
  const sampler = setInterval(() => {
    execFile('ps', ['-o', 'rss=', '-p', String(child.pid)], (_error, stdout) => {
      peakRssMb = Math.max(peakRssMb, Number(stdout) / 1024 || 0);
    });
  }, 200);
  return {
    port,
    readyMs,
    log: () => log,
    peakRssMb: () => peakRssMb,
    async call<Route extends keyof Routes>(route: Route, body: Routes[Route][0]): Promise<Routes[Route][1]> {
      const response = await fetch(`http://127.0.0.1:${port}/${route}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      const text = await response.text();
      if (!response.ok) throw new Error(`${name} /${route}: ${text}\n${log}`);
      return JSON.parse(text);
    },
    async close(signal: 'SIGKILL' | 'SIGTERM' = 'SIGKILL') {
      clearInterval(sampler);
      child.kill(signal);
      await Promise.race([exited, sleep(5000)]);
    },
  };
}
