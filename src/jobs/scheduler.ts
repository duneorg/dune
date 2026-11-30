import { matchesCron, nextRunAfter, toDenoCron } from "./cron.ts";
import type { JobContext, JobDefinition, JobRunResult, JobState } from "./types.ts";
import type { StorageAdapter } from "../storage/types.ts";
import { logger } from "../core/logger.ts";

const TICK_INTERVAL_MS = 60_000; // 1 minute

/** Default per-job timeout when JobDefinition.timeoutMs is unset. */
export const DEFAULT_JOB_TIMEOUT_MS = 10 * 60_000; // 10 minutes

/**
 * How long past its timeout a run may still read "running": covers the final
 * state write and clock differences between hosts sharing the state.
 */
const STALE_GRACE_MS = 60_000;

export interface JobSchedulerConfig {
  definitions: JobDefinition[];
  /**
   * Base context shared by every job run. `signal` is intentionally
   * excluded here — JobScheduler builds a fresh AbortSignal per execution,
   * scoped to that run's own timeout.
   */
  context: Omit<JobContext, "signal">;
  /** Directory for persisting per-job state JSON files. */
  stateDir: string;
  storage: StorageAdapter;
  /** Default per-job timeout in ms, overridable per job via JobDefinition.timeoutMs. Default: DEFAULT_JOB_TIMEOUT_MS (10 minutes). */
  defaultTimeoutMs?: number;
  /**
   * Tells apart schedulers sharing one process (the site id under multisite).
   * `Deno.cron()` names must be unique per process.
   */
  namespace?: string;
}

type DenoCron = (
  name: string,
  schedule: string,
  options: { signal?: AbortSignal },
  handler: () => Promise<void>,
) => Promise<void>;

const CRON_NAME_MAX = 64;

/**
 * The `Deno.cron()` name of a job: `dune <job>`, or `dune <namespace> <job>`.
 * Only letters, digits, whitespace, hyphens and underscores are accepted, up to
 * 64 characters. When a part has to be altered or shortened to fit, a hash of
 * the original is appended so that different jobs keep different names.
 */
function cronName(job: string, namespace?: string): string {
  const parts = namespace === undefined ? [job] : [namespace, job];
  const safe = parts.map((p) => p.replace(/[^A-Za-z0-9_-]/g, "-"));
  const name = ["dune", ...safe].join(" ");
  if (name.length <= CRON_NAME_MAX && safe.every((p, i) => p === parts[i])) return name;

  // FNV-1a: stable across restarts and deployments.
  let hash = 0x811c9dc5;
  for (const char of JSON.stringify(parts)) {
    hash = Math.imul(hash ^ char.codePointAt(0)!, 0x01000193) >>> 0;
  }
  const suffix = ` ${hash.toString(16).padStart(8, "0")}`;
  return name.slice(0, CRON_NAME_MAX - suffix.length) + suffix;
}

/**
 * JobScheduler — minute-tick interval scheduler for background jobs.
 *
 * Fires registered jobs when the current wall-clock minute matches their
 * cron expression. State (lastRun, status, lastError) is persisted to
 * {stateDir}/{name}.json via the StorageAdapter.
 *
 * Error behaviour: log + persist lastError + continue scheduling. No retry.
 * A run exceeding its timeout (JobDefinition.timeoutMs, default
 * DEFAULT_JOB_TIMEOUT_MS) is treated the same way — status becomes
 * "errored" rather than staying stuck at "running" forever, which
 * previously blocked every future scheduled run of that job until process
 * restart. ctx.signal is aborted on timeout for handlers that cooperate
 * (e.g. pass it to fetch()); JS has no true cancellation otherwise.
 * A "running" state also expires: if the process dies mid-run, the next
 * trigger after the run's timeout plus a minute of grace starts the job again.
 * Until then it is skipped, as another process may be running it.
 * Multi-process warning: emitted at startup when workers > 1.
 */
export class JobScheduler {
  private readonly definitions: Map<string, JobDefinition>;
  private readonly context: Omit<JobContext, "signal">;
  private readonly stateDir: string;
  private readonly storage: StorageAdapter;
  private readonly defaultTimeoutMs: number;
  private readonly namespace: string | undefined;
  private tickTimer: ReturnType<typeof setTimeout> | null = null;
  private stopped = false;

  constructor(config: JobSchedulerConfig) {
    this.definitions = new Map(config.definitions.map((d) => [d.name, d]));
    this.context = config.context;
    this.stateDir = config.stateDir;
    this.storage = config.storage;
    this.defaultTimeoutMs = config.defaultTimeoutMs ?? DEFAULT_JOB_TIMEOUT_MS;
    this.namespace = config.namespace;
  }

  /** Start the scheduler. Uses Deno.cron() on Deno Deploy, interval-based elsewhere. */
  start(): void {
    if (this.stopped) return;
    if (typeof (Deno as { cron?: unknown }).cron === "function") {
      this.startDenoNative();
    } else {
      this.scheduleTick();
    }
  }

  /** Stop the scheduler cleanly. In-progress handlers are not interrupted. */
  stop(): void {
    this.stopped = true;
    if (this.tickTimer !== null) {
      clearTimeout(this.tickTimer);
      this.tickTimer = null;
    }
    if (this._cronAbort) {
      this._cronAbort.abort();
      this._cronAbort = null;
    }
  }

  private _cronAbort: AbortController | null = null;

  /**
   * Use Deno.cron() on runtimes where it is available (Deno Deploy).
   * Deno.cron() manages its own scheduling at the platform level — no interval timer needed.
   * Each job gets its own named cron entry; they all share the same AbortController for shutdown.
   * Deno.cron() evaluates schedules in UTC.
   */
  private startDenoNative(): void {
    const ac = new AbortController();
    this._cronAbort = ac;
    const denoCron = (Deno as unknown as { cron: DenoCron }).cron;

    for (const def of this.definitions.values()) {
      const fail = (err: unknown) => {
        if (!this.stopped) {
          this.context.logger.error("jobs.cron_error", {
            job: def.name,
            error: err instanceof Error ? err.message : String(err),
          });
        }
      };
      const cron = toDenoCron(def.schedule);
      if (!cron) {
        fail(new Error(`Invalid cron schedule: "${def.schedule}"`));
        continue;
      }
      // Deno.cron() throws synchronously on a bad or duplicate name. One job
      // failing to register must not stop the others, or the server.
      try {
        denoCron(
          cronName(def.name, this.namespace),
          cron.schedule,
          { signal: ac.signal },
          async () => {
            if (cron.weekdays && !cron.weekdays.has(new Date().getUTCDay())) return;
            await this.executeJob(def);
          },
        ).catch(fail);
      } catch (err) {
        fail(err);
      }
    }
  }

  /** Manually trigger a job by name regardless of schedule. */
  async run(name: string): Promise<void> {
    await this.runWithResult(name);
  }

  /**
   * Like {@link run}, but resolves with how the run ended. Rejects only for an
   * unknown name; a failed or skipped run is reported in the result.
   */
  async runWithResult(name: string): Promise<JobRunResult> {
    const def = this.definitions.get(name);
    if (!def) throw new Error(`Unknown job: "${name}"`);
    return await this.executeJob(def);
  }

  /** Get the current state for all registered jobs. */
  async listStatus(): Promise<JobState[]> {
    const states: JobState[] = [];
    for (const def of this.definitions.values()) {
      states.push(await this.readState(def));
    }
    return states.sort((a, b) => a.name.localeCompare(b.name));
  }

  /** Get the current state for a single job. */
  async getStatus(name: string): Promise<JobState | null> {
    const def = this.definitions.get(name);
    if (!def) return null;
    return this.readState(def);
  }

  get jobNames(): string[] {
    return [...this.definitions.keys()].sort();
  }

  // ── Private ────────────────────────────────────────────────────────────────

  private scheduleTick(): void {
    if (this.stopped) return;

    // Align to the top of the next minute for accuracy, with a small 1s buffer
    // to avoid missing the minute boundary due to timer drift.
    const now = Date.now();
    const msUntilNextMinute = TICK_INTERVAL_MS - (now % TICK_INTERVAL_MS) + 1000;
    const delay = Math.min(msUntilNextMinute, TICK_INTERVAL_MS);

    this.tickTimer = setTimeout(async () => {
      if (this.stopped) return;
      await this.tick();
      this.scheduleTick();
    }, delay);
  }

  private async tick(): Promise<void> {
    const now = new Date();
    for (const def of this.definitions.values()) {
      if (matchesCron(def.schedule, now)) {
        // Fire in background — do not await so one slow job doesn't block others
        this.executeJob(def).catch((err) => {
          this.context.logger.error("jobs.unhandled_error", {
            job: def.name,
            error: err instanceof Error ? err.message : String(err),
          });
        });
      }
    }
  }

  private async executeJob(def: JobDefinition): Promise<JobRunResult> {
    const state = await this.readState(def);
    const timeoutMs = def.timeoutMs ?? this.defaultTimeoutMs;
    if (state.status === "running") {
      // The deadline of that run, which may have had another timeout than ours.
      const startedAt = state.lastRun ?? 0;
      const staleAt = startedAt + (state.timeoutMs ?? timeoutMs) + STALE_GRACE_MS;
      if (Date.now() < staleAt) {
        this.context.logger.warn("jobs.already_running", { job: def.name });
        return { status: "skipped", startedAt, staleAt };
      }
      this.context.logger.warn("jobs.stale_run_recovered", {
        job: def.name,
        lastRun: state.lastRun,
      });
    }

    const startedAt = Date.now();
    await this.writeState(def, {
      ...state,
      status: "running",
      lastRun: startedAt,
      timeoutMs,
    });

    const controller = new AbortController();
    const jobContext: JobContext = { ...this.context, signal: controller.signal };
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(new Error(`Job "${def.name}" timed out after ${timeoutMs}ms`));
      }, timeoutMs);
    });

    try {
      await Promise.race([def.handler(jobContext), timeout]);
      clearTimeout(timer);
      const next = nextRunAfter(def.schedule, new Date());
      await this.writeState(def, {
        name: def.name,
        lastRun: startedAt,
        nextRun: next?.getTime() ?? null,
        status: "idle",
        lastError: null,
      });
      return { status: "completed" };
    } catch (err) {
      clearTimeout(timer);
      const msg = err instanceof Error ? err.message : String(err);
      const next = nextRunAfter(def.schedule, new Date());
      await this.writeState(def, {
        name: def.name,
        lastRun: startedAt,
        nextRun: next?.getTime() ?? null,
        status: "errored",
        lastError: msg,
      });
      this.context.logger.error("jobs.handler_failed", { job: def.name, error: msg });
      return { status: "failed", error: msg };
    }
  }

  private statePath(name: string): string {
    return `${this.stateDir}/${name}.json`;
  }

  private async readState(def: JobDefinition): Promise<JobState> {
    try {
      if (await this.storage.exists(this.statePath(def.name))) {
        const raw = await this.storage.read(this.statePath(def.name));
        return JSON.parse(new TextDecoder().decode(raw)) as JobState;
      }
    } catch { /* fall through */ }
    // No persisted state yet — compute nextRun from schedule
    const next = nextRunAfter(def.schedule, new Date());
    return {
      name: def.name,
      lastRun: null,
      nextRun: next?.getTime() ?? null,
      status: "idle",
      lastError: null,
    };
  }

  private async writeState(def: JobDefinition, state: JobState): Promise<void> {
    try {
      await this.storage.write(
        this.statePath(def.name),
        new TextEncoder().encode(JSON.stringify(state, null, 2)),
      );
    } catch (err) {
      this.context.logger.warn("jobs.state_persist_failed", {
        job: def.name,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
}

/**
 * Emit a startup warning when workers > 1 and jobs are defined.
 * Every process runs every job — duplicate execution is silent without this.
 */
export function warnIfMultiprocess(jobCount: number, workers: number): void {
  if (jobCount > 0 && workers > 1) {
    logger.warn("jobs.multiprocess", {
      jobCount,
      workers,
      reason: "Background jobs are defined but workers > 1. Every worker process will run " +
        "every job — this causes duplicate execution. Use a single worker process or " +
        "move to a queue-backed job runner (see docs/deployment/jobs).",
    });
  }
}
