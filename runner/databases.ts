// The databases the targets' Worlds store runs in, read directly so every
// target is timed the same way.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import pg from 'pg';

const root = path.join(import.meta.dirname, '..');
const cluster = path.join(root, '.build/postgres');
const PORT = 55432;

export type EndedRun = { id: string; status: string; completedAt: number };

export type Database = {
  env: Record<string, string>;
  /** The ended runs among ids. */
  ended(ids: string[]): Promise<EndedRun[]>;
  /** The types of a run's events, in order. */
  events(id: string): Promise<string[]>;
  close(): Promise<void>;
};

/** Starts a Postgres server for the benchmark, or uses the one at DATABASE_URL. */
export function startPostgres(): { url: string; stop(): void } {
  if (process.env.DATABASE_URL) return { url: process.env.DATABASE_URL, stop() {} };
  const bin = process.env.POSTGRES_BIN ?? path.dirname(execFileSync('which', ['initdb'], { encoding: 'utf8' }).trim());
  const env = { ...process.env, LC_ALL: 'C' };
  const run = (command: string, ...args: string[]) =>
    execFileSync(path.join(bin, command), args, { env, stdio: ['ignore', 'ignore', 'inherit'] });
  if (!existsSync(cluster)) run('initdb', '-D', cluster, '-U', 'bench', '-E', 'UTF8', '--locale=C', '-A', 'trust');
  // Commits don't wait for the disk, whose speed varies from run to run.
  const options = `-p ${PORT} -c listen_addresses=127.0.0.1 -c unix_socket_directories='' -c max_connections=200 -c shared_buffers=256MB -c synchronous_commit=off`;
  run('pg_ctl', '-D', cluster, '-l', `${cluster}.log`, '-w', '-o', options, 'start');
  return {
    url: `postgres://bench@127.0.0.1:${PORT}/postgres`,
    stop: () => run('pg_ctl', '-D', cluster, '-m', 'fast', '-w', 'stop'),
  };
}

/** A new, empty Postgres database. */
export async function openPostgres(serverUrl: string): Promise<Database> {
  const name = `workflow_bench_${process.pid}_${Date.now()}`;
  const admin = new pg.Client(serverUrl);
  await admin.connect();
  await admin.query(`CREATE DATABASE ${name}`);
  const url = new URL(serverUrl);
  url.pathname = `/${name}`;
  let client: pg.Client | undefined;
  const query = async (name: string, text: string, values: unknown[]) => {
    if (!client) {
      client = new pg.Client(url.href);
      await client.connect();
    }
    return (await client.query({ name, text, values })).rows;
  };
  return {
    env: { WORKFLOW_POSTGRES_URL: url.href, WORLD: 'postgres', WORKFLOW_TARGET_WORLD: '@workflow/world-postgres' },
    ended: (ids) =>
      query(
        'ended',
        `SELECT id, status::text, extract(epoch FROM date_trunc('milliseconds', completed_at))::float8 * 1000 AS "completedAt"
         FROM workflow.workflow_runs WHERE id = ANY($1) AND completed_at IS NOT NULL`,
        [ids]
      ),
    events: async (id) => {
      const rows = await query('events', 'SELECT type FROM workflow.workflow_events WHERE run_id = $1 ORDER BY id', [id]);
      return rows.map((row) => row.type);
    },
    async close() {
      await client?.end();
      await admin.query(`DROP DATABASE ${name} WITH (FORCE)`);
      await admin.end();
    },
  };
}

/** A new, empty directory for a Local World's SQLite database. */
export function openLocal(): Database {
  const dir = mkdtempSync(path.join(tmpdir(), 'workflow-bench-'));
  let db: DatabaseSync | undefined;
  const query = (text: string, ...values: string[]): any[] => {
    db ??= new DatabaseSync(path.join(dir, 'world.db'), { readOnly: true });
    return db.prepare(text).all(...values);
  };
  return {
    env: { WORKFLOW_LOCAL_DATA_DIR: dir, WORLD: 'local', WORKFLOW_TARGET_WORLD: 'local' },
    ended: async (ids) =>
      query(
        `SELECT run_id AS id, status, json_extract(doc, '$.completedAt.value') AS "completedAt" FROM runs
         WHERE run_id IN (SELECT value FROM json_each(?)) AND status IN ('completed', 'failed', 'cancelled')`,
        JSON.stringify(ids)
      ).map((run) => ({ ...run, completedAt: Date.parse(run.completedAt) })),
    events: async (id) => query('SELECT event_type FROM events WHERE run_id = ? ORDER BY seq', id).map((row) => row.event_type),
    async close() {
      db?.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}
