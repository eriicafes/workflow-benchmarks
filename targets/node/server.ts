import { createServer } from 'node:http';
import manifest from './.well-known/workflow/v1/manifest.json' with { type: 'json' };

type StartInput = { workflow: string; inputs: unknown[]; concurrency: number };
type StartedRun = { id: string; at: number; startMs: number };

const workflows: Record<string, { workflowId: string }> = Object.assign({}, ...Object.values(manifest.workflows));

// The API and the workflows load when first used, so that a function loads only
// what it serves, as when each route is deployed as its own function.
const api = once(() => import('workflow/api'));
const workflowBundle = once(() => import('./.well-known/workflow/v1/flow.mjs'));

async function startRuns({ workflow, inputs, concurrency }: StartInput): Promise<StartedRun[]> {
  const { start } = await api();
  const runs: StartedRun[] = [];
  let next = 0;
  const worker = async () => {
    while (next < inputs.length) {
      const input = inputs[next++];
      // The system clock, as the database's times are: performance.now() drifts from it.
      const at = Date.now();
      const startedAt = performance.now();
      const run = await start(workflows[workflow], [input]);
      runs.push({ id: run.runId, at, startMs: performance.now() - startedAt });
    }
  };
  await Promise.all(Array.from({ length: concurrency }, worker));
  return runs;
}

const routes: Record<string, (body: any) => Promise<unknown>> = {
  'POST /start': startRuns,
  'POST /resume': async ({ token, value }: { token: string; value: number }) => {
    const { resumeHook } = await api();
    const at = Date.now();
    await resumeHook(token, value);
    return { at };
  },
  'POST /result': async ({ id }: { id: string }) => (await api()).getRun(id).returnValue,
  'POST /cpu': async () => {
    const { user, system } = process.cpuUsage();
    return (user + system) / 1000;
  },
};

const server = createServer(async (req, res) => {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk);
  const body = Buffer.concat(chunks);
  try {
    if (req.url === '/.well-known/workflow/v1/flow') {
      const { POST: flow } = await workflowBundle();
      const headers = new Headers(req.headers as Record<string, string>);
      const response = await flow(new Request(`http://${req.headers.host}${req.url}`, { method: req.method, headers, body }));
      res.writeHead(response.status, Object.fromEntries(response.headers));
      res.end(Buffer.from(await response.arrayBuffer()));
      return;
    }
    const route = routes[`${req.method} ${req.url}`];
    if (!route) return void res.writeHead(404).end();
    res.end(JSON.stringify(await route(JSON.parse(body.toString()))));
  } catch (error) {
    console.error(error);
    res.writeHead(500).end(String(error));
  }
});

// Node writes its compile cache when it exits, which a signal's default skips.
process.on('SIGTERM', () => process.exit());

server.listen(Number(process.env.PORT), '127.0.0.1', async () => {
  if (process.env.ROLE !== 'function') {
    const { getWorld } = await import('workflow/runtime');
    const world = await getWorld();
    await world.start?.();
  }
  console.log('ready');
});

function once<T>(load: () => Promise<T>): () => Promise<T> {
  let loaded: Promise<T> | undefined;
  return () => (loaded ??= load());
}
