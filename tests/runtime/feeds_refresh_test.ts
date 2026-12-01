/**
 * `/sitemap.xml`, `/feed.xml` and `/atom.xml` follow `engine.rebuild()` on a
 * production server. They used to be built once at startup, so a page published
 * at runtime was missing from them until the process restarted.
 */

import { assert, assertEquals } from "@std/assert";
import { join } from "@std/path";
import { bootstrap } from "../../src/runtime/bootstrap.ts";
import { createDuneApp } from "../../src/runtime/server.ts";
import type { DunePlugin } from "../../src/hooks/types.ts";

const opts = { sanitizeOps: false, sanitizeResources: false };

async function writePage(root: string, dir: string, title: string) {
  await Deno.mkdir(join(root, "content", dir), { recursive: true });
  await Deno.writeTextFile(
    join(root, "content", dir, "default.md"),
    `---\ntitle: ${title}\ndate: 2026-01-01\npublished: true\n---\n\nBody of ${title}\n`,
  );
}

async function withSite(
  plugins: DunePlugin[],
  fn: (
    ctx: Awaited<ReturnType<typeof bootstrap>>,
    root: string,
    fetchText: (path: string) => Promise<string>,
  ) => Promise<void>,
) {
  const root = await Deno.makeTempDir({ prefix: "dune_test_feeds_refresh_" });
  try {
    await Deno.mkdir(join(root, "config"), { recursive: true });
    await Deno.writeTextFile(
      join(root, "config", "site.yaml"),
      "title: T\nurl: http://localhost\n",
    );
    await writePage(root, "01.home", "Home");
    await writePage(root, "02.first", "First post");
    const ctx = await bootstrap(root, { plugins });
    const { app } = await createDuneApp(ctx, { root, port: 0, dev: false });
    const handler = app.handler();
    const fetchText = async (path: string) => {
      const res = await handler(new Request(`http://localhost${path}`));
      assertEquals(res.status, 200, path);
      if (res.headers.get("content-encoding") !== "gzip") return await res.text();
      return await new Response(res.body!.pipeThrough(new DecompressionStream("gzip"))).text();
    };
    await fn(ctx, root, fetchText);
  } finally {
    await Deno.remove(root, { recursive: true }).catch(() => {});
  }
}

const ROUTES = ["/sitemap.xml", "/feed.xml", "/atom.xml"];

Deno.test("production feeds and sitemap list a page published before a rebuild", opts, async () => {
  await withSite([], async (ctx, root, fetchText) => {
    for (const path of ROUTES) {
      const xml = await fetchText(path);
      assert(xml.includes("/first/"), `${path} lists the first page`);
      assert(!xml.includes("/second/"), `${path} does not list a page that does not exist yet`);
    }

    await writePage(root, "03.second", "Second post");
    await ctx.engine.rebuild();

    for (const path of ROUTES) {
      assert((await fetchText(path)).includes("/second/"), `${path} lists the new page`);
    }
  });
});

Deno.test("production feeds and sitemap drop a page removed before a rebuild", opts, async () => {
  await withSite([], async (ctx, root, fetchText) => {
    await writePage(root, "03.second", "Second post");
    await ctx.engine.rebuild();
    await Deno.remove(join(root, "content", "03.second"), { recursive: true });
    await ctx.engine.rebuild();

    for (const path of ROUTES) {
      assert(!(await fetchText(path)).includes("/second/"), path);
    }
  });
});

Deno.test(
  "production feeds refresh even when a plugin's onRebuild handler throws",
  opts,
  async () => {
    const broken: DunePlugin = {
      name: "broken-on-rebuild",
      version: "1.0.0",
      hooks: {
        onRebuild: () => {
          throw new Error("boom");
        },
      },
    };
    await withSite([broken], async (ctx, root, fetchText) => {
      await writePage(root, "03.second", "Second post");
      await ctx.engine.rebuild();
      for (const path of ROUTES) {
        assert((await fetchText(path)).includes("/second/"), path);
      }
    });
  },
);
