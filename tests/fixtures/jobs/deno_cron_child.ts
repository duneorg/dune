// Run with --unstable-cron by tests/jobs/scheduler_deno_cron_test.ts.
import { JobScheduler } from "../../../src/jobs/scheduler.ts";

const errors: unknown[] = [];
const schedules = [
  "* * * * *",
  "*/15 * * * *",
  "*/2 */3 */2 */2 *",
  "0 8 * * 0",
  "0 8 * * 1-5",
  "0 9 13 * FRI",
  "0 3 1 JAN-MAR *",
];
// Names Deno.cron() would reject as they are, and two that sanitise alike.
const names = ["a:b", "a.b", "a b", "a-b", "é", "x".repeat(80), "x".repeat(81)];

// Two sites in one process with identically named jobs.
const schedulers = ["site-a", "site.b"].map((namespace) =>
  new JobScheduler({
    definitions: names.map((name, i) => ({ name, schedule: schedules[i], handler: () => {} })),
    context: {
      logger: { info() {}, warn() {}, error: (_: string, data: unknown) => errors.push(data) },
      // deno-lint-ignore no-explicit-any
    } as any,
    stateDir: "unused",
    // deno-lint-ignore no-explicit-any
    storage: {} as any,
    namespace,
  })
);
for (const scheduler of schedulers) scheduler.start();
// Rejected registrations are reported asynchronously.
await new Promise((resolve) => setTimeout(resolve, 100));
for (const scheduler of schedulers) scheduler.stop();

console.log(JSON.stringify({ hasCron: "cron" in Deno, errors }));
Deno.exit(0);
