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

/** Weekdays (0 = Sunday) on which the weekday field fires. */
function weekdays(field: string): number[] {
  // 2026-11-29 is a Sunday.
  return Array.from({ length: 7 }, (_, d) => new Date(2026, 10, 29 + d))
    .filter((d) => matchesCron(`0 0 * * ${field}`, d))
    .map((d) => d.getDay());
}

Deno.test("matchesCron: a weekday range may end on Sunday as 7 or SUN (#193)", () => {
  assertEquals(weekdays("5-7"), [0, 5, 6]);
  assertEquals(weekdays("FRI-SUN"), [0, 5, 6]);
  assertEquals(weekdays("MON-SUN"), [0, 1, 2, 3, 4, 5, 6]);
  assertEquals(weekdays("1-7/2"), [0, 1, 3, 5]);
  assertEquals(weekdays("MON-SUN/3"), [0, 1, 4]);
  assertEquals(weekdays("2,6-7"), [0, 2, 6]);
  assertEquals(weekdays("7-7"), [0]);
});

Deno.test("matchesCron: other weekday forms are unchanged (#193)", () => {
  assertEquals(weekdays("7"), [0]);
  assertEquals(weekdays("SUN"), [0]);
  assertEquals(weekdays("SUN-TUE"), [0, 1, 2]);
  assertEquals(weekdays("SUN-SUN"), [0]);
  assertEquals(weekdays("1-6/2"), [1, 3, 5]);
  assertEquals(weekdays("*/2"), [0, 2, 4, 6]);
  assertEquals(weekdays("5-1"), []);
});

Deno.test("matchesCron: */n counts from 1 in day-of-month and month (#193)", () => {
  const days = (field: string) =>
    Array.from({ length: 31 }, (_, d) => new Date(2026, 0, d + 1))
      .filter((d) => matchesCron(`0 0 ${field} * *`, d))
      .map((d) => d.getDate());
  assertEquals(days("*/10"), [1, 11, 21, 31]);
  assertEquals(days("*/2").slice(0, 3), [1, 3, 5]);
  assertEquals(days("20,*/15"), [1, 16, 20, 31]);

  const months = (field: string) =>
    Array.from({ length: 12 }, (_, m) => new Date(2026, m, 1))
      .filter((d) => matchesCron(`0 0 1 ${field} *`, d))
      .map((d) => d.getMonth() + 1);
  assertEquals(months("*/3"), [1, 4, 7, 10]);
  assertEquals(months("2,*/6"), [1, 2, 7]);
});

Deno.test("matchesCron: */n still counts from 0 in the hour field (#193)", () => {
  const hours = Array.from({ length: 24 }, (_, h) => h)
    .filter((h) => matchesCron("0 */6 * * *", new Date(2026, 0, 1, h)));
  assertEquals(hours, [0, 6, 12, 18]);
});
