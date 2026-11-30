/**
 * Minimal cron expression parser.
 *
 * Supports standard 5-field cron: minute hour dom month dow
 * Field syntax: * (any), *\/n (step), n-m (range), n-m/s (step within a range),
 * n,m (list of any of these), named dow (SUN-SAT) and months (JAN-DEC).
 * Sunday is 0; as a literal or the end of a range it may also be written 7, and
 * SUN ends a range such as MON-SUN. *\/n counts from the field's first value, so
 * from 1 in day-of-month and month.
 *
 * Does NOT support: @ macros, seconds field, L/W/# extensions.
 * Covers all patterns in the Dune skill docs and common CMS use cases.
 */

const DOW_NAMES: Record<string, number> = {
  SUN: 0,
  MON: 1,
  TUE: 2,
  WED: 3,
  THU: 4,
  FRI: 5,
  SAT: 6,
};
const MONTH_NAMES: Record<string, number> = {
  JAN: 1,
  FEB: 2,
  MAR: 3,
  APR: 4,
  MAY: 5,
  JUN: 6,
  JUL: 7,
  AUG: 8,
  SEP: 9,
  OCT: 10,
  NOV: 11,
  DEC: 12,
};

function parseValue(s: string, names: Record<string, number>): number {
  const upper = s.toUpperCase();
  if (upper in names) return names[upper];
  return parseInt(s, 10);
}

/** Bounds of an `n-m` range. A weekday range ending in SUN ends at 7. */
function parseRange(range: string, names: Record<string, number>): [number, number] {
  const [lo, hi] = range.split("-").map((f) => parseValue(f.trim(), names));
  const endsOnSunday = names === DOW_NAMES && hi === 0 && lo > 0;
  return [lo, endsOnSunday ? 7 : hi];
}

/** The numbers a value may be written as inside a range: Sunday is 0 or 7. */
function aliases(value: number, names: Record<string, number>): number[] {
  return names === DOW_NAMES && value === 0 ? [0, 7] : [value];
}

function matchField(
  field: string,
  value: number,
  names: Record<string, number> = {},
  min = 0,
): boolean {
  // Comma list. Split first: each item may carry its own range or step.
  if (field.includes(",")) {
    return field.split(",").some((f) => matchField(f.trim(), value, names, min));
  }

  if (field === "*") return true;

  // Step: */n, n-m/n or start/n
  if (field.includes("/")) {
    const [rangeStr, stepStr] = field.split("/");
    const step = parseInt(stepStr, 10);
    if (rangeStr === "*") return (value - min) % step === 0;
    // n-m/step counts from n and stops at m. n/step (unusual but valid) has
    // no upper bound.
    const matches = (v: number, start: number, end: number) =>
      v >= start && v <= end && (v - start) % step === 0;
    if (!rangeStr.includes("-")) return matches(value, parseValue(rangeStr, names), Infinity);
    const [start, end] = parseRange(rangeStr, names);
    return aliases(value, names).some((v) => matches(v, start, end));
  }

  // Range: n-m
  if (field.includes("-")) {
    const [lo, hi] = parseRange(field, names);
    return aliases(value, names).some((v) => v >= lo && v <= hi);
  }

  // Literal
  const literal = parseValue(field, names);
  // Day-of-week: treat 7 as 0 (Sunday)
  if (names === DOW_NAMES && literal === 7) return value === 0;
  return value === literal;
}

/**
 * Returns true if the given date matches the 5-field cron expression.
 * Seconds are ignored — cron fires at the start of a matching minute.
 */
export function matchesCron(expr: string, date: Date): boolean {
  const parts = expr.trim().split(/\s+/);
  if (parts.length !== 5) return false;
  const [minuteF, hourF, domF, monthF, dowF] = parts;

  return (
    matchField(minuteF, date.getMinutes()) &&
    matchField(hourF, date.getHours()) &&
    matchField(domF, date.getDate(), {}, 1) &&
    matchField(monthF, date.getMonth() + 1, MONTH_NAMES, 1) &&
    matchField(dowF, date.getDay(), DOW_NAMES)
  );
}

/** Longest length of each month, January first. */
const MONTH_DAYS = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

/** A Dune cron expression rewritten for `Deno.cron()`. */
export interface DenoCronSchedule {
  schedule: string;
  /**
   * Set when the weekday could not go into `schedule`: the run must be skipped
   * unless today's UTC weekday (0 = Sunday) is in this set.
   */
  weekdays?: Set<number>;
}

/**
 * Rewrite a Dune cron expression so that `Deno.cron()` fires on the same
 * minutes {@link matchesCron} accepts (in UTC). `Deno.cron()` numbers weekdays
 * from 1 = Sunday, rejects 0, and runs when *either* day-of-month or weekday
 * matches if both are restricted. So every field is spelled out as a value list
 * (weekdays by name), and a restricted weekday next to a restricted
 * day-of-month is returned for the caller to check.
 *
 * Returns null if the expression can never match.
 */
export function toDenoCron(expr: string): DenoCronSchedule | null {
  const parts = expr.trim().split(/\s+/);
  if (parts.length !== 5) return null;

  const fields: { min: number; max: number; names?: Record<string, number> }[] = [
    { min: 0, max: 59 },
    { min: 0, max: 23 },
    { min: 1, max: 31 },
    { min: 1, max: 12, names: MONTH_NAMES },
    { min: 0, max: 6, names: DOW_NAMES },
  ];
  const values = fields.map(({ min, max, names }, i) =>
    Array.from({ length: max - min + 1 }, (_, n) => min + n)
      .filter((v) => matchField(parts[i], v, names, min))
  );
  if (values.some((v) => v.length === 0)) return null;
  // A date no selected month has, like 30 February. Deno.cron() panics the
  // whole process on one, past any try/catch, so it must never get there.
  const [, , days, months] = values;
  if (!months.some((m) => days[0] <= MONTH_DAYS[m - 1])) return null;

  const [minute, hour, dom, month, dow] = values.map((v, i) =>
    v.length === fields[i].max - fields[i].min + 1 ? "*" : v.join(",")
  );
  const dayNames = Object.keys(DOW_NAMES);
  const weekday = dow === "*" ? "*" : values[4].map((v) => dayNames[v]).join(",");
  const checkWeekday = dom !== "*" && dow !== "*";

  return {
    schedule: [minute, hour, dom, month, checkWeekday ? "*" : weekday].join(" "),
    ...(checkWeekday ? { weekdays: new Set(values[4]) } : {}),
  };
}

/**
 * Compute the next time (inclusive of now+1min) that the cron expression fires.
 * Returns null if no match is found within one year.
 */
export function nextRunAfter(expr: string, from: Date): Date | null {
  const candidate = new Date(from);
  // Round up to the start of the next minute
  candidate.setSeconds(0, 0);
  candidate.setMinutes(candidate.getMinutes() + 1);

  // Search up to 366 days × 24h × 60min ahead
  const maxIterations = 366 * 24 * 60;
  for (let i = 0; i < maxIterations; i++) {
    if (matchesCron(expr, candidate)) return new Date(candidate);
    candidate.setMinutes(candidate.getMinutes() + 1);
  }
  return null;
}
