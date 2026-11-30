import { assertEquals } from "@std/assert";
import { matchesCron } from "../../src/jobs/cron.ts";

/** Minutes of one hour on which the minute field fires. */
function minutes(field: string): number[] {
  return Array.from({ length: 60 }, (_, m) => m)
    .filter((m) => matchesCron(`${field} * * * *`, new Date(2026, 0, 1, 0, m)));
}

Deno.test("matchesCron: a step on a range stops at the upper bound", () => {
  assertEquals(minutes("1-5/2"), [1, 3, 5]);
  assertEquals(minutes("10-20/5"), [10, 15, 20]);
  assertEquals(minutes("1-6/2"), [1, 3, 5]);
});

Deno.test("matchesCron: lists may contain steps", () => {
  assertEquals(minutes("0,30/5"), [0, 30, 35, 40, 45, 50, 55]);
  assertEquals(minutes("1-5/2,10"), [1, 3, 5, 10]);
  assertEquals(minutes("10,1-5/2"), [1, 3, 5, 10]);
  assertEquals(minutes("*/20,7"), [0, 7, 20, 40]);
  assertEquals(minutes("1-10/3,30-40/5"), [1, 4, 7, 10, 30, 35, 40]);
});

Deno.test("matchesCron: */n and start/n are unchanged", () => {
  assertEquals(minutes("*/15"), [0, 15, 30, 45]);
  assertEquals(minutes("50/3"), [50, 53, 56, 59]);
});

Deno.test("matchesCron: named ranges take a step", () => {
  // 2026-11-29 is a Sunday; the week below runs Sunday to Saturday.
  const weekdays = Array.from({ length: 7 }, (_, d) => new Date(2026, 10, 29 + d))
    .filter((d) => matchesCron("0 0 * * MON-FRI/2", d))
    .map((d) => d.getDay());
  assertEquals(weekdays, [1, 3, 5]);

  const months = Array.from({ length: 12 }, (_, m) => new Date(2026, m, 1))
    .filter((d) => matchesCron("0 0 1 FEB-AUG/3 *", d))
    .map((d) => d.getMonth() + 1);
  assertEquals(months, [2, 5, 8]);
});
