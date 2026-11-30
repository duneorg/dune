/** `dune jobs:run` reports a failed or skipped run and exits non-zero. */

import { assertEquals, assertStringIncludes } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { fromFileUrl, join } from "@std/path";

const CLI = fromFileUrl(new URL("../../src/cli.ts", import.meta.url));
const CONFIG = fromFileUrl(new URL("../../deno.json", import.meta.url));

async function jobsRun(
  body: string,
  state?: Record<string, unknown>,
): Promise<{ code: number; output: string }> {
  const root = await Deno.makeTempDir({ prefix: "dune_test_jobs_run_" });
  try {
    await Deno.mkdir(join(root, "content", "01.home"), { recursive: true });
    await Deno.writeTextFile(
      join(root, "content", "01.home", "default.md"),
      "---\ntitle: Home\n---\n\nHello\n",
    );
    await Deno.mkdir(join(root, "config"));
    await Deno.writeTextFile(
      join(root, "config", "site.yaml"),
      "title: T\njobs:\n  - ./jobs/probe.ts\n",
    );
    await Deno.mkdir(join(root, "jobs"));
    await Deno.writeTextFile(
      join(root, "jobs", "probe.ts"),
      `export const schedule = "0 0 * * *";\nexport default function () {${body}}\n`,
    );
    if (state) {
      await Deno.mkdir(join(root, ".dune", "admin", "jobs"), { recursive: true });
      await Deno.writeTextFile(
        join(root, ".dune", "admin", "jobs", "probe.json"),
        JSON.stringify(state),
      );
    }
    const { code, stdout, stderr } = await new Deno.Command(Deno.execPath(), {
      args: ["run", "-A", "--config", CONFIG, CLI, "jobs:run", "probe", "--root", root],
      cwd: root,
    }).output();
    const decoder = new TextDecoder();
    return { code, output: decoder.decode(stdout) + decoder.decode(stderr) };
  } finally {
    await Deno.remove(root, { recursive: true });
  }
}

Deno.test("jobs:run: exits 0 and prints Done when the handler succeeds", async () => {
  const { code, output } = await jobsRun("");
  assertEquals(code, 0, output);
  assertStringIncludes(output, "Done in");
});

Deno.test("jobs:run: exits 1 and reports the error when the handler throws", async () => {
  const { code, output } = await jobsRun(`throw new Error("boom");`);
  assertEquals(code, 1, output);
  assertStringIncludes(output, "Failed");
  assertStringIncludes(output, "boom");
  assertEquals(output.includes("Done in"), false, output);
});

Deno.test("jobs:run: exits 1 when the job is already running", async () => {
  const { code, output } = await jobsRun("", {
    name: "probe",
    lastRun: Date.now(),
    nextRun: null,
    status: "running",
    lastError: null,
  });
  assertEquals(code, 1, output);
  assertStringIncludes(output, "already running");
  assertEquals(output.includes("Done in"), false, output);
});
