# Workflow benchmarks

Runs the same workflows on five targets and compares their speed, CPU time and
memory:

| Target | What it is |
| --- | --- |
| `js` | The published Workflow SDK, `workflow` 5.13.2. The baseline. |
| `fork-js` | The [fork](https://github.com/eriicafes/vercel-workflow) with its native core off. A control: it should match `js`. |
| `fork` | The fork on its native core. |
| `go` | [go-workflow](https://github.com/eriicafes/go-workflow) 0.14.1 |
| `rust` | [workflow-sdk-rs](https://github.com/eriicafes/workflow-sdk-native) 0.4.0 |

The latest reports are in [`results/postgres.md`](results/postgres.md),
[`results/local.md`](results/local.md) and, for cold starts,
[`results/cold.md`](results/cold.md).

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

- Each round gives every target a new process and an empty database, and starts
  with a different target. A scenario runs a few times unmeasured first, so
  start-up and JIT costs are left out of its numbers.
- A run's time is from just before the app calls `start` (or resumes the hook)
  to the completion time stored in the database. The runner reads that from the
  database, so no SDK's own way of waiting for a run is measured. Stored times
  are in whole milliseconds, which is coarse for the one-step scenario.
- Every scenario checks the output and step count of its last run.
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
