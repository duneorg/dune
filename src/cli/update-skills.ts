/**
 * dune update:skills — Reinstall AI coding agent skill files.
 *
 * Copies the skills bundled with this version of @dune/core into
 * the site's `.claude/skills/` directory.  Run this after upgrading
 * Dune to pick up new or updated skills documentation.
 *
 * Usage:
 *   dune update:skills
 *   dune update:skills --force   # overwrite even unchanged files
 */

import { dirname, fromFileUrl, join, resolve } from "@std/path";

export interface UpdateSkillsOptions {
  /** Overwrite existing files even when content is unchanged */
  force?: boolean;
  debug?: boolean;
}

/**
 * Known skill file names — used when running from a remote JSR URL, since a
 * directory listing isn't available over HTTP. Must be kept in sync with
 * the actual contents of skills/ (including README.md) — a file missing
 * from this list is silently never installed for JSR/remote installs, even
 * though the local-source path (a plain directory scan) picks it up fine.
 */
export const KNOWN_SKILL_FILES = [
  "README.md",
  "dune-content.md",
  "dune-themes.md",
  "dune-mcp.md",
  "dune-plugin-authoring.md",
  "dune-schemas.md",
  "dune-auth.md",
  "dune-authz.md",
  "dune-email.md",
  "dune-jobs.md",
];

export interface CopySkillsResult {
  installed: number;
  skipped: number;
  failed: number;
}

/**
 * Copy bundled skill files into `targetDir`.
 *
 * Shared by `updateSkillsCommand` (verbose, user-facing) and `newCommand`
 * (quiet, just returns counts).  When `verbose` is true each installed file
 * is logged to stdout.
 */
export async function copySkillFiles(
  targetDir: string,
  opts: { force?: boolean; verbose?: boolean; debug?: boolean } = {},
): Promise<CopySkillsResult> {
  await Deno.mkdir(targetDir, { recursive: true });

  const currentFileUrl = import.meta.url;
  let installed = 0;
  let skipped = 0;
  let failed = 0;

  if (currentFileUrl.startsWith("file://")) {
    // Local source — copy from filesystem
    const currentDir = dirname(fromFileUrl(currentFileUrl));
    const pkgSkillsDir = resolve(currentDir, "../../skills");

    try {
      for await (const entry of Deno.readDir(pkgSkillsDir)) {
        if (!entry.isFile || !entry.name.endsWith(".md")) continue;

        const src = join(pkgSkillsDir, entry.name);
        const dest = join(targetDir, entry.name);

        try {
          const content = await Deno.readTextFile(src);
          let shouldWrite = true;

          if (!opts.force) {
            try {
              if (await Deno.readTextFile(dest) === content) {
                skipped++;
                shouldWrite = false;
              }
            } catch { /* file absent — write it */ }
          }

          if (shouldWrite) {
            await Deno.writeTextFile(dest, content);
            if (opts.verbose) console.log(`  ✅ .claude/skills/${entry.name}`);
            installed++;
          } else if (opts.debug) {
            console.log(`  ─  .claude/skills/${entry.name} (unchanged)`);
          }
        } catch {
          failed++;
        }
      }
    } catch {
      if (opts.debug) console.warn(`  ⚠️  Skills directory not found: ${pkgSkillsDir}`);
    }
  } else {
    // JSR / remote URL — fetch known skill files
    const baseUrl = new URL("../../skills/", currentFileUrl).href;

    for (const name of KNOWN_SKILL_FILES) {
      try {
        const res = await fetch(baseUrl + name);
        if (!res.ok) {
          if (opts.debug) console.warn(`  ⚠️  Could not fetch ${name}: ${res.status}`);
          failed++;
          continue;
        }
        const content = await res.text();
        const dest = join(targetDir, name);
        let shouldWrite = true;

        if (!opts.force) {
          try {
            if (await Deno.readTextFile(dest) === content) {
              skipped++;
              shouldWrite = false;
            }
          } catch { /* file absent — write it */ }
        }

        if (shouldWrite) {
          await Deno.writeTextFile(dest, content);
          if (opts.verbose) console.log(`  ✅ .claude/skills/${name}`);
          installed++;
        } else if (opts.debug) {
          console.log(`  ─  .claude/skills/${name} (unchanged)`);
        }
      } catch (err) {
        if (opts.debug) console.error(`  ✗ ${name}: ${err}`);
        failed++;
      }
    }
  }

  return { installed, skipped, failed };
}

/** The skill files bundled with this core: name → content. */
async function bundledSkills(): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const url = import.meta.url;
  if (url.startsWith("file://")) {
    const dir = resolve(dirname(fromFileUrl(url)), "../../skills");
    try {
      for await (const e of Deno.readDir(dir)) {
        if (e.isFile && e.name.endsWith(".md")) {
          out.set(e.name, await Deno.readTextFile(join(dir, e.name)));
        }
      }
    } catch { /* no bundled skills directory */ }
    return out;
  }
  const base = new URL("../../skills/", url).href;
  for (const name of KNOWN_SKILL_FILES) {
    try {
      const res = await fetch(base + name);
      if (res.ok) out.set(name, await res.text());
      else await res.body?.cancel();
    } catch { /* offline: nothing to compare */ }
  }
  return out;
}

/**
 * Skill files in a site's `.claude/skills` that differ from, or are missing
 * next to, the ones bundled with the installed core. Empty when the site has
 * installed no Dune skills (it never opted in) or they are current.
 */
export async function staleSkillFiles(root: string): Promise<string[]> {
  const targetDir = join(resolve(root), ".claude", "skills");
  const bundled = await bundledSkills();
  const installed = new Map<string, string>();
  try {
    for await (const e of Deno.readDir(targetDir)) {
      if (e.isFile && bundled.has(e.name)) {
        installed.set(e.name, await Deno.readTextFile(join(targetDir, e.name)));
      }
    }
  } catch {
    return [];
  }
  if (installed.size === 0) return [];
  const stale: string[] = [];
  for (const [name, content] of bundled) {
    if (installed.get(name) !== content) stale.push(name);
  }
  return stale.sort();
}

export async function updateSkillsCommand(
  root: string,
  options: UpdateSkillsOptions = {},
): Promise<void> {
  root = resolve(root);

  const targetDir = join(root, ".claude", "skills");
  console.log("🏜️  Dune — updating agent skills\n");

  const { installed, skipped, failed } = await copySkillFiles(targetDir, {
    force: options.force,
    verbose: true,
    debug: options.debug,
  });

  printSummary(installed, skipped, failed, targetDir);
}

function printSummary(installed: number, skipped: number, failed: number, targetDir: string) {
  console.log();
  if (installed > 0) {
    console.log(`  ✅ ${installed} skill(s) updated → ${targetDir}`);
  }
  if (skipped > 0) {
    console.log(`  ─  ${skipped} skill(s) unchanged`);
  }
  if (failed > 0) {
    console.log(`  ⚠️  ${failed} skill(s) failed — run with --debug for details`);
  }
  if (installed === 0 && failed === 0) {
    console.log("  All skills are up to date");
  }
}
