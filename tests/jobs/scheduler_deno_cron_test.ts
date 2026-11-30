/**
 * The `Deno.cron()` path of JobScheduler (Deno Deploy, `--unstable-cron`).
 */

import { assertEquals } from "@std/assert";
import { fromFileUrl } from "@std/path";
import { matchesCron, toDenoCron } from "../../src/jobs/cron.ts";
import { JobScheduler } from "../../src/jobs/scheduler.ts";

Deno.test("JobScheduler: registers every job with the real Deno.cron()", async () => {
  // Deno.cron() only exists behind a flag, so this runs in a child process.
  const { code, stdout, stderr } = await new Deno.Command(Deno.execPath(), {
    args: [
      "run",
      "-A",
      "--unstable-cron",
      fromFileUrl(new URL("../fixtures/jobs/deno_cron_child.ts", import.meta.url)),
    ],
  }).output();
  const decoder = new TextDecoder();
  assertEquals(code, 0, decoder.decode(stderr));
  const result = JSON.parse(decoder.decode(stdout).trim().split("\n").at(-1)!);
  assertEquals(result, {
    hasCron: true,
    errors: [],
    rejected: [
      "0 0 30 2 *",
      "0 0 31 2 *",
      "0 0 31 4 *",
      "0 0 31 6 *",
      "0 0 31 9 *",
      "0 0 31 11 *",
      "0 0 31 2,4,6 *",
      "0 0 30,31 2 *",
      "0 0 30 2 MON",
    ],
  });
});

Deno.test("JobScheduler: Deno.cron() gets options third, handler fourth; stop() aborts", async () => {
  const calls: [string, string, { signal: AbortSignal }, () => Promise<void>][] = [];
  const deno = Deno as unknown as { cron?: unknown };
  const original = deno.cron;
  deno.cron = (...args: (typeof calls)[number]) => {
    calls.push(args);
    return Promise.resolve();
  };
  try {
    let runs = 0;
    const today = new Date().getUTCDay();
    const job = (name: string, schedule: string) => ({
      name,
      schedule,
      handler: () => void runs++,
    });
    const files = new Map<string, Uint8Array>();
    const scheduler = new JobScheduler({
      definitions: [
        job("daily", "0 9 * * *"),
        job("today", `0 9 1 * ${today}`),
        job("other-day", `0 9 1 * ${(today + 1) % 7}`),
      ],
      // deno-lint-ignore no-explicit-any
      context: { logger: { info() {}, warn() {}, error() {} } } as any,
      stateDir: "state",
      storage: {
        exists: (path: string) => Promise.resolve(files.has(path)),
        read: (path: string) => Promise.resolve(files.get(path)!),
        write: (path: string, data: Uint8Array) => Promise.resolve(void files.set(path, data)),
        // deno-lint-ignore no-explicit-any
      } as any,
      namespace: "site-a",
    });
    scheduler.start();

    assertEquals(calls.map((c) => c[0]), [
      "dune site-a daily",
      "dune site-a today",
      "dune site-a other-day",
    ]);
    await calls[0][3]();
    assertEquals(runs, 1);
    await calls[1][3]();
    assertEquals(runs, 2);
    // Day-of-month and weekday are both restricted and the weekday is wrong.
    await calls[2][3]();
    assertEquals(runs, 2);

    scheduler.stop();
    assertEquals(calls.every((c) => c[2].signal.aborted), true);
  } finally {
    deno.cron = original;
  }
});

Deno.test("toDenoCron: weekdays keep Dune's numbering", () => {
  assertEquals(toDenoCron("0 8 * * 1")?.schedule, "0 8 * * MON");
  assertEquals(toDenoCron("0 8 * * 0")?.schedule, "0 8 * * SUN");
  assertEquals(toDenoCron("0 8 * * 7")?.schedule, "0 8 * * SUN");
  assertEquals(toDenoCron("0 8 * * 1-3")?.schedule, "0 8 * * MON,TUE,WED");
  assertEquals(toDenoCron("*/20 * * JAN *")?.schedule, "0,20,40 * * 1 *");
  assertEquals(toDenoCron("*/1 * * * *"), { schedule: "* * * * *" });
});

Deno.test("toDenoCron: a weekday next to a day-of-month is left to the caller", () => {
  assertEquals(toDenoCron("0 9 13 * FRI"), {
    schedule: "0 9 13 * *",
    weekdays: new Set([5]),
  });
});

Deno.test("toDenoCron: returns null for what the tick scheduler never fires", () => {
  for (const expr of ["@daily", "* * * * * *", "61 * * * *", "0 0 30 2 *", "0 0 31 4,6 MON"]) {
    assertEquals(toDenoCron(expr), null, expr);
    assertEquals(matchesCron(expr, new Date()), false, expr);
  }
});

Deno.test("toDenoCron: */n in day-of-month and month matches the tick scheduler", () => {
  assertEquals(toDenoCron("0 0 */10 */3 *")?.schedule, "0 0 1,11,21,31 1,4,7,10 *");
});
