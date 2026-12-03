/**
 * After a content change the search engines are told what differs, not given
 * the whole index again; an engine that cannot take that gets a rebuild.
 */

import { assertEquals } from "@std/assert";
import { dirname, join } from "@std/path";
import { bootstrap } from "../../src/runtime/bootstrap.ts";
import type { DunePlugin } from "../../src/hooks/types.ts";
import type { SearchChanges, SearchEngine } from "../../src/search/engine.ts";

const opts = { sanitizeOps: false, sanitizeResources: false };

interface Spy {
  builds: number;
  rebuilds: string[][];
  updates: { upsert: string[]; remove: string[]; pages: number; records: string[] }[];
}

/** Engines that only record what they are asked to do. */
function spyPlugin(): { plugin: DunePlugin; withUpdate: Spy; without: Spy } {
  const spy = (): Spy => ({ builds: 0, rebuilds: [], updates: [] });
  const withUpdate = spy(), without = spy();
  const engine = (s: Spy, canUpdate: boolean): SearchEngine => ({
    build: () => (s.builds++, Promise.resolve()),
    rebuild: (
      pages: { sourcePath: string }[],
    ) => (s.rebuilds.push(pages.map((p) => p.sourcePath)), Promise.resolve()),
    ...(canUpdate
      ? {
        update: (c: SearchChanges) => (s.updates.push({
          upsert: c.upsert.map((p) => p.sourcePath),
          remove: c.remove.map((p) => p.sourcePath),
          pages: c.pages.length,
          records: c.injected.upsert.map((r) => r.route),
        }),
          Promise.resolve()),
      }
      : {}),
    search: () => Promise.resolve([]),
    suggest: () => Promise.resolve([]),
  } as unknown as SearchEngine);
  const plugin: DunePlugin = {
    name: "spy-engines",
    version: "1.0.0",
    hooks: {
      onSearchEngineCreate: (
        { data }: { data: { register: (n: string, e: SearchEngine) => void } },
      ) => {
        data.register("with-update", engine(withUpdate, true));
        data.register("without-update", engine(without, false));
      },
      onSearchRecordsCollect: ({ data }: { data: { records: unknown[] } }) => {
        data.records.push({ route: "/pdf/1", title: "Issue", body: records.body });
      },
    } as unknown as DunePlugin["hooks"],
  };
  return { plugin, withUpdate, without };
}
const records = { body: "first text" };

Deno.test(
  "search engines get the change, and one that cannot update gets a rebuild",
  opts,
  async () => {
    const root = await Deno.makeTempDir({ prefix: "dune_test_search_update_" });
    try {
      const write = async (path: string, text: string) => {
        await Deno.mkdir(dirname(join(root, path)), { recursive: true });
        await Deno.writeTextFile(join(root, path), text);
      };
      const page = (title: string) => `---\ntitle: ${title}\n---\n\nBody\n`;
      await write("config/site.yaml", "title: T\nurl: http://localhost\n");
      await write("config/system.yaml", "search:\n  refresh_delay_ms: 0\n");
      for (const n of ["a", "b", "c"]) {
        await write(
          `content/0${n.charCodeAt(0) - 96}.${n}/default.md`,
          page(n),
        );
      }
      const { plugin, withUpdate, without } = spyPlugin();
      const ctx = await bootstrap(root, { plugins: [plugin], buildSearch: true });
      const settle = () => new Promise((r) => setTimeout(r, 150));
      const later = () => new Promise((r) => setTimeout(r, 15));
      assertEquals([withUpdate.builds, without.builds], [1, 1]);

      // Nothing changed: nobody is told anything.
      await ctx.engine.rebuild();
      await settle();
      assertEquals([withUpdate.updates.length, withUpdate.rebuilds.length], [0, 0]);
      assertEquals(without.rebuilds.length, 0);

      // One page edited.
      await later();
      await write("content/01.a/default.md", page("a edited"));
      await ctx.engine.rebuild();
      await settle();
      assertEquals(withUpdate.updates, [{
        upsert: ["01.a/default.md"],
        remove: [],
        pages: 3,
        records: [],
      }]);
      assertEquals(withUpdate.rebuilds.length, 0, "no full rebuild for the engine that can update");
      assertEquals(without.rebuilds, [["01.a/default.md", "02.b/default.md", "03.c/default.md"]]);

      // A page added, one removed, and the injected record changes.
      await later();
      records.body = "second text";
      await write("content/04.d/default.md", page("d"));
      await Deno.remove(join(root, "content/02.b"), { recursive: true });
      await ctx.engine.rebuild();
      await settle();
      const last = withUpdate.updates.at(-1)!;
      assertEquals(last.upsert, ["04.d/default.md"]);
      assertEquals(last.remove, ["02.b/default.md"]);
      assertEquals(last.records, ["/pdf/1"]);
      assertEquals(last.pages, 3);
      ctx.search.close();
    } finally {
      await Deno.remove(root, { recursive: true }).catch(() => {});
    }
  },
);
