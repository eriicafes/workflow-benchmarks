// Times cold starts, as a serverless platform has them. One process of the
// target is the queue: its workers post deliveries to the runner, which starts
// a function process for the first and forwards the rest to it. Writes a
// report to results/cold.md.
import { once } from 'node:events';
import { mkdirSync, rmSync } from 'node:fs';
import { type IncomingMessage, type ServerResponse, createServer } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { type Database, openPostgres, startPostgres } from './databases.ts';
import { type ColdSample, coldReport, machine, save } from './report.ts';
import { completed, completedSteps, parked } from './runs.ts';
import { RESUME_VALUE, scenarios } from './scenarios.ts';
import { PORT, type Process, migrate, startTarget, targets } from './target.ts';

const { values: options } = parseArgs({
  options: {
    rounds: { type: 'string', default: '10' },
    targets: { type: 'string', default: 'js,fork,go,rust' },
    // Measures each target once, only to check the outputs.
    check: { type: 'boolean', default: false },
  },
});
const names = options.targets.split(',');
const rounds = options.check ? 1 : Number(options.rounds);
const FUNCTION_PORT = PORT + 1;
const PLATFORM_PORT = PORT + 2;
const REPLAYED_STEPS = 500;
const caches = path.join(import.meta.dirname, '../.build/cache');

const variants = names.flatMap((name) =>
  targets[name].cacheEnv ? [{ name, cached: false }, { name, cached: true }] : [{ name, cached: false }]
);
const samples: ColdSample[] = [];
const loadBefore = os.loadavg()[0];
const postgres = startPostgres();
try {
  // Fills the caches, and the operating system's cache of each program.
  rmSync(caches, { recursive: true, force: true });
  for (const variant of variants) await measure(variant.name, variant.cached);
  for (let round = 0; round < rounds; round++) {
    for (let i = 0; i < variants.length; i++) {
      const { name, cached } = variants[(i + round) % variants.length];
      samples.push(await measure(name, cached));
    }
    console.error(`round ${round + 1}/${rounds} done`);
  }
} finally {
  postgres.stop();
}
const markdown = coldReport(rounds, names, samples);
console.log(markdown);
if (!options.check) save('cold', markdown, { machine, loadBefore, samples });

async function measure(name: string, cached: boolean): Promise<ColdSample> {
  const database = await openPostgres(postgres.url);
  let platform: Platform | undefined;
  let queue: Process | undefined;
  try {
    migrate(name, database);
    platform = await startPlatform(name, database, cached);
    queue = await startTarget(name, database, { env: { ROLE: 'queue', WORKFLOW_LOCAL_BASE_URL: platform.url } });

    const run = await startRun(queue, 'sequential', 1, 'cold');
    const runMs = await untilCompleted(database, run, platform);
    const cpuMs = await platform.instance().call('cpu', {});
    await check(queue, database, run, scenarios.single.expected, 1);

    platform.nextMessage();
    const warmMs = await untilCompleted(database, await startRun(queue, 'sequential', 1, 'warm'), platform);

    const waiting = await startRun(queue, 'resume', REPLAYED_STEPS, 'hook');
    await parked(database, waiting, REPLAYED_STEPS);
    await platform.stopInstance();
    platform.nextMessage();
    await queue.call('resume', { token: 'hook', value: RESUME_VALUE });
    const resumeMs = await untilCompleted(database, waiting, platform);
    await check(queue, database, waiting, scenarios.resume500.expected, REPLAYED_STEPS);

    await platform.stopInstance();
    const requestedAt = performance.now();
    const requested = await startRun(await platform.startInstance(), 'sequential', 1, 'request');
    const requestMs = performance.now() - requestedAt;
    await completed(database, [requested]);
    return { name, cached, requestMs, runMs, cpuMs, warmMs, resumeMs };
  } catch (error) {
    throw new Error(`${name} failed:\n${queue?.log() ?? ''}\n${platform?.log() ?? ''}`, { cause: error });
  } finally {
    await queue?.close();
    await platform?.close();
    await database.close();
  }
}

type Platform = Awaited<ReturnType<typeof startPlatform>>;

/** Serves the target's deliveries with one function process, started on demand. */
async function startPlatform(name: string, database: Database, cached: boolean) {
  const { cacheEnv } = targets[name];
  const cache = path.join(caches, name);
  if (cached) mkdirSync(cache, { recursive: true });
  const env: Record<string, string> = { ROLE: 'function', WORKFLOW_POSTGRES_SKIP_WORKERS: '1' };
  if (cacheEnv && cached) env[cacheEnv] = cache;

  let starting: Promise<Process> | undefined;
  let instance: Process | undefined;
  let messageAt: number | undefined;
  const startInstance = () => {
    starting ??= startTarget(name, database, { port: FUNCTION_PORT, env, asFunction: true }).then((started) => (instance = started));
    return starting;
  };
  const deliver = async (req: IncomingMessage, res: ServerResponse) => {
    messageAt ??= Date.now();
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk);
    const { port } = await startInstance();
    const headers = new Headers(req.headers as Record<string, string>);
    for (const name of ['connection', 'content-length', 'host', 'transfer-encoding']) headers.delete(name);
    const response = await fetch(`http://127.0.0.1:${port}${req.url}`, { method: req.method, headers, body: Buffer.concat(chunks) });
    const body = Buffer.from(await response.arrayBuffer());
    res.writeHead(response.status, Object.fromEntries(response.headers)).end(body);
  };
  const server = createServer((req, res) => {
    deliver(req, res).catch((error) => res.writeHead(502).end(String(error)));
  });
  server.listen(PLATFORM_PORT, '127.0.0.1');
  await once(server, 'listening');

  const stopInstance = async () => {
    // Node.js writes its cache as it exits.
    await instance?.close(cached ? 'SIGTERM' : 'SIGKILL');
    starting = instance = undefined;
  };
  return {
    url: `http://127.0.0.1:${PLATFORM_PORT}`,
    startInstance,
    stopInstance,
    instance: () => instance!,
    /** Makes the next message the one messageAt tells the time of. */
    nextMessage: () => void (messageAt = undefined),
    messageAt: () => messageAt!,
    log: () => instance?.log() ?? '',
    async close() {
      await stopInstance();
      server.close();
      server.closeAllConnections();
    },
  };
}

async function startRun(target: Process, workflow: string, n: number, token: string): Promise<string> {
  const [run] = await target.call('start', { workflow, inputs: [{ n, size: 0, token }], concurrency: 1 });
  return run.id;
}

/** Waits for a run's end, and returns its time since the platform got its message. */
async function untilCompleted(database: Database, id: string, platform: Platform): Promise<number> {
  const [run] = await completed(database, [id]);
  return run.completedAt - platform.messageAt();
}

async function check(target: Process, database: Database, id: string, expected: number, expectedSteps: number) {
  const output = await target.call('result', { id });
  if (output !== expected) throw new Error(`run ${id} returned ${output}, not ${expected}`);
  const steps = completedSteps(await database.events(id));
  if (steps !== expectedSteps) throw new Error(`run ${id} recorded ${steps} steps, not ${expectedSteps}`);
}
