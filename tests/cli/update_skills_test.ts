import { assertEquals } from "@std/assert";
import { dirname, fromFileUrl, join } from "@std/path";
import { copySkillFiles, KNOWN_SKILL_FILES } from "../../src/cli/update-skills.ts";

Deno.test("update-skills: KNOWN_SKILL_FILES matches the actual skills/ directory", async () => {
  const repoRoot = dirname(dirname(dirname(fromFileUrl(import.meta.url))));
  const skillsDir = join(repoRoot, "skills");

  const actual: string[] = [];
  for await (const entry of Deno.readDir(skillsDir)) {
    if (entry.isFile && entry.name.endsWith(".md")) actual.push(entry.name);
  }

  assertEquals(
    [...KNOWN_SKILL_FILES].sort(),
    actual.sort(),
    "KNOWN_SKILL_FILES (used for JSR/remote installs) has drifted from skills/ " +
      "— a file present in one but not the other is silently skipped for remote installs",
  );
});

// ── staleSkillFiles (used by `dune doctor`) ───────────────────────────────────

Deno.test("staleSkillFiles: none when a site never installed skills, flagged when a copy is old", async () => {
  const { staleSkillFiles } = await import("../../src/cli/update-skills.ts");
  const root = await Deno.makeTempDir({ prefix: "dune_stale_skills_" });
  try {
    assertEquals(await staleSkillFiles(root), []);

    const dir = `${root}/.claude/skills`;
    await copySkillFiles(dir);
    assertEquals(await staleSkillFiles(root), []);

    await Deno.writeTextFile(`${dir}/dune-plugin-authoring.md`, "old");
    assertEquals(await staleSkillFiles(root), ["dune-plugin-authoring.md"]);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});
