import { setTimeout as sleep } from 'node:timers/promises';
import type { Database, EndedRun } from './databases.ts';

const RUN_TIMEOUT_MS = 60_000;

/** Waits until every run completed, and returns them. */
export async function completed(database: Database, ids: string[]): Promise<EndedRun[]> {
  const deadline = Date.now() + RUN_TIMEOUT_MS;
  for (;;) {
    const ended = await database.ended(ids);
    const failed = ended.find((run) => run.status !== 'completed');
    if (failed) throw new Error(`run ${failed.id} ended as ${failed.status}`);
    if (ended.length === ids.length) return ended;
    if (Date.now() > deadline) throw new Error(`${ids.length - ended.length} runs did not complete in time`);
    await sleep(ids.length > 1 ? 50 : 5);
  }
}

/** Waits until a run has done its steps and waits on its hook. Its delivery may still hold it in memory. */
export async function parked(database: Database, id: string, steps: number) {
  const deadline = Date.now() + RUN_TIMEOUT_MS;
  for (;;) {
    const events = await database.events(id);
    if (completedSteps(events) === steps && events.includes('hook_created')) break;
    if (Date.now() > deadline) throw new Error(`run ${id} did not wait on its hook in time`);
    await sleep(20);
  }
  await sleep(500);
}

export function completedSteps(events: string[]): number {
  return events.filter((type) => type === 'step_completed').length;
}
