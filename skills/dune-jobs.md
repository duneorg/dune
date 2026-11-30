# Skill: Dune Background Jobs

Background jobs are cron-scheduled tasks defined as TypeScript files, normally in `jobs/`. **Only the files listed in `site.yaml` run:**

```yaml
# site.yaml — top level, not nested under a "site:" key
jobs:
  - ./jobs/weekly-digest.ts
  - ./jobs/nightly-cleanup.ts
```

There is no auto-discovery (removed in 0.36). Without a `jobs:` key **no job runs**; if `jobs/` contains `.ts` files, a `jobs.undeclared` warning is logged. `jobs: []` disables jobs without the warning. Paths are relative to the site root; an absolute path or one that leaves the root is skipped with an error. (`src/jobs/scanner.ts`.)

**Jobs run under `dune serve`** (single-site and, since 0.37.2, each site of a multisite install). `dune dev` does not start the scheduler, and neither does a headless app that calls `createDuneApp()` or its own `main.ts`; use `dune jobs:run` to try a job.

---

## Job file format

```ts
// jobs/weekly-digest.ts
import type { JobContext } from "@dune/core/jobs";

export const schedule = "0 9 * * MON";   // cron expression — required

export default async function handler(ctx: JobContext) {
  // ctx.content is a full DuneEngine, not a query API — there's no
  // ctx.content.find(). Filter/sort ctx.content.pages directly.
  const posts = ctx.content.pages
    .filter((p) => p.sourcePath.startsWith("02.blog/") && p.published)
    .sort((a, b) => (b.date ?? "").localeCompare(a.date ?? ""))
    .slice(0, 5);

  await ctx.email.send({
    to: "subscribers@example.com",
    subject: "Weekly digest",
    template: "digest",
    data: { posts },
  });
}
```

The job name is the filename stem (`weekly-digest`), so two listed files with the same stem collide (the later one wins). One job per file. A listed file without a `schedule` export is skipped silently; one without a default-export function logs `jobs.load.missing_handler`; one that fails to import logs `jobs.load.failed`.

### Cron expression format

```
"0 9 * * MON"     every Monday at 09:00
"0 0 * * *"       every day at midnight
"*/15 * * * *"    every 15 minutes
"0 2 1 * *"       1st of every month at 02:00
```

Five fields: `minute hour day-of-month month day-of-week` (`src/jobs/cron.ts`).

| Syntax | Meaning |
|--------|---------|
| `*` | every value |
| `*/n` | every n-th value, counted from the field's first: 0 for minute, hour and weekday, **1 for day-of-month and month**. `*/2` in day-of-month is the 1st, 3rd, 5th; `*/3` in month is Jan, Apr, Jul, Oct |
| `n-m` | inclusive range |
| `n-m/s` | every s-th value from `n`, not past `m` (`1-5/2` = 1, 3, 5) |
| `n/s` | from `n` in steps of `s`, no upper bound |
| `a,b-c,d-e/s` | list; each item may be a value, range or step |
| `JAN`–`DEC`, `SUN`–`SAT` | month and weekday names, also in ranges and steps |

- **Sunday is `0`.** As a single value or at the end of a range it may also be `7`, and `SUN` can end a range: `5-7` and `MON-SUN` include Sunday.
- **All five fields must match.** With both day-of-month and weekday restricted, `0 9 13 * FRI` runs only on a Friday the 13th. Standard cron would run on either; Dune does not.
- **Time zone:** the built-in scheduler uses the server process's local time. Under `Deno.cron()` schedules are evaluated in **UTC**.
- **No `@` macros (`@daily`), no seconds field, no `L`/`W`/`#`.** An unsupported expression is not rejected at load time; with the built-in scheduler it never fires, or not when you expect.

The `*/n` base for day-of-month and month and the Sunday range end changed in 0.37.2. To keep the old dates of a `*/2` day-of-month schedule, write `2-31/2`; for `*/3` in month, `3-12/3`.

---

## Job context

`JobContext` is richer than plugin hook context (`HookContext`) — it's the one place in Dune that hands you a pre-built `EmailClient` and the full engine, not just `config`/`storage`:

```ts
interface JobContext {
  content: DuneEngine;    // full engine — content.pages (array), content.loadPage(sourcePath); no .find()
  contentApi: ContentApi; // .pages()/.page()/.search()/.taxonomy() — the friendlier query API
  config: DuneConfig;     // config.site.* for what other docs call "SiteConfig" fields
  storage: StorageAdapter;
  logger: JobLogger;      // info(event, data?) / warn(event, data?) / error(event, data?)
  email: EmailClient;     // real, pre-configured — see dune-email skill
}
```

**`contentApi` is always present, unlike hooks' `ctx.content`.** Jobs only ever run after a full `bootstrap()` has completed — there's no early-bootstrap window where it could be missing, so it's a required field, not optional. Both fields point at query surfaces for the same content, kept deliberately separate rather than merged: `content` is the raw engine your job may already depend on (`.pages` as a plain array property, no method call), `contentApi` is the same `ContentApi` `bootstrap.contentApi` exposes elsewhere. Prefer `contentApi` for anything beyond "iterate every page" — `.search()`/`.taxonomy()`/`.page()` aren't available on the raw engine at all.

(`src/jobs/types.ts`.) **There is no `db` field on `JobContext`, at any configuration.** If your job needs the data layer, import `@dune/core/db` directly and build your own repos from `schemas/*.yaml` — it's never injected, same as hooks (see `dune-plugin-authoring`'s note on the same fabricated "db-schema-layer" claim).

---

## File layout

```
jobs/
  weekly-digest.ts       → name: "weekly-digest", schedule: "0 9 * * MON"
  nightly-cleanup.ts     → name: "nightly-cleanup", schedule: "0 0 * * *"
  reindex-search.ts      → name: "reindex-search",  schedule: "*/30 * * * *"
```

Being present in `jobs/` is not enough: every file that should run must be listed in `site.yaml`'s `jobs:` array (see the top of this file).

---

## Admin panel

Only on a site that lists `@dune/plugin-admin` under `plugins:`; jobs run the same without it.

`/admin/jobs` (UI) and `GET /admin/api/jobs` (API, requires `config.read`) list all registered jobs with:
- `lastRun` — timestamp of most recent execution, or `null` if never run
- `nextRun` — best-estimate next scheduled execution time, or `null`
- `status` — `idle` | `running` | `errored`
- `lastError` — error message from most recent failed run, or `null`

`POST /admin/api/jobs/{name}/run` (requires `config.update` + CSRF token) triggers a job immediately regardless of schedule. It fires the job asynchronously and returns `200 { triggered: true, name }` as soon as the run starts — not once it completes. A handler that throws afterward is only logged server-side (`[dune/jobs] Manual run of {name} failed: …`), not reflected in the HTTP response. Poll `GET /admin/api/jobs` afterward to see whether it actually succeeded.

**Job state is persisted as JSON files via the site's `StorageAdapter`, to `{stateDir}/{name}.json` — not Deno KV.** It survives restarts because it's on disk/storage, not because of any KV involvement.

---

## CLI

```sh
dune jobs:list              # list all registered jobs with status
dune jobs:run weekly-digest # trigger a job immediately (dev/ops use only)
```

Both read the same `jobs:` list. `dune jobs:run` is for development and operational use — do not call it from application code or other job handlers. It exits non-zero if the handler threw or timed out, or if it was not run because the job is already running.

---

## Error handling

When a handler throws, Dune (`src/jobs/scheduler.ts`):
1. Logs `jobs.handler_failed`
2. Records `status: "errored"` and `lastError` in the persisted state file
3. Continues scheduling future runs — **no retry**

A job whose state is `running` is skipped (`jobs.already_running`), also across processes sharing the state. If the process dies in the middle of a run, the state expires once that run's timeout plus one minute has passed since `lastRun`: the next trigger after that logs `jobs.stale_run_recovered` and runs the job. Occurrences skipped before then are not made up.

The next scheduled run is the natural retry for transient failures. For jobs that must not miss an execution or must retry on failure, use the escape hatch.

Handle expected errors explicitly in the handler rather than letting them propagate:

```ts
export default async function handler(ctx: JobContext) {
  try {
    await sendDigest(ctx);
  } catch (err) {
    ctx.logger.error("jobs.digest_failed", { error: String(err) });
    // optionally alert — email, webhook, etc.
  }
}
```

---

## Multi-process warning

If the `DUNE_WORKERS` environment variable is greater than 1 and background jobs are defined, Dune emits a startup warning (`jobs.multiprocess`):

Every worker process runs every job, so each execution is duplicated. **The warning does not prevent startup.** It is your signal to either reduce to a single worker or use the escape hatch.

---

## Runtime detection

| Runtime | Scheduler |
|---------|-----------|
| `Deno.cron()` exists (Deno Deploy, or `--unstable-cron`) | `Deno.cron()`, platform-managed, **UTC** |
| Otherwise | A once-a-minute `setTimeout` loop in `JobScheduler`, **local time** |

`JobScheduler.start()` picks automatically. The job file is the same in both, and so is the meaning of a schedule apart from the time zone: Dune rewrites the expression for `Deno.cron()` (`toDenoCron()`), so `1` is Monday, `0` is Sunday and day-of-month plus weekday must both match. An expression that can never match (30 February) logs `jobs.cron_error` there. Jobs with the same name in different sites of a multisite install do not collide. Resolution is whole minutes.

(Before 0.37.2 the scheduler threw when starting on a runtime with `Deno.cron()`, and multisite installs ran no jobs.)

---

## Escape hatch — queue-backed jobs

When you need guaranteed delivery, retry semantics, or queue-triggered execution, Dune doesn't have a built-in answer — the pattern is to replace/supplement the scheduler with BullMQ + Redis yourself:

- Use a Dune plugin hook (a real, fired one — e.g. `onPageCreate`/`onPageUpdate`, not an invented one; check `dune-plugin-authoring`'s live/dead hook list) to **enqueue** jobs into a BullMQ queue
- Run a **separate worker process** that pulls from the queue and executes handlers
- `@dune/core/email` and `@dune/core/db` remain available in that worker via direct import — construct your own `EmailClient`/db adapter there, same as anywhere outside a job/hook context

This is a DIY pattern, not something Dune ships or documents end-to-end — nothing here is verified against source because there's no source to verify; use your own judgment on the BullMQ/Redis side.

---

## Gotchas

**No `jobs:` list means no jobs.** Auto-discovery is gone because anyone who could write to `jobs/` could run code on the server. Listed job files run with the server's full permissions, so protect them accordingly.

**A job that never fires:** check that it is on the `jobs:` list, exports `schedule`, and that the site runs under `dune serve`.

**One job per file.** The job name comes from the filename stem. Exporting multiple schedules from one file is not supported — create separate files.

**`ctx.content` has no `.find()`.** It's the full `DuneEngine` — use `ctx.content.pages` (array) directly, or `ctx.content.loadPage(sourcePath)` for a single full `Page`. If you want something closer to a query API — `.search()`, `.taxonomy()`, filtered/ordered `.pages({...})` — use `ctx.contentApi` instead, not a method that doesn't exist on the raw engine.

**There is no `ctx.db`, ever, on any job.** Same fabricated-elsewhere claim as plugin hooks — import `@dune/core/db` yourself if you need it.

**A default 10-minute timeout applies to every job.** `JobDefinition.timeoutMs` overrides it per job; `JobScheduler`'s `defaultTimeoutMs` constructor option overrides the default globally. A run that exceeds it is treated as an error — `JobState.status` becomes `"errored"` and the job is unblocked for its next scheduled run, rather than staying stuck at `"running"` forever (which used to silently disable every future run of that job until process restart — the actual worst consequence of there being no ceiling at all).

The timeout only bounds the *scheduler's own wait* — it doesn't truly cancel a handler that ignores it. `ctx.signal` (`AbortSignal`) is aborted when the timeout fires; pass it to `fetch()` for real cancellation:

```ts
const result = await fetch(url, { signal: ctx.signal });
```

Set a shorter or longer `timeoutMs` per job when 10 minutes isn't the right ceiling:

```ts
export const timeoutMs = 30_000; // 30 seconds for a job that should always be fast

export default async function handler(ctx: JobContext) {
  await fetch("https://api.example.com/sync", { signal: ctx.signal });
}
```

**No retry on error.** Errors are logged and the job waits for its next scheduled run. If your job sends an email or charges a card and fails halfway through, you need idempotency logic in the handler — not retry configuration.

**Day-of-month and weekday are combined with AND**, unlike standard cron. See "Cron expression format".

**Multi-process duplicates are silent after the one startup warning** (which depends on `DUNE_WORKERS` being set). Each process runs each job independently with no coordination. Verify your worker count before deploying jobs to production — don't rely on remembering the warning.
