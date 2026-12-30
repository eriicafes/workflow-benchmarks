// Runs every scenario on every target and writes a report to results/.
import os from 'node:os';
import { parseArgs } from 'node:util';
import { type Database, openLocal, openPostgres, startPostgres } from './databases.ts';
import { type Sample, type ScenarioSample, machine, report, save } from './report.ts';
import { completed, completedSteps, parked } from './runs.ts';
import { RESUME_VALUE, type Scenario, scenarios } from './scenarios.ts';
import { type Process, type StartedRun, migrate, startTarget, targets } from './target.ts';

const { values: options } = parseArgs({
  options: {
    world: { type: 'string', default: 'postgres' },
    rounds: { type: 'string', default: '5' },
    targets: { type: 'string', default: Object.keys(targets).join() },
    scenarios: { type: 'string', default: Object.keys(scenarios).join() },
    // Runs each scenario once, only to check the outputs.
    check: { type: 'boolean', default: false },
  },
});
const names = options.targets.split(',');
const scenarioNames = options.scenarios.split(',');
const rounds = options.check ? 1 : Number(options.rounds);

const samples: Sample[] = [];
let tokens = 0;
const loadBefore = os.loadavg()[0];
const postgres = options.world === 'postgres' ? startPostgres() : undefined;
try {
  for (let round = 0; round < rounds; round++) {
    // Each round starts with another target, so none always runs first.
    for (let i = 0; i < names.length; i++) {
      const name = names[(i + round) % names.length];
      samples.push(await measure(name, round));
      console.error(`round ${round + 1}/${rounds} ${name} done`);
    }
  }
} finally {
  postgres?.stop();
}

const markdown = report({ world: options.world, rounds, names, scenarioNames, samples });
console.log(markdown);
if (!options.check) save(options.world, markdown, { machine, loadBefore, samples });

/** Every scenario on one fresh database, in one fresh process and one for each scenario with its own variables. */
async function measure(name: string, round: number): Promise<Sample> {
  const database = postgres ? await openPostgres(postgres.url) : openLocal();
  let target: Process | undefined;
  let peakRssMb = 0;
  const stop = async () => {
    peakRssMb = Math.max(peakRssMb, target?.peakRssMb() ?? 0);
    await target?.close();
    target = undefined;
  };
  try {
    migrate(name, database);
    const samples: Record<string, ScenarioSample> = {};
    const shared = scenarioNames.filter((scenarioName) => !scenarios[scenarioName].env);
    const separate = scenarioNames.filter((scenarioName) => scenarios[scenarioName].env);
    for (const scenarioName of [...shared, ...separate]) {
      const scenario = scenarios[scenarioName];
      if (scenario.env) await stop();
      target ??= await startTarget(name, database, { env: scenario.env });
      const warmup = Math.ceil(scenario.runs / 5);
      if (!options.check) await runScenario(target, database, { ...scenario, runs: warmup });
      const runs = options.check ? 1 : scenario.runs;
      samples[scenarioName] = await runScenario(target, database, { ...scenario, runs });
    }
    await stop();
    return { name, round, scenarios: samples, peakRssMb };
  } catch (error) {
    throw new Error(`${name} failed:\n${target?.log() ?? ''}`, { cause: error });
  } finally {
    await target?.close();
    await database.close();
  }
}

async function runScenario(target: Process, database: Database, scenario: Scenario): Promise<ScenarioSample> {
  const { workflow, runs: count, concurrency, expected } = scenario;
  const inputs = Array.from({ length: count }, () => ({ size: 0, ...scenario.input, token: `bench-${tokens++}` }));
  const cpuBefore = await target.call('cpu', {});
  const latencies: number[] = [];
  const startMs: number[] = [];
  let started: StartedRun[] = [];
  let lastCompletedAt = 0;
  for (const batch of concurrency ? [inputs] : inputs.map((input) => [input])) {
    const runs = await target.call('start', { workflow, inputs: batch, concurrency: concurrency ?? 1 });
    started = started.concat(runs);
    let from = new Map(runs.map((run) => [run.id, run.at]));
    if (scenario.resume) {
      await parked(database, runs[0].id, scenario.input.n);
      const { at } = await target.call('resume', { token: batch[0].token, value: RESUME_VALUE });
      from = new Map([[runs[0].id, at]]);
    }
    for (const run of await completed(database, runs.map((run) => run.id))) {
      latencies.push(run.completedAt - Math.floor(from.get(run.id)!));
      lastCompletedAt = Math.max(lastCompletedAt, run.completedAt);
    }
    startMs.push(...runs.map((run) => run.startMs));
  }
  const cpuMs = (await target.call('cpu', {})) - cpuBefore;
  const checked = started.at(-1)!.id;
  const output = await target.call('result', { id: checked });
  if (output !== expected) throw new Error(`${workflow} returned ${output}, not ${expected}`);
  const steps = completedSteps(await database.events(checked));
  const expectedSteps = workflow === 'payload' ? scenario.input.n + 1 : scenario.input.n;
  if (steps !== expectedSteps) throw new Error(`${workflow} recorded ${steps} steps, not ${expectedSteps}`);
  const wallMs = lastCompletedAt - Math.min(...started.map((run) => run.at));
  return { latencies, startMs, wallMs, cpuMsPerRun: cpuMs / count, runsPerSecond: (count * 1000) / wallMs };
}
