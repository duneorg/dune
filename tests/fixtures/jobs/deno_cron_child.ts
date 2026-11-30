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

// The end of every month, plus dates that exist in no listed month.
// Deno.cron() panics on an impossible one, so reaching the end proves that none
// was passed on.
// (Deno.cron() also caps the crons per process, so not every day of the year.)
const dates = Array.from({ length: 12 * 4 }, (_, i) => `0 0 ${i % 4 + 28} ${(i / 4 | 0) + 1} *`);
dates.push("0 0 31 2,4,6 *", "0 0 30,31 2 *", "0 0 30 2 MON");
const rejected: string[] = [];
const calendar = new JobScheduler({
  definitions: dates.map((schedule, i) => ({ name: `date-${i}`, schedule, handler: () => {} })),
  context: {
    logger: {
      info() {},
      warn() {},
      error: (_: string, data: { job: string }) => rejected.push(dates[Number(data.job.slice(5))]),
    },
    // deno-lint-ignore no-explicit-any
  } as any,
  stateDir: "unused",
  // deno-lint-ignore no-explicit-any
  storage: {} as any,
});
calendar.start();
schedulers.push(calendar);
// Rejected registrations are reported asynchronously.
await new Promise((resolve) => setTimeout(resolve, 100));
for (const scheduler of schedulers) scheduler.stop();

console.log(JSON.stringify({ hasCron: "cron" in Deno, errors, rejected }));
Deno.exit(0);
