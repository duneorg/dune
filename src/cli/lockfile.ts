/**
 * `dune lockfile:check` / `dune lockfile:sync`
 *
 * Problem this solves: a Dune site's `deno.lock` only gets entries for a
 * plugin's dependencies (server-side imports, and — via the separate
 * `client-bundles.ts` bundling subprocess — browser-side npm packages like
 * TipTap) the first time the server actually starts after that plugin (or a
 * version bump that changes its deps) is installed. Until then, the running
 * `serve` task resolves them itself, on an unfrozen lockfile, which is what
 * silently dirties `deno.lock` on a server's working tree.
 *
 * `sync` does that same resolution work ahead of time, safely:
 *   - it never touches an already-pinned entry's resolved value, only adds
 *     what is genuinely missing for the current plugin/import set: whole
 *     entries, or dependency references absent from a pinned entry's list
 *   - an entry that *would* resolve to something different (e.g. the
 *     registry now serves a newer version for an already-locked semver
 *     range) is left exactly as committed, unless explicitly named via
 *     `--upgrade <specifier>`
 *
 * `check` runs the same comparison read-only and exits non-zero if anything
 * is missing — suitable as a pre-restart gate (see ExecStartPre= in systemd
 * unit files) so a `--frozen` `serve` task never gets a chance to fail.
 */

import { dirname, join, relative, resolve, SEPARATOR } from "@std/path";
import { buildMergedConfig } from "./merge-config.ts";
import { parseUserYaml } from "../security/safe-yaml.ts";

// ── Startup staleness hint ────────────────────────────────────────────────────

/** True if `spec` is a registry specifier that gets its own deno.lock entry. */
function isRegistrySpecifier(spec: unknown): spec is string {
  return typeof spec === "string" && (spec.startsWith("jsr:") || spec.startsWith("npm:"));
}

/**
 * Registry and package name of a specifier, without version range or subpath:
 * `npm:preact@^10/hooks` → `npm:preact`. Matching is done at this level, not
 * on the exact string, because lockfile keys store Deno's canonical form of
 * the requested range (`jsr:@dune/core@^0.28` is stored as
 * `jsr:@dune/core@0.28`) and subpaths share their package's entry.
 */
function packageName(spec: string): string | null {
  const match = /^(jsr|npm):\/?((?:@[^/]+\/)?[^@/]+)/.exec(spec);
  return match ? `${match[1]}:${match[2]}` : null;
}

/**
 * Every registry specifier (`jsr:`/`npm:`) this site's startup actually
 * depends on: `deno.json`'s own import map, plus `config/site.yaml`'s
 * `plugins:`/`themes:` lists — those entries are dynamically imported by
 * their literal `src` string (see `plugins/loader.ts`), not through the
 * import map, so they need checking separately. Local (`./...`) and
 * `https:` sources are skipped — neither gets a `deno.lock` "specifiers"
 * entry the way a registry package does.
 *
 * Reads only `config/site.yaml` itself, not `config/env/<env>/site.yaml`
 * overrides or `config.ts` — this is a fast, best-effort startup hint, not
 * the authoritative dependency graph (`dune lockfile:check` resolves that
 * properly, subprocesses and all).
 *
 * The two sources are returned apart: an import-map entry may legitimately
 * go unresolved (nothing imports it), a configured plugin or theme may not.
 */
async function collectRegistrySpecifiers(
  absRoot: string,
): Promise<{ imports: string[]; configured: string[] }> {
  const importSpecifiers: string[] = [];
  const configured: string[] = [];

  try {
    const denoJson = JSON.parse(await Deno.readTextFile(join(absRoot, "deno.json")));
    const imports = denoJson?.imports;
    if (imports && typeof imports === "object") {
      for (const value of Object.values(imports)) {
        if (isRegistrySpecifier(value)) importSpecifiers.push(value);
      }
    }
  } catch {
    // No/unreadable deno.json — nothing to add from it.
  }

  try {
    const siteYamlText = await Deno.readTextFile(join(absRoot, "config", "site.yaml"));
    const siteYaml = parseUserYaml(siteYamlText);
    if (siteYaml && typeof siteYaml === "object") {
      const record = siteYaml as Record<string, unknown>;
      for (const listKey of ["plugins", "themes"] as const) {
        const list = record[listKey];
        if (!Array.isArray(list)) continue;
        for (const entry of list) {
          const src = entry && typeof entry === "object"
            ? (entry as Record<string, unknown>).src
            : undefined;
          if (isRegistrySpecifier(src)) configured.push(src);
        }
      }
    }
  } catch {
    // No/unreadable config/site.yaml — nothing to add from it.
  }

  return { imports: importSpecifiers, configured };
}

/**
 * Package names the lockfile records as declared by this site's `deno.json`
 * (`workspace.dependencies`, or the member's own list inside a workspace).
 * Deno writes these from the config whether or not anything imports them.
 */
function declaredPackages(
  lock: Record<string, unknown>,
  lockfileDir: string,
  absRoot: string,
): Set<string> {
  type Member = { dependencies?: string[] };
  const workspace = lock.workspace as
    | (Member & { members?: Record<string, Member> })
    | undefined;
  const memberPath = relative(lockfileDir, absRoot).replaceAll(SEPARATOR, "/");
  const member = memberPath ? workspace?.members?.[memberPath] : workspace;
  return new Set((member?.dependencies ?? []).map((spec) => packageName(spec) ?? spec));
}

/**
 * Fast check: does deno.lock look complete for the current site?
 *
 * Every plugin/theme pinned in `config/site.yaml` must have an entry in the
 * lockfile's specifiers section. So must every registry (`jsr:`/`npm:`) entry
 * of `deno.json`'s import map, unless the lockfile already lists it as a
 * declared dependency: Deno has then seen the import and nothing needed it, so
 * `dune lockfile:sync` would not add an entry either. Matching is at the
 * package level (see `packageName`). Whether the locked range actually
 * satisfies the import is the runtime `--frozen` check's job; this is only the
 * friendlier pre-flight hint.
 *
 * No subprocesses. Returns true if the lockfile looks stale, false if it
 * looks complete or if any file is unreadable (advisory — errors are
 * silenced).
 */
export async function checkLockfileStaleness(root: string): Promise<boolean> {
  try {
    const absRoot = resolve(root);
    const { imports, configured } = await collectRegistrySpecifiers(absRoot);
    if (imports.length === 0 && configured.length === 0) return false;

    const lockfileDir = await findEffectiveLockfileDir(absRoot);
    const lockText = await Deno.readTextFile(join(lockfileDir, "deno.lock"));
    const lock = JSON.parse(lockText) as Record<string, unknown>;
    const specifiers = lock.specifiers as Record<string, string> | undefined;
    if (!specifiers) return true;

    const locked = new Set(Object.keys(specifiers).map(packageName));
    const declared = declaredPackages(lock, lockfileDir, absRoot);
    const isLocked = (spec: string) => locked.has(packageName(spec));

    return !configured.every(isLocked) ||
      !imports.every((spec) => isLocked(spec) || declared.has(packageName(spec) ?? spec));
  } catch {
    return false;
  }
}

// ── Lockfile diff/merge (pure — no I/O, fully unit-testable) ─────────────────

/** Per-section (specifiers/jsr/npm/remote) diff of one merge pass. */
export interface SectionDiff {
  /** Keys present only in the fresh resolve — safe, always applied. */
  added: string[];
  /**
   * `jsr`/`npm` keys whose only difference is a completed dependency list —
   * safe, always applied. See `onlyCompletesDependencies`.
   */
  extended: string[];
  /** Keys whose value differs and were *not* in `upgradeKeys` — left as committed. */
  blocked: string[];
  /** Keys whose value differs and were explicitly allowed via `upgradeKeys`. */
  upgraded: string[];
}

export interface MergeResult {
  merged: Record<string, unknown>;
  diffs: Record<string, SectionDiff>;
}

/** The lockfile sections that are flat maps keyed by specifier/URL string. */
const MAP_SECTIONS = ["specifiers", "jsr", "npm", "remote"] as const;

/**
 * True when a dependency written bare (`esbuild`, `npm:esbuild`) and the same
 * one written with a version (`esbuild@0.25.7`) name one pin: that version
 * was the only one of the package in the original lockfile. Deno rewrites
 * bare references this way once a second version enters the graph.
 */
function isSamePin(
  bare: string,
  qualified: string,
  section: "jsr" | "npm",
  original: Record<string, unknown>,
): boolean {
  if (!qualified.startsWith(`${bare}@`)) return false;
  // `npm` entries refer to other `npm` keys; `jsr` entries to specifiers.
  const pins = (original[section === "npm" ? "npm" : "specifiers"] ?? {}) as object;
  const candidates = Object.keys(pins).filter((key) => key.startsWith(`${bare}@`));
  return candidates.length === 1 && candidates[0] === qualified;
}

/**
 * True when `resolved` is the same `jsr`/`npm` entry as `original` with a
 * dependency list that loses nothing: every original dependency is still
 * there, possibly now version-qualified (see `isSamePin`). Only `jsr` entries
 * may also list *more* dependencies.
 *
 * Deno records a JSR package's dependencies per imported module graph, not
 * per published version. A server that has only loaded a plugin's
 * server-side modules therefore writes a shorter list than one that also
 * covers the plugin's `clientEntries`. The integrity hash pins the same
 * content either way, so completing the list changes no pin.
 */
function onlyCompletesDependencies(
  section: "jsr" | "npm",
  key: string,
  original: Record<string, unknown>,
  resolved: Record<string, unknown>,
): boolean {
  type Entry = { dependencies?: string[] };
  const { dependencies: before = [], ...origRest } =
    (original[section] as Record<string, Entry>)[key];
  const { dependencies: after = [], ...resolvedRest } =
    (resolved[section] as Record<string, Entry>)[key];
  if (JSON.stringify(origRest) !== JSON.stringify(resolvedRest)) return false;
  if (section === "npm" && before.length !== after.length) return false;
  return before.every((dep) =>
    after.includes(dep) || after.some((next) => isSamePin(dep, next, section, original))
  );
}

/**
 * Merge a freshly-resolved lockfile into the original, additively.
 *
 * - Keys only in `resolved` (genuinely new) are added.
 * - Keys only in `original` (no longer referenced) are kept as-is — pruning
 *   orphaned entries is a separate, riskier operation and out of scope here.
 * - Keys in both with the same value are untouched.
 * - A `jsr`/`npm` entry whose dependency list loses nothing takes
 *   `resolved`'s value (see `onlyCompletesDependencies`).
 * - Keys in both with otherwise *different* values are reverted to `original`'s value
 *   unless the key is in `upgradeKeys`, in which case `resolved`'s value wins.
 * - `workspace` is taken wholesale from `resolved` — it's a direct,
 *   deterministic reflection of the project's current `deno.json` imports,
 *   not a "which concrete version was picked" decision with drift risk.
 * - `version` is kept from `original` when present.
 */
export function mergeLockfiles(
  original: Record<string, unknown> | null,
  resolved: Record<string, unknown>,
  upgradeKeys: ReadonlySet<string>,
): MergeResult {
  const merged: Record<string, unknown> = { ...resolved };
  const diffs: Record<string, SectionDiff> = {};

  if (original && typeof original.version === "string") {
    merged.version = original.version;
  }

  for (const section of MAP_SECTIONS) {
    const origSection = (original?.[section] as Record<string, unknown> | undefined) ?? {};
    const resolvedSection = (resolved[section] as Record<string, unknown> | undefined) ?? {};
    const mergedSection: Record<string, unknown> = {};
    const added: string[] = [];
    const extended: string[] = [];
    const blocked: string[] = [];
    const upgraded: string[] = [];

    const allKeys = new Set([...Object.keys(origSection), ...Object.keys(resolvedSection)]);
    for (const key of allKeys) {
      const inOrig = key in origSection;
      const inResolved = key in resolvedSection;

      if (inOrig && !inResolved) {
        mergedSection[key] = origSection[key];
      } else if (!inOrig && inResolved) {
        mergedSection[key] = resolvedSection[key];
        added.push(key);
      } else {
        const sameValue = JSON.stringify(origSection[key]) === JSON.stringify(resolvedSection[key]);
        if (sameValue) {
          mergedSection[key] = origSection[key];
        } else if (upgradeKeys.has(key)) {
          mergedSection[key] = resolvedSection[key];
          upgraded.push(key);
        } else if (
          (section === "jsr" || section === "npm") &&
          onlyCompletesDependencies(section, key, original!, resolved)
        ) {
          mergedSection[key] = resolvedSection[key];
          extended.push(key);
        } else {
          mergedSection[key] = origSection[key];
          blocked.push(key);
        }
      }
    }

    if (Object.keys(mergedSection).length > 0) {
      merged[section] = mergedSection;
    } else {
      delete merged[section];
    }
    diffs[section] = {
      added: added.sort(),
      extended: extended.sort(),
      blocked: blocked.sort(),
      upgraded: upgraded.sort(),
    };
  }

  if (resolved.workspace !== undefined) {
    merged.workspace = resolved.workspace;
  } else if (original?.workspace !== undefined) {
    merged.workspace = original.workspace;
  }

  return { merged, diffs };
}

// ── Workspace-root / lockfile-path discovery ──────────────────────────────────

/**
 * Find the directory whose `deno.lock` actually governs `root` — the
 * nearest ancestor (including `root` itself) whose `deno.json` declares a
 * `"workspace"`. Falls back to `root` when no workspace is found, matching
 * Deno's own resolution for a standalone (non-workspace) project.
 */
export async function findEffectiveLockfileDir(root: string): Promise<string> {
  let dir = resolve(root);
  for (let i = 0; i < 8; i++) {
    try {
      const raw = await Deno.readTextFile(join(dir, "deno.json"));
      const parsed = JSON.parse(raw);
      if (parsed.workspace) return dir;
    } catch {
      // No config here, or unreadable — keep walking up.
    }
    const parent = dirname(dir);
    if (parent === dir) break; // reached filesystem root
    dir = parent;
  }
  return resolve(root);
}

// ── Subprocess orchestration ───────────────────────────────────────────────────

interface DiscoveryResult {
  pluginSpecifiers: string[];
  clientEntrySpecifiers: string[];
}

/**
 * The site's own `@dune/core` import, plus `/cli` — e.g.
 * `jsr:@dune/core@0.21.6/cli`.
 *
 * Plugin discovery alone only traces whatever `loadPlugins` and the site's
 * *configured* plugins statically import — a narrow slice of dune-core
 * (storage/config/hooks/plugin-loader). It never touches the db drivers,
 * email, image-processing, etc. that `cli-impl.ts` imports up front for
 * every command, `serve` included. A lockfile entry for `@dune/core`
 * built only from that narrow trace is individually well-formed but
 * incomplete: `--frozen serve` next exercises the rest of that module
 * graph and fails. Caching the CLI entrypoint itself records dune-core's
 * actual full dependency manifest for this version, independent of which
 * plugins happen to be configured.
 *
 * This is *sufficient*, not just necessary: dune-core's config-gated
 * runtime branches (the multisite manager, DB adapters, the mailer, image
 * processing, etc.) are reached via *literal-string* dynamic `import()`,
 * which Deno's module-graph builder follows statically — so caching
 * `<core>/cli` captures them regardless of a given site's config. The only
 * dynamic imports Deno can't follow are *variable*-argument ones
 * (`import(fileUrl)` in the config loader, `import(importUrl)` in the
 * plugin loader), and those resolve to site-local files (the site's own
 * config.ts / plugin entry points) — i.e. the site's dependency surface,
 * which plugin discovery already handles by actually loading it, not
 * dune-core's. (Verified 2026-06-16 via `deno info --json` on the CLI
 * entrypoint.) A future *variable* `import()` of an *external* package in
 * dune-core would be the one thing this misses — worth a CI lint.
 */
export async function resolveCoreCliSpecifier(siteDenoJson: string): Promise<string | null> {
  try {
    const parsed = JSON.parse(await Deno.readTextFile(siteDenoJson));
    const core = parsed?.imports?.["@dune/core"];
    return typeof core === "string" ? `${core}/cli` : null;
  } catch {
    return null;
  }
}

/**
 * The --config= the discovery/caching subprocesses should run with.
 *
 * On a JSR install the helper resolves to a jsr: URL whose bare imports come
 * from JSR package metadata, so the site's own deno.json is enough. From a
 * local checkout the helper is a file:// module inside the dune source tree,
 * and its bare specifiers (@std/path, …) exist only in dune's own import map
 * — spawned with just the site's config, the helper can't even load. Mirror
 * cli.ts's resolveConfig: merge dune's config under the site's (site wins)
 * into a temp config and use that instead.
 *
 * Side effect, accepted: under the merged config the helper's own dune-source
 * dependency graph resolves against dune's local import map, so entries for
 * dune's pins (e.g. jsr:@std/path@^1.1.4) can be added to the site's lockfile
 * even when the published @dune/core keys them slightly differently. That's
 * additive-only, tolerated by Deno, and only happens in the
 * maintainer-running-from-source scenario.
 *
 * Caller must remove `tempDir` (when present) after the subprocesses finish.
 */
async function prepareSubprocessConfig(
  siteDenoJson: string,
): Promise<{ configPath: string; tempDir?: string }> {
  const helperUrl = import.meta.resolve("./lockfile-resolve-helper.ts");
  if (!helperUrl.startsWith("file://")) {
    return { configPath: siteDenoJson };
  }
  try {
    const duneConfigPath = new URL("../../deno.json", import.meta.url).pathname;
    if (await Deno.realPath(duneConfigPath) === await Deno.realPath(siteDenoJson)) {
      return { configPath: siteDenoJson }; // running against the dune repo itself
    }
    const merged = await buildMergedConfig(duneConfigPath, siteDenoJson);
    const tempDir = await Deno.makeTempDir({ prefix: "dune-lockfile-config-" });
    const configPath = join(tempDir, "deno.json");
    await Deno.writeTextFile(configPath, JSON.stringify(merged, null, 2));
    return { configPath, tempDir };
  } catch {
    // Unreadable/non-JSON config on either side — fall back to the site's,
    // which reproduces the old behavior (and its error message) at worst.
    return { configPath: siteDenoJson };
  }
}

async function runDiscovery(
  configPath: string,
  scratchLockPath: string,
  root: string,
  opts: { frozen?: boolean } = {},
): Promise<DiscoveryResult> {
  const helperUrl = import.meta.resolve("./lockfile-resolve-helper.ts");
  const cmd = new Deno.Command(Deno.execPath(), {
    args: [
      "run",
      "-A",
      `--config=${configPath}`,
      `--lock=${scratchLockPath}`,
      ...(opts.frozen ? ["--frozen"] : []),
      helperUrl,
      root,
    ],
    stdout: "piped",
    stderr: "piped",
  });
  const { code, stdout, stderr } = await cmd.output();
  if (code !== 0) {
    throw new Error(`Plugin discovery failed:\n${new TextDecoder().decode(stderr).trim()}`);
  }
  const text = new TextDecoder().decode(stdout).trim();
  // Tolerate any stray console output a plugin's own top-level code might
  // produce during loading — our JSON line is always the last one printed.
  const lastLine = text.split("\n").pop() ?? "{}";
  return JSON.parse(lastLine);
}

async function runCacheForSpecifiers(
  configPath: string,
  scratchLockPath: string,
  specifiers: string[],
  opts: { frozen?: boolean } = {},
): Promise<void> {
  if (specifiers.length === 0) return;
  const cmd = new Deno.Command(Deno.execPath(), {
    args: [
      "cache",
      `--config=${configPath}`,
      `--lock=${scratchLockPath}`,
      ...(opts.frozen ? ["--frozen"] : []),
      ...specifiers,
    ],
    stdout: "null",
    stderr: "piped",
  });
  const { code, stderr } = await cmd.output();
  if (code !== 0) {
    throw new Error(`Dependency caching failed:\n${new TextDecoder().decode(stderr).trim()}`);
  }
}

/**
 * Verify a merged lockfile is internally self-consistent before it's ever
 * written to disk.
 *
 * The additive-only merge can, in one specific case, produce a lockfile
 * that's individually well-formed JSON but fails Deno's own `--frozen`
 * check: if the newly-added entries introduce a *second*, different semver
 * range for a package that some other already-pinned entry references via
 * a bare (unqualified) specifier, that bare reference becomes ambiguous —
 * Deno requires it to be disambiguated. Reverting "changed" values by
 * default (the whole point of additive-only merging) would incorrectly
 * revert that disambiguation too, since from a pure diff perspective it
 * looks like an ordinary modification to an existing entry.
 *
 * Re-running discovery and caching with `--frozen` against the merged
 * result catches this: if it fails, the merge is incomplete and must not
 * be written as-is.
 */
async function checkFrozenConsistent(
  configPath: string,
  merged: Record<string, unknown>,
  root: string,
  pluginSpecifiers: string[],
  clientEntrySpecifiers: string[],
  coreCliSpecifier: string | null,
): Promise<{ consistent: true } | { consistent: false; error: string }> {
  const validationPath = await Deno.makeTempFile({ suffix: ".lock.json" });
  try {
    await Deno.writeTextFile(validationPath, JSON.stringify(merged));
    await runDiscovery(configPath, validationPath, root, { frozen: true });
    await runCacheForSpecifiers(configPath, validationPath, [
      ...pluginSpecifiers,
      ...clientEntrySpecifiers,
      ...(coreCliSpecifier ? [coreCliSpecifier] : []),
    ], { frozen: true });
    return { consistent: true };
  } catch (err) {
    return { consistent: false, error: err instanceof Error ? err.message : String(err) };
  } finally {
    await Deno.remove(validationPath).catch(() => {});
  }
}

/**
 * Build the explanation for an inconsistent merge, tailored to whether
 * there's an obvious remedy (some entries were already blocked — the most
 * common cause is exactly the kind of dependency a `--upgrade` would
 * unblock) or not (genuinely unexpected — likely a gap in the algorithm).
 */
function explainInconsistency(diffs: Record<string, SectionDiff>, rawError?: string): string {
  const blockedEntries = Object.entries(diffs).flatMap(
    ([section, d]) => d.blocked.map((key) => `    = [${section}] ${key}`),
  );
  const rawErrorBlock = rawError ? `\n\nUnderlying error:\n${rawError}` : "";
  if (blockedEntries.length > 0) {
    return (
      `The lockfile can't be safely updated additively — one or more of the entries left ` +
      `unchanged below is required to change for the result to be consistent:\n` +
      blockedEntries.join("\n") +
      `\n\nRerun with --upgrade for one of these (the report above lists their exact keys) to apply it.` +
      rawErrorBlock
    );
  }
  return (
    `The lockfile can't be safely updated additively, and no blocked entries explain why — ` +
    `this likely indicates a gap in the merge algorithm rather than something fixable with ` +
    `--upgrade. Please report it with the project's current deno.lock and deno.json.` +
    rawErrorBlock
  );
}

export interface LockfileSyncStatus {
  lockfilePath: string;
  diffs: Record<string, SectionDiff>;
  /**
   * Whether the merged result actually satisfies `--frozen`. False means
   * the additive-only merge left something inconsistent — see
   * `explainInconsistency` for why, and never write `merged` in that case.
   */
  consistent: boolean;
  /** Raw underlying error from the --frozen validation pass, when `consistent` is false. */
  inconsistencyError?: string;
}

/**
 * Read the lockfile as it currently sits on disk.
 *
 * This is safe to treat as "original" (untainted by this command's own
 * invocation) only because the CLI dispatcher skips its site-config
 * auto-re-exec for `lockfile:check`/`lockfile:sync` — see the comment next
 * to `command !== "lockfile:check"` in `cli-impl.ts`. Without that, just
 * *invoking* `dune` would resolve the running CLI's own module graph
 * against this same file, unfrozen, before a single line here ever runs.
 */
async function readPristineLockfileText(
  lockfilePath: string,
): Promise<string | null> {
  try {
    return await Deno.readTextFile(lockfilePath);
  } catch {
    return null;
  }
}

async function readPristineLockfile(
  lockfilePath: string,
): Promise<Record<string, unknown> | null> {
  const text = await readPristineLockfileText(lockfilePath);
  return text ? JSON.parse(text) : null;
}

/**
 * Compute (but do not write) the merged lockfile for `root`.
 *
 * Resolution happens against a scratch copy of the current lockfile — the
 * real file is never touched until (and unless) a caller writes `merged`.
 * Does not throw on an inconsistent merge — callers decide what to do with
 * `status.consistent` (e.g. `check` just reports it, `sync` refuses to write).
 */
export async function computeLockfileSync(
  root: string,
  upgradeKeys: ReadonlySet<string>,
): Promise<{ status: LockfileSyncStatus; merged: Record<string, unknown> }> {
  const absRoot = resolve(root);
  const lockfileDir = await findEffectiveLockfileDir(absRoot);
  const lockfilePath = join(lockfileDir, "deno.lock");
  const siteDenoJson = join(absRoot, "deno.json");

  const original = await readPristineLockfile(lockfilePath);

  const { configPath, tempDir } = await prepareSubprocessConfig(siteDenoJson);
  const scratchPath = await Deno.makeTempFile({ suffix: ".lock.json" });
  await Deno.remove(scratchPath); // reserve a unique path only; recreate below
  try {
    if (original) {
      await Deno.writeTextFile(scratchPath, JSON.stringify(original));
    }

    const { pluginSpecifiers, clientEntrySpecifiers } = await runDiscovery(
      configPath,
      scratchPath,
      absRoot,
    );
    const coreCliSpecifier = await resolveCoreCliSpecifier(siteDenoJson);
    await runCacheForSpecifiers(configPath, scratchPath, [
      ...pluginSpecifiers,
      ...clientEntrySpecifiers,
      ...(coreCliSpecifier ? [coreCliSpecifier] : []),
    ]);

    const resolved = JSON.parse(await Deno.readTextFile(scratchPath));
    const { merged, diffs } = mergeLockfiles(original, resolved, upgradeKeys);

    const consistency = await checkFrozenConsistent(
      configPath,
      merged,
      absRoot,
      pluginSpecifiers,
      clientEntrySpecifiers,
      coreCliSpecifier,
    );

    return {
      status: {
        lockfilePath,
        diffs,
        consistent: consistency.consistent,
        inconsistencyError: consistency.consistent ? undefined : consistency.error,
      },
      merged,
    };
  } finally {
    await Deno.remove(scratchPath).catch(() => {});
    if (tempDir) {
      await Deno.remove(tempDir, { recursive: true }).catch(() => {});
    }
  }
}

function countAll(diffs: Record<string, SectionDiff>, field: keyof SectionDiff): number {
  return Object.values(diffs).reduce((n, d) => n + d[field].length, 0);
}

function printSectionEntries(
  diffs: Record<string, SectionDiff>,
  field: keyof SectionDiff,
  marker: string,
  note = "",
) {
  for (const [section, diff] of Object.entries(diffs)) {
    for (const key of diff[field]) {
      console.log(`    ${marker} [${section}] ${key}${note}`);
    }
  }
}

// ── Public commands ───────────────────────────────────────────────────────────

export interface LockfileCheckOptions {
  json?: boolean;
}

/**
 * Read-only: exits 1 if the lockfile is missing entries the current
 * plugin/import set needs, OR if sync would be unable to add them safely
 * (an unresolved disambiguation — see `explainInconsistency`). Never
 * throws on an inconsistent result — that's exactly the thing this
 * command exists to report.
 *
 * This command's own code never writes the lockfile. It cannot, however,
 * prevent the *outer* `deno run jsr:@dune/core@X/cli ...` invocation from
 * touching the on-disk file as a side effect of resolving its own module
 * graph at startup — that happens before any of this code runs at all.
 * An earlier version tried to paper over this by restoring the file to
 * its git-committed state afterward, but that's actively dangerous: if
 * the disk file differs from git HEAD because of a *legitimate*
 * uncommitted `sync` run rather than incidental taint, "restoring" it
 * silently destroys that work. There's no way to tell the two cases
 * apart from here, so this command does not touch the file at all.
 */
export async function lockfileCheckCommand(
  root: string,
  opts: LockfileCheckOptions = {},
): Promise<void> {
  const { status } = await computeLockfileSync(root, new Set());

  const missing = countAll(status.diffs, "added") + countAll(status.diffs, "extended");
  const blocked = countAll(status.diffs, "blocked");
  const ok = missing === 0 && status.consistent;

  if (opts.json) {
    console.log(
      JSON.stringify({
        ok,
        lockfilePath: status.lockfilePath,
        diffs: status.diffs,
        consistent: status.consistent,
        inconsistencyError: status.inconsistencyError,
      }),
    );
    Deno.exit(ok ? 0 : 1);
    return;
  }

  if (missing > 0) {
    console.log(
      `${status.lockfilePath} is missing ${missing} entr${
        missing === 1 ? "y" : "ies"
      } needed by the current plugin/dependency set:`,
    );
    printSectionEntries(status.diffs, "added", "+");
    printSectionEntries(status.diffs, "extended", "+", " (incomplete dependency list)");
  } else {
    console.log(`${status.lockfilePath} has every entry the current plugin/dependency set needs.`);
  }

  if (!status.consistent) {
    console.log(`\n${explainInconsistency(status.diffs, status.inconsistencyError)}`);
  } else if (missing > 0) {
    console.log(`\n  Run "dune lockfile:sync" to add ${missing === 1 ? "it" : "them"}.`);
  } else if (blocked > 0) {
    console.log(
      `\n  (${blocked} already-pinned entr${
        blocked === 1 ? "y" : "ies"
      } could resolve to a newer version — ` +
        `run "dune lockfile:sync --upgrade <specifier>" to apply intentionally.)`,
    );
  }

  Deno.exit(ok ? 0 : 1);
}

export interface LockfileSyncOptions {
  json?: boolean;
  /** Exact specifier keys (as printed by `check`/`sync`) to allow upgrading. */
  upgrade?: string[];
}

/**
 * Writes the lockfile: adds missing entries, applies any explicit
 * `--upgrade` keys, leaves everything else untouched. Refuses to write —
 * and exits non-zero instead — if the merge wouldn't be self-consistent,
 * rather than silently producing a lockfile that fails `--frozen` later.
 */
export async function lockfileSyncCommand(
  root: string,
  opts: LockfileSyncOptions = {},
): Promise<void> {
  const upgradeKeys = new Set(opts.upgrade ?? []);
  const { status, merged } = await computeLockfileSync(root, upgradeKeys);

  if (!status.consistent) {
    if (opts.json) {
      console.log(
        JSON.stringify({
          written: false,
          lockfilePath: status.lockfilePath,
          diffs: status.diffs,
          inconsistencyError: status.inconsistencyError,
        }),
      );
    } else {
      console.log(
        `${status.lockfilePath}: refusing to write — the merge would not be self-consistent.\n`,
      );
      console.log(explainInconsistency(status.diffs, status.inconsistencyError));
    }
    Deno.exit(1);
  }

  await Deno.writeTextFile(status.lockfilePath, JSON.stringify(merged, null, 2) + "\n");

  const added = countAll(status.diffs, "added");
  const extended = countAll(status.diffs, "extended");
  const upgraded = countAll(status.diffs, "upgraded");
  const blocked = countAll(status.diffs, "blocked");

  if (opts.json) {
    console.log(JSON.stringify({ lockfilePath: status.lockfilePath, diffs: status.diffs }));
    return;
  }

  console.log(`${status.lockfilePath}:`);
  console.log(
    `  +${
      added + extended
    } added, ~${upgraded} upgraded, ${blocked} left unchanged (already pinned)`,
  );
  printSectionEntries(status.diffs, "added", "+");
  printSectionEntries(status.diffs, "extended", "+", " (completed dependency list)");
  printSectionEntries(status.diffs, "upgraded", "~");

  if (blocked > 0) {
    console.log(
      `\n  ${blocked} entr${blocked === 1 ? "y" : "ies"} could resolve to a newer version but ${
        blocked === 1 ? "was" : "were"
      } left unchanged (registry drift is never applied automatically):`,
    );
    for (const [section, diff] of Object.entries(status.diffs)) {
      for (const key of diff.blocked) {
        console.log(`    = [${section}] ${key}  (rerun with --upgrade "${key}" to apply)`);
      }
    }
  }
}
