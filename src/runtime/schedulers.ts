/**
 * The schedulers of a serving site: cron jobs declared in `site.jobs`, and the
 * polling loop for scheduled publish / unpublish / archive actions.
 *
 * Only a long-running server starts them (`dune serve`, for one site or for
 * each site of a multisite install). `mount()` also runs during one-shot
 * commands (`dune build`), where a live timer would be wrong.
 *
 * @module
 */

import type { BootstrapResult } from "./bootstrap.ts";
import { JobScheduler, scanJobs, warnIfMultiprocess } from "../jobs/mod.ts";
import { createEmailClient, createEmailProvider } from "../email/mod.ts";
import { resolveRuntimeDir } from "../forms/config.ts";
import { startScheduledActions } from "../cli/serve-utils.ts";
import { logger } from "../core/logger.ts";

/** A site's schedulers, between {@link prepareSchedulers} and shutdown. */
export interface SiteSchedulers {
  /** How many jobs are scheduled. */
  jobCount: number;
  /**
   * Call once the site's app exists: hands plugins the job scheduler and starts
   * running due scheduled actions (the `scheduler.executor` capability is only
   * resolved by then).
   */
  mounted(): void;
  /** Stop all timers. */
  stop(): void;
}

/**
 * Load and start a site's declared jobs. Call before `createDuneApp()`, so that
 * hooks fired while mounting can already run a job. Multisite passes `siteId`
 * to keep the sites' jobs apart.
 */
export async function prepareSchedulers(
  ctx: BootstrapResult,
  root: string,
  siteId?: string,
): Promise<SiteSchedulers> {
  const { engine, config, storage } = ctx;

  // Pass config.site.jobs so only explicitly declared files are loaded.
  // When the key is absent no job runs (and scanJobs warns if jobs/ has files).
  const declaredJobs = (config.site as { jobs?: string[] }).jobs;
  const jobDefs = await scanJobs(root, declaredJobs);
  warnIfMultiprocess(jobDefs.length, Number(Deno.env.get("DUNE_WORKERS") ?? "1"));

  const emailCfg = (config as { site?: { email?: Record<string, unknown> } }).site?.email ?? {};
  const emailProvider = createEmailProvider(emailCfg as Parameters<typeof createEmailProvider>[0]);
  const emailFrom = (emailCfg as { from?: string }).from ??
    `noreply@${new URL(config.site.url).hostname}`;

  const jobScheduler = new JobScheduler({
    definitions: jobDefs,
    context: {
      content: engine,
      contentApi: ctx.contentApi,
      config,
      storage,
      logger: {
        info: (event: string, data?: Record<string, unknown>) => logger.info(event, data),
        warn: (event: string, data?: Record<string, unknown>) => logger.warn(event, data),
        error: (event: string, data?: Record<string, unknown>) => logger.error(event, data),
      },
      email: createEmailClient({ provider: emailProvider, from: emailFrom, storage }),
    },
    stateDir: `${resolveRuntimeDir(config)}/jobs`,
    storage,
    namespace: siteId,
  });

  if (jobDefs.length > 0) {
    jobScheduler.start();
    // Wire ctx.jobs into hook context so plugins can trigger jobs from hooks
    ctx.hooks.setJobContext({ run: (name) => jobScheduler.run(name) });
  }

  return {
    jobCount: jobDefs.length,
    mounted() {
      // Plugins that show job status read this lazily from the bootstrap result.
      if (jobDefs.length > 0) ctx.jobScheduler = jobScheduler;
      // Core owns the Scheduler (schedule/cancel/list); the plugin providing
      // `scheduler.executor` supplies the code that runs a due action.
      startScheduledActions(ctx);
    },
    stop() {
      jobScheduler.stop();
      ctx.pluginServices.engines.scheduler.stop();
    },
  };
}
