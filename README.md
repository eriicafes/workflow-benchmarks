# Workflow benchmarks

Runs the same workflows on five targets and compares their speed, CPU time and
memory:

| Target | What it is |
| --- | --- |
| `js` | The published Workflow SDK, `workflow` 5.13.2. The baseline. |
| `fork-js` | The [fork](https://github.com/eriicafes/vercel-workflow) with its native core off. A control: it should match `js`. |
| `fork` | The fork on its native core. |
| `go` | [go-workflow](https://github.com/eriicafes/go-workflow) 0.14.4 |
| `rust` | [workflow-sdk-rs](https://github.com/eriicafes/workflow-sdk-native) 0.4.1 |

## Results

Medians on an Apple M2 with 8 GB of memory. `fork-js` is left out because it stays within
6% of `js`, so treat differences of that size as noise.

- **Native core:** 1.3x as fast as JS at 1,000 steps in a row on Postgres and
  5.8x on the Local World. It is 12% slower at 100 steps at once on the Local
  World, and up to 10% slower at cold starts. Resuming a hook after 500 steps
  takes about as long as in JS.
- **Go:** as fast as JS or faster once running, and up to 6x as fast. A cold
  start from a request is slower than JS's unless Go's compiled core is
  deployed with the function. On the Local World it uses 3.5x JS's CPU time
  under load.
- **Rust:** faster than JS at everything, from 1.6x to 18x.
- **Resuming within a second** takes as long as resuming later: every SDK
  replays the run, even while a process still holds it in memory.

Postgres:

| Scenario | JS | Fork | Go | Rust |
| --- | --- | --- | --- | --- |
| 1 step | 7 ms | 7 ms | 6 ms | 4 ms |
| 1,000 steps in a row | 3003 ms | 2343 ms | 616 ms | 292 ms |
| 100 steps at once | 287 ms | 293 ms | 58 ms | 137 ms |
| Resume a hook within a second, after 500 steps | 63 ms | 67 ms | 43 ms | 37 ms |
| Resume a hook by replaying 500 steps | 63 ms | 66 ms | 41.5 ms | 33 ms |
| 20 steps passing a 45 KB document | 231 ms | 237 ms | 176 ms | 116 ms |
| 300 runs of 5 steps, 50 starts at a time | 93.7 runs/s | 99.3 runs/s | 576 runs/s | 601 runs/s |

Local World:

| Scenario | JS | Fork | Go | Rust |
| --- | --- | --- | --- | --- |
| 1 step | 4 ms | 3 ms | 2 ms | 1 ms |
| 1,000 steps in a row | 2746 ms | 477 ms | 487 ms | 217 ms |
| 100 steps at once | 80.5 ms | 90 ms | 36 ms | 19.5 ms |
| Resume a hook within a second, after 500 steps | 57 ms | 58.5 ms | 46 ms | 15.5 ms |
| Resume a hook by replaying 500 steps | 59.5 ms | 59 ms | 44 ms | 13.5 ms |
| 20 steps passing a 45 KB document | 189 ms | 174 ms | 179 ms | 121 ms |
| 300 runs of 5 steps, 50 starts at a time | 243 runs/s | 242 runs/s | 262 runs/s | 654 runs/s |

Cold starts, with compiled code deployed with the function:

| Scenario | JS | Fork | Go | Rust |
| --- | --- | --- | --- | --- |
| Start a run from a request | 190 ms | 189 ms | 33.6 ms | 15.3 ms |
| Run 1 step from a queue message | 292 ms | 320 ms | 42 ms | 25 ms |
| Resume a hook after 500 steps | 338 ms | 362 ms | 67.5 ms | 42.5 ms |

Cold starts, with nothing cached:

| Scenario | JS | Fork | Go | Rust |
| --- | --- | --- | --- | --- |
| Start a run from a request | 282 ms | 284 ms | 376 ms | 15.3 ms |
| Run 1 step from a queue message | 414 ms | 441 ms | 386 ms | 25 ms |
| Resume a hook after 500 steps | 472 ms | 493 ms | 410 ms | 42.5 ms |

The full reports, with ranges, CPU time and memory, are in
[`results/postgres.md`](results/postgres.md), [`results/local.md`](results/local.md)
and [`results/cold.md`](results/cold.md).

## Running it

It needs Node.js 24, pnpm, Go, Rust, and Postgres's programs (`initdb`,
`pg_ctl`) on the `PATH` or in `POSTGRES_BIN`.

```sh
pnpm install
pnpm run setup            # builds every target, or the ones named: pnpm run setup go
pnpm bench --check        # runs each scenario once, to check the outputs
pnpm bench                # the Postgres World
pnpm bench --world local  # the Local World
pnpm bench:cold           # cold starts, as on Vercel or AWS Lambda
```

The fork isn't on npm, so setup builds it from GitHub, at the commit
`runner/setup.ts` names. To build a local checkout's last commit instead, name
the checkout:

```sh
WORKFLOW_FORK=../vercel-workflow pnpm run setup fork
```

`--rounds`, `--targets` and `--scenarios` narrow a run, as in
`--targets js,fork --scenarios resume500`. Every run without `--check` replaces
its World's report. Use a quiet machine: five rounds take several minutes.

## How it measures

- Each round gives every target new processes and an empty database, and starts
  with a different target. A scenario runs a few times unmeasured first, so
  start-up and JIT costs are left out of its numbers.
- A run's time is from just before the app calls `start` (or resumes the hook)
  to the completion time stored in the database. The runner reads that from the
  database, so no SDK's own way of waiting for a run is measured. Stored times
  are in whole milliseconds, which is coarse for the one-step scenario.
- Every scenario checks the output and step count of its last run.
- The replaying scenario runs in a process of its own with
  `WORKFLOW_ORCHESTRATOR_HOOK_LINGER_MS=0`, so no SDK holds the run in memory.
- Each SDK uses its own World and its defaults, on the same tables. The JS
  Worlds deliver to the app over HTTP on localhost, and the Go and Rust Worlds
  in process, as each does in a real app.
- The Postgres server is the benchmark's own, with `synchronous_commit=off` so
  that disk speed doesn't add noise. Set `DATABASE_URL` to use another.
- The fork target replaces only `@workflow/core` and `@workflow/builders`, the
  packages the fork changes. Everything else is the published version.

## How it measures cold starts

`pnpm bench:cold` copies how Vercel and AWS Lambda run workflows. One process of
the target is only the queue: its workers post deliveries to the runner. The
runner stands in for the platform, and starts a new function process when a
message arrives and none is running.

- A time is from the moment the message (or request) arrives to the run's stored
  completion time (or the response), so it includes starting the process,
  loading the code, connecting to the database and running the workflow.
- The Node.js targets and their World are bundled with esbuild, and load only the code of the
  route they serve, as when each route is a function of its own.
- Every target is measured with nothing cached, as each new instance starts by
  default, and with its compiled code deployed beside it: Node.js's compile
  cache, or Go's compiled native core. Rust has nothing to cache.
- Each target runs once unmeasured first, so its files are in the operating
  system's cache.

It leaves out what the platform adds: placing the instance, and downloading and
unpacking the code. It also runs on every core of this machine, while a function
often has one slower vCPU or less, so expect longer times when deployed. The CPU
time row shows how much work there is to slow down. The Go and Rust Worlds also
check their database migrations as they open, which the JS World leaves to a
separate command.

The steps do no work, so the numbers are the SDKs' overhead. An app whose steps
take seconds will see far smaller differences.
