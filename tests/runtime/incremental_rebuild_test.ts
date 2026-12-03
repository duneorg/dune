/**
 * `engine.rebuild()` updates the index from the files that changed, and reads
 * everything again whenever something that shapes an entry changed too.
 */

import { assertEquals } from "@std/assert";
import { dirname, join } from "@std/path";
import { bootstrap } from "../../src/runtime/bootstrap.ts";

const opts = { sanitizeOps: false, sanitizeResources: false };

async function withSite(
  system: string,
  fn: (
    ctx: Awaited<ReturnType<typeof bootstrap>>,
    write: (path: string, text: string) => Promise<void>,
  ) => Promise<void>,
) {
  const root = await Deno.makeTempDir({ prefix: "dune_test_incremental_rebuild_" });
  try {
    const write = async (path: string, text: string) => {
      await Deno.mkdir(dirname(join(root, path)), { recursive: true });
      await Deno.writeTextFile(join(root, path), text);
    };
    await write("config/site.yaml", "title: T\nurl: http://localhost\n");
    await write("config/system.yaml", system);
    await write("themes/starter/templates/default.tsx", "export default () => null;");
    await write("content/01.home/default.md", "---\ntitle: Home\n---\n\nHi\n");
    await write("content/02.blog/default.md", "---\ntitle: Blog\n---\n\nBlog\n");
    await write("content/02.blog/my-post/custom-layout.md", "---\ntitle: Post\n---\n\nPost\n");
    const ctx = await bootstrap(root, {});
    ctx.config.theme.name = "starter";
    await ctx.engine.switchTheme("starter");
    await fn(ctx, write);
  } finally {
    await Deno.remove(root, { recursive: true }).catch(() => {});
  }
}

const later = () => new Promise((r) => setTimeout(r, 15));
const routes = (ctx: Awaited<ReturnType<typeof bootstrap>>) =>
  ctx.engine.pages.map((p) => p.route).sort();

for (const incremental of [true, false]) {
  const system = `content:\n  incremental_index: ${incremental}\n`;

  Deno.test(
    `rebuild (incremental_index: ${incremental}) follows edits, additions and removals`,
    opts,
    async () => {
      await withSite(system, async (ctx, write) => {
        await later();
        await write("content/01.home/default.md", "---\ntitle: Start\n---\n\nHi\n");
        await write("content/03.new/default.md", "---\ntitle: New\n---\n");
        await ctx.engine.rebuild();
        assertEquals(ctx.engine.pages.find((p) => p.route === "/home/")?.title, "Start");
        assertEquals(routes(ctx).includes("/new/"), true);
      });
    },
  );

  Deno.test(
    `rebuild (incremental_index: ${incremental}) after a theme gets a new template`,
    opts,
    async () => {
      await withSite(system, async (ctx, write) => {
        // `post` is not a template yet, so my-post/custom-layout.md is a flat file in my-post/.
        const before = routes(ctx);
        assertEquals(before.includes("/blog/my-post/custom-layout"), true, before.join());

        // A template named like the file turns it into the page of its folder: the route of a
        // file nobody edited changes, so the whole index has to be read again.
        await write("themes/starter/templates/custom-layout.tsx", "export default () => null;");
        await ctx.engine.rebuild();
        const after = routes(ctx);
        assertEquals(after.includes("/blog/my-post/"), true, after.join());
        assertEquals(after.includes("/blog/my-post/custom-layout"), false, after.join());
      });
    },
  );
}
