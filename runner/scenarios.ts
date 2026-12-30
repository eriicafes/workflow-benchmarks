// What each scenario runs. `runs` run one after another unless `concurrency`
// starts them together. `expected` is the output every target must return.
const sumTo = (n: number) => (n * (n - 1)) / 2;
export const RESUME_VALUE = 7;

export type Scenario = {
  title: string;
  workflow: string;
  input: { n: number; size?: number };
  runs: number;
  concurrency?: number;
  resume?: boolean;
  /** Runs the scenario in a process of its own, with these variables. */
  env?: Record<string, string>;
  expected: number;
};

export const scenarios: Record<string, Scenario> = {
  single: {
    title: '1 step',
    workflow: 'sequential',
    input: { n: 1 },
    runs: 100,
    expected: sumTo(1),
  },
  steps100: {
    title: '100 steps in a row',
    workflow: 'sequential',
    input: { n: 100 },
    runs: 6,
    expected: sumTo(100),
  },
  steps1000: {
    title: '1,000 steps in a row',
    workflow: 'sequential',
    input: { n: 1000 },
    runs: 1,
    expected: sumTo(1000),
  },
  fanout100: {
    title: '100 steps at once',
    workflow: 'fanout',
    input: { n: 100 },
    runs: 8,
    expected: sumTo(100),
  },
  resume500: {
    title: 'Resume a hook within a second, after 500 steps',
    workflow: 'resume',
    input: { n: 500 },
    runs: 4,
    resume: true,
    expected: sumTo(500) + RESUME_VALUE,
  },
  replay500: {
    title: 'Resume a hook by replaying 500 steps',
    workflow: 'resume',
    input: { n: 500 },
    runs: 4,
    resume: true,
    // By default a delivery stays on its run for 5 seconds after it reaches a hook.
    env: { WORKFLOW_ORCHESTRATOR_HOOK_LINGER_MS: '0' },
    expected: sumTo(500) + RESUME_VALUE,
  },
  payload: {
    title: '20 steps passing a 45 KB document',
    workflow: 'payload',
    input: { n: 20, size: 500 },
    runs: 6,
    expected: 20 * 1_000_000 + 500,
  },
  throughput: {
    title: '300 runs of 5 steps, 50 starts at a time',
    workflow: 'sequential',
    input: { n: 5 },
    runs: 300,
    concurrency: 50,
    expected: sumTo(5),
  },
};
