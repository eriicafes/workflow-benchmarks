import { mkdirSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { scenarios } from './scenarios.ts';
import { targets } from './target.ts';

export type ScenarioSample = {
  latencies: number[];
  startMs: number[];
  wallMs: number;
  cpuMsPerRun: number;
  runsPerSecond: number;
};

export type Sample = { name: string; round: number; scenarios: Record<string, ScenarioSample>; peakRssMb: number };

export type ColdSample = {
  name: string;
  cached: boolean;
  /** From the function's start to the response of a request that starts a run. */
  requestMs: number;
  /** From a queue message to the completion of its one-step run. */
  runMs: number;
  /** The function's CPU time from its start through that run. */
  cpuMs: number;
  /** The same run on the function the first one left warm. */
  warmMs: number;
  /** From a queue message to the end of a run that replays 500 steps. */
  resumeMs: number;
};

type Row<T> = { title: string; value: (sample: T) => number; higher?: boolean };

const BASELINE = 'js';

export const machine = { cpu: os.cpus()[0].model, cores: os.cpus().length, memoryGb: os.totalmem() / 2 ** 30, node: process.version };
const machineLine = `${machine.cpu}, ${machine.cores} cores, ${machine.memoryGb} GB, Node.js ${machine.node}.`;

type Report = { world: string; rounds: number; names: string[]; scenarioNames: string[]; samples: Sample[] };

export function report({ world, rounds, names, scenarioNames, samples }: Report): string {
  const rows = scenarioNames.map((name): Row<Sample> => {
    const { title, concurrency } = scenarios[name];
    return concurrency
      ? { title: `${title}: runs/s`, value: (sample) => sample.scenarios[name].runsPerSecond, higher: true }
      : { title: `${title}: ms`, value: (sample) => median(sample.scenarios[name].latencies) };
  });
  const cpuRows = scenarioNames.map(
    (name): Row<Sample> => ({ title: scenarios[name].title, value: (sample) => sample.scenarios[name].cpuMsPerRun })
  );
  return `# ${world === 'local' ? 'Local World (SQLite)' : 'Postgres World'}

${machineLine} Rounds: ${rounds}, each a new
process and database per target. Cells are the median round, with the fastest
and slowest rounds in parentheses, then the speed against the JS SDK (2x is
twice as fast).

## Speed

${table('Scenario', names, rows, samples)}

## CPU time of the app's process, ms per run

${table('Scenario', names, cpuRows, samples)}

## Memory

${table('Measure', names, [{ title: 'Peak memory: MB', value: (sample) => sample.peakRssMb }], samples)}
`;
}

export function coldReport(rounds: number, names: string[], samples: ColdSample[]): string {
  const rows: Row<ColdSample>[] = [
    { title: 'Start a run from a request: ms', value: (sample) => sample.requestMs },
    { title: 'Run 1 step from a queue message: ms', value: (sample) => sample.runMs },
    { title: '– CPU time: ms', value: (sample) => sample.cpuMs },
    { title: '– the same again, now warm: ms', value: (sample) => sample.warmMs },
    { title: 'Resume a hook after 500 steps: ms', value: (sample) => sample.resumeMs },
  ];
  // A target with nothing to cache has the same numbers either way.
  const of = (cached: boolean) => samples.filter((sample) => sample.cached === cached || !targets[sample.name].cacheEnv);
  return `# Cold starts

${machineLine} Rounds: ${rounds}, on the Postgres World.
Every measure but the warm one starts a new function process, as Vercel and
AWS Lambda do for the first request or queue message an instance serves. Cells
are the median round, with the fastest and slowest rounds in parentheses, then
the speed against the JS SDK (2x is twice as fast).

## Nothing cached

A new instance as deployed by default: the process compiles its code.

${table('Measure', names, rows, of(false))}

## Compiled code deployed with the function

Node.js loads its compile cache (\`NODE_COMPILE_CACHE\`), and Go its compiled
native core (\`WORKFLOW_CORE_CACHE_DIR\`). Rust is compiled ahead of time and has
nothing to cache, so its numbers are the same as above.

${table('Measure', names, rows, of(true))}
`;
}

/** Writes a report and its samples to results/. */
export function save(name: string, markdown: string, data: unknown) {
  const results = path.join(import.meta.dirname, '../results');
  mkdirSync(results, { recursive: true });
  writeFileSync(path.join(results, `${name}.md`), markdown);
  writeFileSync(path.join(results, `${name}.json`), JSON.stringify(data, null, 2));
}

function table<T extends { name: string }>(head: string, names: string[], rows: Row<T>[], samples: T[]): string {
  const of = (name: string) => samples.filter((sample) => sample.name === name);
  const lines = rows.map(({ title, value, higher }) => {
    const base = of(BASELINE).length ? median(of(BASELINE).map(value)) : undefined;
    const cells = names.map((name) => {
      const values = of(name).map(value);
      const middle = median(values);
      const range = values.length > 1 ? ` (${format(Math.min(...values))}–${format(Math.max(...values))})` : '';
      const ratio = base === undefined || name === BASELINE ? '' : `<br>${change(higher ? middle / base : base / middle)}`;
      return `${format(middle)}${range}${ratio}`;
    });
    return `| ${title} | ${cells.join(' | ')} |`;
  });
  const titles = names.map((name) => targets[name].title);
  return [`| ${[head, ...titles].join(' | ')} |`, `|${' --- |'.repeat(names.length + 1)}`, ...lines].join('\n');
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = sorted.length >> 1;
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

const format = (value: number) => (value >= 100 ? value.toFixed(0) : value >= 10 ? value.toFixed(1) : value.toFixed(2));
const change = (ratio: number) => `**${ratio.toFixed(2)}x**`;
