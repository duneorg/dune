/**
 * Tests for `dune lockfile:check` / `dune lockfile:sync` — the additive-only
 * merge algorithm and workspace-root discovery, plus an end-to-end pass
 * through the real subprocess orchestration.
 */

import { assertEquals } from "@std/assert";
import { join } from "@std/path";
import {
  checkLockfileStaleness,
  computeLockfileSync,
  findEffectiveLockfileDir,
  lockfileCheckCommand,
  lockfileSyncCommand,
  mergeLockfiles,
  resolveCoreCliSpecifier,
} from "../../src/cli/lockfile.ts";

// ── mergeLockfiles (pure) ─────────────────────────────────────────────────────

Deno.test("mergeLockfiles: a genuinely new key is added", () => {
  const original = { version: "5", specifiers: { "jsr:@std/path@^1": "1.0.0" } };
  const resolved = {
    version: "5",
    specifiers: { "jsr:@std/path@^1": "1.0.0", "jsr:@std/yaml@^1": "1.0.5" },
  };
  const { merged, diffs } = mergeLockfiles(original, resolved, new Set());
  assertEquals(merged.specifiers, {
    "jsr:@std/path@^1": "1.0.0",
    "jsr:@std/yaml@^1": "1.0.5",
  });
  assertEquals(diffs.specifiers.added, ["jsr:@std/yaml@^1"]);
  assertEquals(diffs.specifiers.blocked, []);
});

Deno.test("mergeLockfiles: an already-pinned entry resolving differently is reverted, not applied", () => {
  // This is the exact ioredis scenario: same range specifier, registry now
  // serves a newer match. Must NOT silently apply.
  const original = { version: "5", specifiers: { "npm:ioredis@5": "5.10.1" } };
  const resolved = { version: "5", specifiers: { "npm:ioredis@5": "5.11.1" } };
  const { merged, diffs } = mergeLockfiles(original, resolved, new Set());
  assertEquals(merged.specifiers, { "npm:ioredis@5": "5.10.1" });
  assertEquals(diffs.specifiers.blocked, ["npm:ioredis@5"]);
  assertEquals(diffs.specifiers.added, []);
  assertEquals(diffs.specifiers.upgraded, []);
});

Deno.test("mergeLockfiles: --upgrade allows an explicit, named pin change through", () => {
  const original = { version: "5", specifiers: { "npm:ioredis@5": "5.10.1" } };
  const resolved = { version: "5", specifiers: { "npm:ioredis@5": "5.11.1" } };
  const { merged, diffs } = mergeLockfiles(original, resolved, new Set(["npm:ioredis@5"]));
  assertEquals(merged.specifiers, { "npm:ioredis@5": "5.11.1" });
  assertEquals(diffs.specifiers.upgraded, ["npm:ioredis@5"]);
  assertEquals(diffs.specifiers.blocked, []);
});

Deno.test("mergeLockfiles: identical values produce no diff entry at all", () => {
  const original = { version: "5", specifiers: { "jsr:@std/path@^1": "1.0.0" } };
  const resolved = { version: "5", specifiers: { "jsr:@std/path@^1": "1.0.0" } };
  const { merged, diffs } = mergeLockfiles(original, resolved, new Set());
  assertEquals(merged.specifiers, { "jsr:@std/path@^1": "1.0.0" });
  assertEquals(diffs.specifiers, { added: [], extended: [], blocked: [], upgraded: [] });
});

Deno.test("mergeLockfiles: an orphaned entry (only in original) is kept, not pruned", () => {
  const original = { version: "5", specifiers: { "jsr:@dune/plugin-x@1.0.0": "1.0.0" } };
  const resolved = { version: "5", specifiers: {} };
  const { merged, diffs } = mergeLockfiles(original, resolved, new Set());
  assertEquals(merged.specifiers, { "jsr:@dune/plugin-x@1.0.0": "1.0.0" });
  assertEquals(diffs.specifiers.added, []);
});

Deno.test("mergeLockfiles: works the same way across jsr, npm, and remote sections", () => {
  const original = {
    version: "5",
    jsr: { "@std/path@1.0.0": { integrity: "aaa" } },
    npm: { "ioredis@5.10.1": { integrity: "bbb" } },
    remote: { "https://example.com/x.ts": "ccc" },
  };
  const resolved = {
    version: "5",
    jsr: {
      "@std/path@1.0.0": { integrity: "aaa" },
      "@std/yaml@1.0.5": { integrity: "ddd" },
    },
    npm: { "ioredis@5.10.1": { integrity: "bbb" }, "ioredis@5.11.1": { integrity: "eee" } },
    remote: { "https://example.com/x.ts": "ccc", "https://example.com/y.ts": "fff" },
  };
  const { merged, diffs } = mergeLockfiles(original, resolved, new Set());
  assertEquals(diffs.jsr.added, ["@std/yaml@1.0.5"]);
  assertEquals(diffs.npm.added, ["ioredis@5.11.1"]);
  assertEquals(diffs.remote.added, ["https://example.com/y.ts"]);
  assertEquals(merged.jsr, {
    "@std/path@1.0.0": { integrity: "aaa" },
    "@std/yaml@1.0.5": { integrity: "ddd" },
  });
});

Deno.test("mergeLockfiles: workspace is always taken wholesale from resolved", () => {
  const original = {
    version: "5",
    workspace: { members: { site: { dependencies: ["jsr:@dune/core@0.20.1"] } } },
  };
  const resolved = {
    version: "5",
    workspace: { members: { site: { dependencies: ["jsr:@dune/core@0.21.0"] } } },
  };
  const { merged } = mergeLockfiles(original, resolved, new Set());
  assertEquals(merged.workspace, {
    members: { site: { dependencies: ["jsr:@dune/core@0.21.0"] } },
  });
});

Deno.test("mergeLockfiles: version is preserved from original when present", () => {
  const original = { version: "5", specifiers: {} };
  const resolved = { version: "5", specifiers: {} };
  const { merged } = mergeLockfiles(original, resolved, new Set());
  assertEquals(merged.version, "5");
});

Deno.test("mergeLockfiles: with no original lockfile, everything resolved is an addition", () => {
  const resolved = { version: "5", specifiers: { "jsr:@std/path@^1": "1.0.0" } };
  const { merged, diffs } = mergeLockfiles(null, resolved, new Set());
  assertEquals(merged.specifiers, { "jsr:@std/path@^1": "1.0.0" });
  assertEquals(diffs.specifiers.added, ["jsr:@std/path@^1"]);
});

Deno.test("mergeLockfiles: empty section is omitted from the merged result", () => {
  const original = { version: "5" };
  const resolved = { version: "5" };
  const { merged } = mergeLockfiles(original, resolved, new Set());
  assertEquals("specifiers" in merged, false);
  assertEquals("jsr" in merged, false);
});

const toml = (dependencies?: string[], integrity = "aaa") => ({
  version: "5",
  jsr: { "@std/toml@1.0.11": { integrity, ...(dependencies ? { dependencies } : {}) } },
});

Deno.test("mergeLockfiles: a jsr entry that only gained dependencies is extended", () => {
  for (const before of [undefined, ["jsr:@std/a"]]) {
    const resolved = toml(["jsr:@std/a", "npm:b"]);
    const { merged, diffs } = mergeLockfiles(toml(before), resolved, new Set());
    assertEquals(merged.jsr, resolved.jsr);
    assertEquals(diffs.jsr.extended, ["@std/toml@1.0.11"]);
    assertEquals(diffs.jsr.blocked, []);
  }
});

Deno.test("mergeLockfiles: a jsr entry that dropped or replaced a dependency stays pinned", () => {
  const original = toml(["jsr:@std/a", "npm:b"]);
  for (const after of [["jsr:@std/a"], ["jsr:@std/a", "npm:b@2", "npm:c"], undefined]) {
    const { merged, diffs } = mergeLockfiles(original, toml(after), new Set());
    assertEquals(merged.jsr, original.jsr);
    assertEquals(diffs.jsr.blocked, ["@std/toml@1.0.11"]);
    assertEquals(diffs.jsr.extended, []);
  }
});

Deno.test("mergeLockfiles: a changed integrity is blocked even if dependencies only grew", () => {
  const original = toml(["jsr:@std/a"]);
  const resolved = toml(["jsr:@std/a", "npm:b"], "different");
  const { merged, diffs } = mergeLockfiles(original, resolved, new Set());
  assertEquals(merged.jsr, original.jsr);
  assertEquals(diffs.jsr.blocked, ["@std/toml@1.0.11"]);
});

Deno.test("mergeLockfiles: an npm entry with more dependencies is not auto-extended", () => {
  const entry = (dependencies: string[]) => ({
    version: "5",
    npm: { "a@1.0.0": { integrity: "aaa", dependencies } },
  });
  const { diffs } = mergeLockfiles(entry([]), entry(["b"]), new Set());
  assertEquals(diffs.npm.blocked, ["a@1.0.0"]);
});

Deno.test("mergeLockfiles: qualifying a bare dependency with its only locked version applies", () => {
  const lock = (esbuild: string, argparse: string) => ({
    version: "5",
    specifiers: { [esbuild === "npm:esbuild" ? "npm:esbuild@0.25.7" : esbuild]: "0.25.7" },
    jsr: { "@x/y@1.0.0": { integrity: "aaa", dependencies: [esbuild] } },
    npm: {
      "a@1.0.0": { integrity: "bbb", dependencies: [argparse] },
      "argparse@1.0.10": { integrity: "ccc" },
    },
  });
  const original = lock("npm:esbuild", "argparse");
  const resolved = lock("npm:esbuild@0.25.7", "argparse@1.0.10");
  const { merged, diffs } = mergeLockfiles(original, resolved, new Set());
  assertEquals(merged.jsr, resolved.jsr);
  assertEquals(merged.npm, resolved.npm);
  assertEquals(diffs.jsr.extended, ["@x/y@1.0.0"]);
  assertEquals(diffs.npm.extended, ["a@1.0.0"]);
});

Deno.test("mergeLockfiles: qualifying a bare dependency with another version is blocked", () => {
  const lock = (dep: string, versions: string[]) => ({
    version: "5",
    npm: {
      "a@1.0.0": { integrity: "aaa", dependencies: [dep] },
      ...Object.fromEntries(versions.map((v) => [`argparse@${v}`, { integrity: v }])),
    },
  });
  // The original pinned 1.0.10, and — second case — had two candidates.
  for (const versions of [["1.0.10"], ["1.0.10", "2.0.1"]]) {
    const original = lock("argparse", versions);
    const resolved = lock("argparse@2.0.1", ["1.0.10", "2.0.1"]);
    const { diffs } = mergeLockfiles(original, resolved, new Set());
    assertEquals(diffs.npm.blocked, ["a@1.0.0"]);
    assertEquals(diffs.npm.extended, []);
  }
});

// ── findEffectiveLockfileDir ──────────────────────────────────────────────────

Deno.test("findEffectiveLockfileDir: root itself is the workspace root", async () => {
  const root = await Deno.makeTempDir();
  await Deno.writeTextFile(join(root, "deno.json"), JSON.stringify({ workspace: ["./member"] }));
  const found = await findEffectiveLockfileDir(root);
  assertEquals(found, root);
  await Deno.remove(root, { recursive: true });
});

Deno.test("findEffectiveLockfileDir: workspace root one level up from a member", async () => {
  const root = await Deno.makeTempDir();
  const member = join(root, "site");
  await Deno.mkdir(member);
  await Deno.writeTextFile(join(root, "deno.json"), JSON.stringify({ workspace: ["./site"] }));
  await Deno.writeTextFile(join(member, "deno.json"), JSON.stringify({ imports: {} }));
  const found = await findEffectiveLockfileDir(member);
  assertEquals(found, root);
  await Deno.remove(root, { recursive: true });
});

Deno.test("findEffectiveLockfileDir: no workspace anywhere falls back to the given root", async () => {
  const root = await Deno.makeTempDir();
  await Deno.writeTextFile(join(root, "deno.json"), JSON.stringify({ imports: {} }));
  const found = await findEffectiveLockfileDir(root);
  assertEquals(found, root);
  await Deno.remove(root, { recursive: true });
});

// ── resolveCoreCliSpecifier (pure-ish: one file read) ────────────────────────

Deno.test("resolveCoreCliSpecifier: appends /cli to the site's @dune/core import", async () => {
  const root = await Deno.makeTempDir();
  try {
    await Deno.writeTextFile(
      join(root, "deno.json"),
      JSON.stringify({ imports: { "@dune/core": "jsr:@dune/core@1.2.3" } }),
    );
    const specifier = await resolveCoreCliSpecifier(join(root, "deno.json"));
    assertEquals(specifier, "jsr:@dune/core@1.2.3/cli");
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("resolveCoreCliSpecifier: null when the site has no @dune/core import", async () => {
  const root = await Deno.makeTempDir();
  try {
    await Deno.writeTextFile(join(root, "deno.json"), JSON.stringify({ imports: {} }));
    const specifier = await resolveCoreCliSpecifier(join(root, "deno.json"));
    assertEquals(specifier, null);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("resolveCoreCliSpecifier: null when deno.json is missing entirely", async () => {
  const root = await Deno.makeTempDir();
  try {
    const specifier = await resolveCoreCliSpecifier(join(root, "deno.json"));
    assertEquals(specifier, null);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

// ── checkLockfileStaleness ────────────────────────────────────────────────────

Deno.test("checkLockfileStaleness: false when lockfile has the @dune/core specifier", async () => {
  const root = await Deno.makeTempDir();
  try {
    await Deno.writeTextFile(
      join(root, "deno.json"),
      JSON.stringify({
        imports: { "@dune/core": "jsr:@dune/core@^0.21" },
      }),
    );
    await Deno.writeTextFile(
      join(root, "deno.lock"),
      JSON.stringify({
        version: "5",
        specifiers: { "jsr:@dune/core@^0.21": "jsr:@dune/core@0.21.6" },
      }),
    );
    assertEquals(await checkLockfileStaleness(root), false);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("checkLockfileStaleness: true when @dune/core specifier is absent from lockfile", async () => {
  const root = await Deno.makeTempDir();
  try {
    await Deno.writeTextFile(
      join(root, "deno.json"),
      JSON.stringify({
        imports: { "@dune/core": "jsr:@dune/core@^0.21" },
      }),
    );
    await Deno.writeTextFile(
      join(root, "deno.lock"),
      JSON.stringify({
        version: "5",
        specifiers: { "jsr:@std/path@^1": "jsr:@std/path@1.0.8" },
      }),
    );
    assertEquals(await checkLockfileStaleness(root), true);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("checkLockfileStaleness: false when the lock key is Deno's canonicalized range form", async () => {
  // Lockfile keys store Deno's canonical serialization of the requested
  // range: an import of `^0.28` is stored as `0.28` (equivalent ranges,
  // different strings). Exact-string membership must not report this as
  // stale — with serve frozen by default it would fail closed on every
  // freshly scaffolded site.
  const root = await Deno.makeTempDir();
  try {
    await Deno.writeTextFile(
      join(root, "deno.json"),
      JSON.stringify({
        imports: { "@dune/core": "jsr:@dune/core@^0.28" },
      }),
    );
    await Deno.writeTextFile(
      join(root, "deno.lock"),
      JSON.stringify({
        version: "5",
        specifiers: { "jsr:@dune/core@0.28": "0.28.4" },
      }),
    );
    assertEquals(await checkLockfileStaleness(root), false);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("checkLockfileStaleness: false for a versionless import when the lock has any @dune/core", async () => {
  const root = await Deno.makeTempDir();
  try {
    await Deno.writeTextFile(
      join(root, "deno.json"),
      JSON.stringify({
        imports: { "@dune/core": "jsr:@dune/core" },
      }),
    );
    await Deno.writeTextFile(
      join(root, "deno.lock"),
      JSON.stringify({
        version: "5",
        specifiers: { "jsr:@dune/core@0.28": "0.28.4" },
      }),
    );
    assertEquals(await checkLockfileStaleness(root), false);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("checkLockfileStaleness: false when deno.lock is missing (silent)", async () => {
  const root = await Deno.makeTempDir();
  try {
    await Deno.writeTextFile(
      join(root, "deno.json"),
      JSON.stringify({
        imports: { "@dune/core": "jsr:@dune/core@^0.21" },
      }),
    );
    // No deno.lock written — silently returns false
    assertEquals(await checkLockfileStaleness(root), false);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("checkLockfileStaleness: false when deno.json has no @dune/core import and no deno.lock exists", async () => {
  const root = await Deno.makeTempDir();
  try {
    await Deno.writeTextFile(
      join(root, "deno.json"),
      JSON.stringify({
        imports: { "some-other": "npm:some-other@1.0.0" },
      }),
    );
    assertEquals(await checkLockfileStaleness(root), false);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("checkLockfileStaleness: true when a plugin pinned in site.yaml has zero lockfile entries (#21)", async () => {
  // The reported bug: a plugin's version was bumped in config/site.yaml,
  // but deno.lock had no entries for it at all, and the startup check never
  // noticed because it only ever looked at @dune/core.
  const root = await Deno.makeTempDir();
  try {
    await Deno.writeTextFile(
      join(root, "deno.json"),
      JSON.stringify({
        imports: { "@dune/core": "jsr:@dune/core@^0.21" },
      }),
    );
    await Deno.mkdir(join(root, "config"));
    await Deno.writeTextFile(
      join(root, "config", "site.yaml"),
      "plugins:\n  - src: jsr:@dune/plugin-seo@^1.2\n",
    );
    await Deno.writeTextFile(
      join(root, "deno.lock"),
      JSON.stringify({
        version: "5",
        specifiers: { "jsr:@dune/core@^0.21": "jsr:@dune/core@0.21.6" },
      }),
    );
    assertEquals(await checkLockfileStaleness(root), true);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("checkLockfileStaleness: false when the pinned plugin has a matching lockfile entry", async () => {
  const root = await Deno.makeTempDir();
  try {
    await Deno.writeTextFile(
      join(root, "deno.json"),
      JSON.stringify({
        imports: { "@dune/core": "jsr:@dune/core@^0.21" },
      }),
    );
    await Deno.mkdir(join(root, "config"));
    await Deno.writeTextFile(
      join(root, "config", "site.yaml"),
      "plugins:\n  - src: jsr:@dune/plugin-seo@^1.2\n",
    );
    await Deno.writeTextFile(
      join(root, "deno.lock"),
      JSON.stringify({
        version: "5",
        specifiers: {
          "jsr:@dune/core@^0.21": "jsr:@dune/core@0.21.6",
          "jsr:@dune/plugin-seo@^1.2": "jsr:@dune/plugin-seo@1.2.3",
        },
      }),
    );
    assertEquals(await checkLockfileStaleness(root), false);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("checkLockfileStaleness: true when a theme package in site.yaml has no lockfile entry", async () => {
  const root = await Deno.makeTempDir();
  try {
    await Deno.writeTextFile(
      join(root, "deno.json"),
      JSON.stringify({
        imports: { "@dune/core": "jsr:@dune/core@^0.21" },
      }),
    );
    await Deno.mkdir(join(root, "config"));
    await Deno.writeTextFile(
      join(root, "config", "site.yaml"),
      "themes:\n  - name: paper\n    src: jsr:@dune/theme-paper@1.0.0\n",
    );
    await Deno.writeTextFile(
      join(root, "deno.lock"),
      JSON.stringify({
        version: "5",
        specifiers: { "jsr:@dune/core@^0.21": "jsr:@dune/core@0.21.6" },
      }),
    );
    assertEquals(await checkLockfileStaleness(root), true);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("checkLockfileStaleness: a local (./...) plugin source needs no lockfile entry", async () => {
  const root = await Deno.makeTempDir();
  try {
    await Deno.writeTextFile(
      join(root, "deno.json"),
      JSON.stringify({
        imports: { "@dune/core": "jsr:@dune/core@^0.21" },
      }),
    );
    await Deno.mkdir(join(root, "config"));
    await Deno.writeTextFile(
      join(root, "config", "site.yaml"),
      "plugins:\n  - src: ./plugins/my-plugin.ts\n",
    );
    await Deno.writeTextFile(
      join(root, "deno.lock"),
      JSON.stringify({
        version: "5",
        specifiers: { "jsr:@dune/core@^0.21": "jsr:@dune/core@0.21.6" },
      }),
    );
    assertEquals(await checkLockfileStaleness(root), false);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("checkLockfileStaleness: an https: plugin source needs no lockfile entry", async () => {
  const root = await Deno.makeTempDir();
  try {
    await Deno.writeTextFile(
      join(root, "deno.json"),
      JSON.stringify({
        imports: { "@dune/core": "jsr:@dune/core@^0.21" },
      }),
    );
    await Deno.mkdir(join(root, "config"));
    await Deno.writeTextFile(
      join(root, "config", "site.yaml"),
      "plugins:\n  - src: https://example.com/plugin.ts\n" +
        "    integrity: sha256:0000000000000000000000000000000000000000000000000000000000000000\n",
    );
    await Deno.writeTextFile(
      join(root, "deno.lock"),
      JSON.stringify({
        version: "5",
        specifiers: { "jsr:@dune/core@^0.21": "jsr:@dune/core@0.21.6" },
      }),
    );
    assertEquals(await checkLockfileStaleness(root), false);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("checkLockfileStaleness: a non-@dune/core deno.json import with no lockfile entry is caught too", async () => {
  const root = await Deno.makeTempDir();
  try {
    await Deno.writeTextFile(
      join(root, "deno.json"),
      JSON.stringify({
        imports: { "some-other": "npm:some-other@1.0.0" },
      }),
    );
    await Deno.writeTextFile(
      join(root, "deno.lock"),
      JSON.stringify({
        version: "5",
        specifiers: {},
      }),
    );
    assertEquals(await checkLockfileStaleness(root), true);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

async function staleness(files: {
  imports?: Record<string, string>;
  siteYaml?: string;
  lock: Record<string, unknown>;
}): Promise<boolean> {
  const root = await Deno.makeTempDir();
  try {
    await Deno.writeTextFile(
      join(root, "deno.json"),
      JSON.stringify({ imports: files.imports ?? {} }),
    );
    if (files.siteYaml) {
      await Deno.mkdir(join(root, "config"));
      await Deno.writeTextFile(join(root, "config", "site.yaml"), files.siteYaml);
    }
    await Deno.writeTextFile(join(root, "deno.lock"), JSON.stringify(files.lock));
    return await checkLockfileStaleness(root);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
}

Deno.test("checkLockfileStaleness: unscoped npm ranges and subpaths match their lock key (#213)", async () => {
  assertEquals(
    await staleness({
      imports: {
        "preact": "npm:preact@^10",
        "preact/hooks": "npm:preact@^10/hooks",
        "postgres": "npm:postgres@^3.4",
        "yaml": "jsr:/@std/yaml@^1",
        "hex": "jsr:@std/encoding@^1/hex",
        "marked": "npm:marked",
      },
      lock: {
        version: "5",
        specifiers: {
          "npm:preact@10": "10.29.8",
          "npm:postgres@^3.4.0": "3.4.9",
          "jsr:@std/yaml@1": "1.3.0",
          "jsr:@std/encoding@1": "1.0.11",
          "npm:marked@15": "15.0.12",
        },
      },
    }),
    false,
  );
});

Deno.test("checkLockfileStaleness: a package sharing a name prefix doesn't satisfy an import", async () => {
  assertEquals(
    await staleness({
      imports: { "preact": "npm:preact@^10" },
      lock: { version: "5", specifiers: { "npm:preact-render-to-string@6": "6.8.2" } },
    }),
    true,
  );
});

Deno.test("checkLockfileStaleness: false for an import the lockfile declares but nothing resolved (#213)", async () => {
  assertEquals(
    await staleness({
      imports: { "left-pad": "npm:left-pad@^1" },
      lock: {
        version: "5",
        specifiers: {},
        workspace: { dependencies: ["npm:left-pad@1"] },
      },
    }),
    false,
  );
});

Deno.test("checkLockfileStaleness: true for an import the lockfile has not seen", async () => {
  assertEquals(
    await staleness({
      imports: { "left-pad": "npm:left-pad@^1" },
      lock: {
        version: "5",
        specifiers: {},
        workspace: { dependencies: ["npm:preact@10"] },
      },
    }),
    true,
  );
});

Deno.test("checkLockfileStaleness: a configured plugin needs a specifiers entry even if declared (#21)", async () => {
  assertEquals(
    await staleness({
      imports: { "seo": "jsr:@dune/plugin-seo@^1.2" },
      siteYaml: "plugins:\n  - src: jsr:@dune/plugin-seo@^1.2\n",
      lock: {
        version: "5",
        specifiers: {},
        workspace: { dependencies: ["jsr:@dune/plugin-seo@^1.2"] },
      },
    }),
    true,
  );
});

Deno.test("checkLockfileStaleness: inside a workspace only the site's own declared imports count", async () => {
  const root = await Deno.makeTempDir();
  try {
    await Deno.writeTextFile(join(root, "deno.json"), JSON.stringify({ workspace: ["./site"] }));
    await Deno.mkdir(join(root, "site"));
    await Deno.writeTextFile(
      join(root, "site", "deno.json"),
      JSON.stringify({ imports: { "left-pad": "npm:left-pad@^1" } }),
    );
    const writeLock = (member: string) =>
      Deno.writeTextFile(
        join(root, "deno.lock"),
        JSON.stringify({
          version: "5",
          specifiers: {},
          workspace: { members: { [member]: { dependencies: ["npm:left-pad@1"] } } },
        }),
      );

    await writeLock("site");
    assertEquals(await checkLockfileStaleness(join(root, "site")), false);
    await writeLock("other");
    assertEquals(await checkLockfileStaleness(join(root, "site")), true);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

// ── computeLockfileSync (integration: real subprocess + real fs) ────────────

Deno.test({
  name:
    "computeLockfileSync: adds a missing jsr dependency pulled in by a local plugin, end-to-end",
  // Spawns real `deno run`/`deno cache` subprocesses — network-dependent
  // (resolves a real jsr package) and slower than the pure unit tests above.
  sanitizeResources: false,
  sanitizeOps: false,
  fn: async () => {
    const root = await Deno.makeTempDir();
    try {
      // The discovery subprocess imports dune-core's own internal modules
      // (storage/mod.ts etc.) by relative path, since this test runs
      // against local source rather than a published JSR build. Local
      // file:// paths have no embedded per-package import map the way a
      // JSR-fetched package does in production, so they share whatever
      // single --config= is active. Using dune's own deno.json imports as
      // the fixture's config keeps dune's internals resolvable; the test
      // plugin deliberately imports something (@std/path) already in that
      // map so it resolves too, sidestepping a local-source-only quirk
      // that doesn't exist when dune is consumed via JSR in real use.
      const duneOwnDenoJson = JSON.parse(
        await Deno.readTextFile(join(import.meta.dirname!, "..", "..", "deno.json")),
      );
      await Deno.writeTextFile(
        join(root, "deno.json"),
        JSON.stringify({ imports: duneOwnDenoJson.imports }),
      );
      await Deno.mkdir(join(root, "plugins"));
      await Deno.writeTextFile(
        join(root, "plugins", "test-plugin.ts"),
        `
        import { join } from "@std/path";
        export default {
          name: "test-plugin",
          version: "1.0.0",
          hooks: {},
        };
        void join; // keep the import used
        `,
      );
      await Deno.mkdir(join(root, "config"));
      await Deno.writeTextFile(
        join(root, "config", "site.yaml"),
        `
title: Test Site
plugins:
  - src: "./plugins/test-plugin.ts"
`,
      );

      const { status, merged } = await computeLockfileSync(root, new Set());
      assertEquals(status.lockfilePath, join(root, "deno.lock"));
      // computeLockfileSync never throws on its own — callers (check/sync)
      // decide what to do with status.consistent. The happy path here
      // must actually be consistent, not just "didn't throw".
      assertEquals(status.consistent, true);
      // The local plugin itself isn't a registry specifier, but its import
      // of @std/path is real and must show up as an addition.
      const specifiers = (merged.specifiers as Record<string, string>) ?? {};
      assertEquals(Object.keys(specifiers).some((k) => k.includes("@std/path")), true);
    } finally {
      await Deno.remove(root, { recursive: true });
    }
  },
});

Deno.test({
  name: "computeLockfileSync: works against a site whose import map lacks dune's own deps",
  // Regression test: running from a local checkout, the discovery helper is
  // a file:// module whose bare imports (@std/path, …) exist only in dune's
  // own import map. Spawned with just the site's --config= it couldn't load
  // at all ("Import '@std/path' not a dependency and not in import map"),
  // which broke lockfile:check/sync for any site outside the dune workspace
  // — exactly what `dune new` scaffolds. prepareSubprocessConfig now merges
  // dune's config under the site's for the subprocesses.
  sanitizeResources: false,
  sanitizeOps: false,
  fn: async () => {
    const root = await Deno.makeTempDir();
    try {
      // Deliberately NOT dune's imports — a bare map like a scaffolded
      // site's (minus @dune/core, to keep the test off the network).
      await Deno.writeTextFile(join(root, "deno.json"), JSON.stringify({ imports: {} }));
      await Deno.mkdir(join(root, "config"));
      await Deno.writeTextFile(join(root, "config", "site.yaml"), `title: Test Site\n`);

      const { status } = await computeLockfileSync(root, new Set());
      assertEquals(status.lockfilePath, join(root, "deno.lock"));
      assertEquals(status.consistent, true);
    } finally {
      await Deno.remove(root, { recursive: true });
    }
  },
});

Deno.test({
  name: "computeLockfileSync: diffs against whatever is actually on disk as 'original'",
  // The lockfile commands used to prefer a git-committed copy over disk,
  // worrying that the outer `deno run jsr:@dune/core@X/cli ...` invocation
  // would taint disk before this tool's own code ran. The actual source of
  // that taint was `cli-impl.ts`'s auto re-exec resolving its own module
  // graph against the site's real deno.lock, unfrozen — fixed by excluding
  // lockfile:check/lockfile:sync from that re-exec. With that fixed, disk
  // is never touched before computeLockfileSync runs, so it's the correct
  // and only source of "original" — no git involved.
  sanitizeResources: false,
  sanitizeOps: false,
  fn: async () => {
    const root = await Deno.makeTempDir();
    try {
      const duneOwnDenoJson = JSON.parse(
        await Deno.readTextFile(join(import.meta.dirname!, "..", "..", "deno.json")),
      );
      await Deno.writeTextFile(
        join(root, "deno.json"),
        JSON.stringify({ imports: duneOwnDenoJson.imports }),
      );
      await Deno.mkdir(join(root, "config"));
      await Deno.writeTextFile(join(root, "config", "site.yaml"), `title: Test Site\n`);

      const pinnedKey = "jsr:@std/path@^1.1.4";
      await Deno.writeTextFile(
        join(root, "deno.lock"),
        JSON.stringify({ version: "5", specifiers: { [pinnedKey]: "9.9.9-pinned-on-disk" } }),
      );

      const { status, merged } = await computeLockfileSync(root, new Set());

      // The real resolved value differs from the fake pin, so it's blocked
      // either way — what matters is which value it's blocked *against*:
      // the disk value, read as "original".
      const blocked = status.diffs.specifiers?.blocked ?? [];
      assertEquals(blocked.includes(pinnedKey), true);
      const specifiers = merged.specifiers as Record<string, string>;
      assertEquals(specifiers[pinnedKey], "9.9.9-pinned-on-disk");
    } finally {
      await Deno.remove(root, { recursive: true });
    }
  },
});

Deno.test({
  name: "computeLockfileSync: covers plugin clientEntries, completing a partial jsr entry",
  // The starting state a running server leaves behind (dune#212): the lock
  // pins the package, but lists only what the modules loaded so far import.
  // The client entry imports another module of the same package, which needs
  // one dependency more. Production startup bundles it with --frozen.
  sanitizeResources: false,
  sanitizeOps: false,
  fn: async () => {
    const root = await Deno.makeTempDir();
    try {
      const config = join(root, "deno.json");
      const lock = join(root, "deno.lock");
      const clientEntry = "jsr:@std/toml@1.0.11/parse";
      // Dune's own import map, as in the tests above: run from a local
      // checkout, any other map makes the merged subprocess config differ
      // from the site's, and so the lock's workspace section with it.
      const duneOwnDenoJson = JSON.parse(
        await Deno.readTextFile(join(import.meta.dirname!, "..", "..", "deno.json")),
      );
      await Deno.writeTextFile(config, JSON.stringify({ imports: duneOwnDenoJson.imports }));
      await Deno.mkdir(join(root, "plugins"));
      await Deno.writeTextFile(
        join(root, "plugins", "client.ts"),
        `export default {
          name: "client",
          version: "1.0.0",
          hooks: {},
          clientEntries: { editor: "${clientEntry}" },
        };`,
      );
      await Deno.mkdir(join(root, "config"));
      await Deno.writeTextFile(
        join(root, "config", "site.yaml"),
        `title: Test Site\nplugins:\n  - src: "./plugins/client.ts"\n`,
      );
      const deno = async (...args: string[]) =>
        await new Deno.Command(Deno.execPath(), { args, stdout: "null", stderr: "piped" })
          .output();
      const bundle = () =>
        deno(
          "bundle",
          `--config=${config}`,
          `--lock=${lock}`,
          "--frozen",
          "--platform",
          "browser",
          "--output",
          join(root, "out.js"),
          clientEntry,
        );

      const seeded = await deno(
        "cache",
        `--config=${config}`,
        `--lock=${lock}`,
        "jsr:@std/toml@1.0.11/stringify",
      );
      assertEquals(seeded.success, true, new TextDecoder().decode(seeded.stderr));
      assertEquals((await bundle()).success, false);

      const { status } = await computeLockfileSync(root, new Set());
      assertEquals(status.consistent, true, status.inconsistencyError);
      assertEquals(status.diffs.jsr.extended, ["@std/toml@1.0.11"]);

      await lockfileSyncCommand(root);
      const bundled = await bundle();
      assertEquals(bundled.success, true, new TextDecoder().decode(bundled.stderr));
    } finally {
      await Deno.remove(root, { recursive: true });
    }
  },
});

// NOTE: a planned regression test here ("refuses to write a merge that
// additive-only reverting would leave internally inconsistent") was
// dropped. The real failure mode is documented and was verified by hand —
// adding @std/assert to this repo's own deno.json required disambiguating
// other packages' bare "jsr:@std/internal" references once a second,
// different @std/internal range existed, and hand-editing the lockfile
// without that disambiguation was correctly rejected by `deno test
// --frozen` (see commit history around the dune-inline-edit-prompted
// lockfile-sync work). But constructing an equivalent *synthetic* repro
// proved unexpectedly hard: Deno appears to normalize some semver range
// strings (e.g. a caret-on-bare-major like "^1" and bare "1") to the same
// canonical lookup key internally, so corrupting a hand-written specifiers
// entry didn't reliably reproduce the dangling-reference failure the real
// case hit — the corrupted key just went unconsulted. Rather than ship a
// test asserting something that isn't actually true of the mechanism,
// this is left as a documented manual-verification gap.

Deno.test({
  name: "lockfileCheckCommand: never touches the disk lockfile",
  // Reproduces a real incident: an earlier version restored the disk file
  // to its git-committed state after every check, to avoid leaving a
  // surprise dirty working tree from the outer process's own load. That's
  // indistinguishable from "an uncommitted sync result sitting on disk" —
  // running check right after sync (before committing) silently destroyed
  // the sync. check must never write the lockfile at all. Calls
  // Deno.exit(), so it's run in a subprocess; the parent verifies the file
  // is untouched afterward.
  sanitizeResources: false,
  sanitizeOps: false,
  fn: async () => {
    const root = await Deno.makeTempDir();
    try {
      // Superset of dune's own imports, same as the earlier end-to-end
      // test: the discovery subprocess needs dune's own internals (e.g.
      // @std/path) resolvable, since this runs against local source.
      const duneOwnDenoJson = JSON.parse(
        await Deno.readTextFile(join(import.meta.dirname!, "..", "..", "deno.json")),
      );
      await Deno.writeTextFile(
        join(root, "deno.json"),
        JSON.stringify({ imports: duneOwnDenoJson.imports }),
      );
      await Deno.mkdir(join(root, "config"));
      await Deno.writeTextFile(join(root, "config", "site.yaml"), `title: Test Site\n`);

      // An arbitrary lockfile sitting on disk, with nothing wrong about it —
      // e.g. the result of a prior, uncommitted sync.
      const uncommittedSyncResult = JSON.stringify({
        version: "5",
        specifiers: { "npm:left-alone@1": "1.2.3-from-an-uncommitted-sync" },
      });
      await Deno.writeTextFile(join(root, "deno.lock"), uncommittedSyncResult);

      const script = `
        import { lockfileCheckCommand } from "${
        new URL("../../src/cli/lockfile.ts", import.meta.url).href
      }";
        await lockfileCheckCommand(${JSON.stringify(root)}, { json: true });
      `;
      const scriptPath = join(root, "_run_check.ts");
      await Deno.writeTextFile(scriptPath, script);
      // --config points at dune's own deno.json so this subprocess's import
      // of lockfile.ts (which needs @std/path) resolves; computeLockfileSync
      // separately uses root's own deno.json for the site-discovery step.
      const duneDenoJson = join(import.meta.dirname!, "..", "..", "deno.json");
      const cmd = new Deno.Command(Deno.execPath(), {
        args: ["run", "-A", "--no-check", `--config=${duneDenoJson}`, scriptPath],
        stdout: "null",
        stderr: "null",
      });
      await cmd.output(); // exit code reflects "needs sync" — irrelevant here

      const afterCheck = await Deno.readTextFile(join(root, "deno.lock"));
      assertEquals(afterCheck, uncommittedSyncResult);
    } finally {
      await Deno.remove(root, { recursive: true });
    }
  },
});
