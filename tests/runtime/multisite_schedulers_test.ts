/**
 * `dune serve` on a multisite install runs the jobs of every site.
 */

import { assertEquals } from "@std/assert";
import { dirname, join } from "@std/path";
import { MultisiteManager } from "../../src/multisite/manager.ts";

/** A `scheduler.executor`, without which no scheduled action is polled. */
const EXECUTOR = `export default {
  name: "exec",
  version: "1.0.0",
  hooks: {},
  setup(api) {
    api.capabilities.provide("scheduler.executor", () => ({ execute: async () => {} }));
  },
};
`;

Deno.test(
  "multisite: serving starts the declared jobs of every site",
  { sanitizeOps: false, sanitizeResources: false },
  async () => {
    const root = await Deno.makeTempDir({ prefix: "dune_test_multisite_" });
    const cwd = Deno.cwd();
    const manager = new MultisiteManager();
    try {
      const write = async (path: string, text: string) => {
        await Deno.mkdir(dirname(join(root, path)), { recursive: true });
        await Deno.writeTextFile(join(root, path), text);
      };
      await write(
        "config/sites.yaml",
        "sites:\n  - id: a\n    root: ../a\n    default: true\n  - id: b\n    root: ../b\n    path_prefix: /b\n",
      );
      for (const site of ["a", "b"]) {
        await write(
          `${site}/config/site.yaml`,
          `title: ${site}\nurl: http://localhost\njobs:\n  - ./jobs/tick.ts\nplugins:\n  - src: ./plugins/exec.ts\n`,
        );
        await write(
          `${site}/jobs/tick.ts`,
          `export const schedule = "* * * * *";\nexport default () => {};\n`,
        );
        await write(`${site}/plugins/exec.ts`, EXECUTOR);
        await write(`${site}/content/01.home/default.md`, "---\ntitle: Home\n---\n\nhi\n");
        await write(
          `${site}/deno.json`,
          `{"compilerOptions":{"jsx":"react-jsx","jsxImportSource":"preact"}}`,
        );
      }

      await manager.init(root, { port: 0 });

      for (const path of ["/", "/b/"]) {
        const site = manager.resolveEntry(new Request(`http://localhost${path}`))!;
        assertEquals(site.ctx.jobScheduler?.jobNames, ["tick"], path);
      }
    } finally {
      manager.stop();
      Deno.chdir(cwd);
      await Deno.remove(root, { recursive: true }).catch(() => {});
    }
  },
);
