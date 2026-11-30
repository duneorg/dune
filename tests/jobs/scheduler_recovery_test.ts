/**
 * A persisted "running" state must not block a job forever: if the process
 * dies mid-run, nothing ever rewrites {stateDir}/{name}.json. The state counts
 * as live only until the run's own deadline has passed, since another process
 * sharing the same storage may still be running it.
 */

import { assertEquals, assertRejects } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { createStorage } from "../../src/storage/mod.ts";
import { JobScheduler } from "../../src/jobs/scheduler.ts";
import type { JobContext, JobDefinition, JobState } from "../../src/jobs/types.ts";

const MINUTE = 60_000;

/** Run one job against a seeded state file, as a freshly started process would. */
async function runWithState(
  seed: Partial<JobState>,
  def: Partial<JobDefinition> = {},
): Promise<{ runs: number; state: JobState; warnings: string[] }> {
  const root = await Deno.makeTempDir({ prefix: "dune_test_job_recovery_" });
  try {
    const storage = createStorage({ rootDir: root });
    await storage.write(
      "jobs/job.json",
      JSON.stringify({
        name: "job",
        lastRun: Date.now(),
        nextRun: null,
        status: "running",
        lastError: null,
        ...seed,
      }),
    );
    let runs = 0;
    const warnings: string[] = [];
    const noop = () => {};
    const scheduler = new JobScheduler({
      definitions: [{
        name: "job",
        schedule: "0 0 * * *",
        handler: () => {
          runs++;
        },
        ...def,
      }],
      context: {
        logger: { info: noop, warn: (event: string) => warnings.push(event), error: noop },
      } as unknown as Omit<JobContext, "signal">,
      stateDir: "jobs",
      storage,
    });
    await scheduler.run("job");
    const [state] = await scheduler.listStatus();
    return { runs, state, warnings };
  } finally {
    await Deno.remove(root, { recursive: true });
  }
}

Deno.test("JobScheduler: a 'running' state left behind by a dead process is recovered", async () => {
  const { runs, state, warnings } = await runWithState({ lastRun: Date.now() - 24 * 60 * MINUTE });
  assertEquals(runs, 1);
  assertEquals(state.status, "idle");
  assertEquals(warnings, ["jobs.stale_run_recovered"]);
});

Deno.test("JobScheduler: a run still within its deadline is not started a second time", async () => {
  const { runs, state, warnings } = await runWithState({ lastRun: Date.now() - 5 * MINUTE });
  assertEquals(runs, 0);
  assertEquals(state.status, "running");
  assertEquals(warnings, ["jobs.already_running"]);
});

Deno.test("JobScheduler: the deadline allows a grace period after the timeout", async () => {
  const { runs } = await runWithState({ lastRun: Date.now() - 30_000, timeoutMs: 1 });
  assertEquals(runs, 0);
});

Deno.test("JobScheduler: the timeout recorded by the running process wins over a shorter local one", async () => {
  const { runs } = await runWithState(
    { lastRun: Date.now() - 20 * MINUTE, timeoutMs: 60 * MINUTE },
    { timeoutMs: 1000 },
  );
  assertEquals(runs, 0);
});

Deno.test("JobScheduler: the timeout recorded by the running process wins over a longer local one", async () => {
  const { runs } = await runWithState(
    { lastRun: Date.now() - 5 * MINUTE, timeoutMs: 1000 },
    { timeoutMs: 60 * MINUTE },
  );
  assertEquals(runs, 1);
});

Deno.test("JobScheduler: a state without a recorded timeout uses the job's own", async () => {
  const { runs } = await runWithState(
    { lastRun: Date.now() - 20 * MINUTE },
    { timeoutMs: 60 * MINUTE },
  );
  assertEquals(runs, 0);
});

Deno.test("JobScheduler: a 'running' state with no start time is recovered", async () => {
  const { runs } = await runWithState({ lastRun: null });
  assertEquals(runs, 1);
});

Deno.test("JobScheduler: the running state records the run's timeout", async () => {
  const root = await Deno.makeTempDir({ prefix: "dune_test_job_recovery_" });
  try {
    const storage = createStorage({ rootDir: root });
    let during: JobState | undefined;
    const noop = () => {};
    const scheduler = new JobScheduler({
      definitions: [{
        name: "job",
        schedule: "0 0 * * *",
        timeoutMs: 1234,
        handler: async () => {
          during = JSON.parse(await storage.readText("jobs/job.json"));
        },
      }],
      context: { logger: { info: noop, warn: noop, error: noop } } as unknown as Omit<
        JobContext,
        "signal"
      >,
      stateDir: "jobs",
      storage,
    });
    await scheduler.run("job");
    assertEquals(during?.status, "running");
    assertEquals(during?.timeoutMs, 1234);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("JobScheduler: runWithResult() reports a failure that run() only logs", async () => {
  const root = await Deno.makeTempDir({ prefix: "dune_test_job_recovery_" });
  try {
    const noop = () => {};
    const scheduler = new JobScheduler({
      definitions: [{
        name: "job",
        schedule: "0 0 * * *",
        handler: () => {
          throw new Error("boom");
        },
      }],
      context: { logger: { info: noop, warn: noop, error: noop } } as unknown as Omit<
        JobContext,
        "signal"
      >,
      stateDir: "jobs",
      storage: createStorage({ rootDir: root }),
    });
    await scheduler.run("job");
    assertEquals(await scheduler.runWithResult("job"), { status: "failed", error: "boom" });
    await assertRejects(() => scheduler.runWithResult("nope"), Error, "Unknown job");
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});
