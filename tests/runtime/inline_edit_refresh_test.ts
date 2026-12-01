/**
 * A page saved through `/api/inline-edit/*` is served with its new content on a
 * production server. The `editor.inline` provider writes the file; core
 * rebuilds the index before it answers, so a reload right after the save shows
 * the newwording. Before, the engine kept serving the cached page until something
 * else rebuilt.
 */

import { assert, assertEquals } from "@std/assert";
import { join } from "@std/path";
import { bootstrap } from "../../src/runtime/bootstrap.ts";
import { createDuneApp } from "../../src/runtime/server.ts";
import type { DunePlugin } from "../../src/hooks/types.ts";
import { createLocalUserStore } from "../../src/auth/user-store.ts";
import { createSessionManager, createSessionStore } from "../../src/session/mod.ts";
import { createStorage } from "../../src/storage/mod.ts";
import { SITE_COOKIE_NAME } from "../../src/auth/middleware.ts";

const opts = { sanitizeOps: false, sanitizeResources: false };

const page = (body: string) => `---\ntitle: Home\n---\n\n${body}\n`;

interface Site {
  /** Rendered home page, as an anonymous visitor gets it. */
  view(): Promise<string>;
  /** Send an inline-edit request as a signed-in editor. */
  edit(method: string, path: string): Promise<Response>;
  rebuilds(): number;
}

/**
 * A production site whose `editor.inline` provider writes `newwording` into the
 * home page on `commit`, and refuses (409, nothing written) on `refuse`.
 */
async function withSite(systemYaml: string, fn: (site: Site) => Promise<void>) {
  const root = await Deno.makeTempDir({ prefix: "dune_test_inline_edit_refresh_" });
  try {
    const pagePath = join(root, "content", "01.home", "default.md");
    await Deno.mkdir(join(root, "content", "01.home"), { recursive: true });
    await Deno.writeTextFile(pagePath, page("oldwording"));
    await Deno.mkdir(join(root, "config"), { recursive: true });
    await Deno.writeTextFile(join(root, "config", "system.yaml"), systemYaml);
    await Deno.writeTextFile(
      join(root, "config", "site.yaml"),
      "title: Test\nurl: http://localhost\nauth:\n  mode: dune\n",
    );
    const userStore = createLocalUserStore({
      storage: createStorage({ rootDir: root }),
      usersDir: "data/users",
    });
    const user = await userStore.create({
      email: "editor@example.com",
      provider: "local",
      roles: ["editor"],
    });

    const inlineEdit: DunePlugin = {
      name: "test-inline-edit",
      version: "1.0.0",
      hooks: {},
      setup(api) {
        api.capabilities.provide("editor.inline", () => ({
          handleRequest: async (_req: Request, ctx: { path: string }) => {
            if (ctx.path === "refuse") return Response.json({ error: "no" }, { status: 409 });
            if (ctx.path === "commit") await Deno.writeTextFile(pagePath, page("newwording"));
            return Response.json({ ok: true });
          },
        } as never));
      },
    };

    const ctx = await bootstrap(root, { plugins: [inlineEdit] });
    let rebuilds = 0;
    ctx.engine.onRebuilt(() => {
      rebuilds++;
    });
    const { app } = await createDuneApp(ctx, { root, port: 0, dev: false });
    const handler = app.handler();
    const sessions = createSessionManager(
      await createSessionStore({
        type: "local",
        storage: ctx.storage,
        sessionsDir: ".dune/admin/site-sessions",
        lifetimeMs: 60_000,
      }),
      60_000,
    );
    const cookie = `${SITE_COOKIE_NAME}=${(await sessions.create(user.id)).id}`;

    await fn({
      view: async () => await (await handler(new Request("http://localhost/"))).text(),
      edit: async (method, path) => {
        const res = await handler(
          new Request(`http://localhost/api/inline-edit/${path}`, {
            method,
            headers: { cookie, origin: "http://localhost" },
          }),
        );
        await res.body?.cancel();
        return res;
      },
      rebuilds: () => rebuilds,
    });
  } finally {
    await Deno.remove(root, { recursive: true }).catch(() => {});
  }
}

for (
  const [name, systemYaml] of [
    ["default config", ""],
    ["page cache on", "page_cache:\n  enabled: true\n  ttl: 600\n"],
  ]
) {
  Deno.test(`an inline-edit save is served right away (${name})`, opts, async () => {
    await withSite(systemYaml, async ({ view, edit }) => {
      assert((await view()).includes("oldwording"));
      assertEquals((await edit("POST", "commit")).status, 200);
      assert((await view()).includes("newwording"), "the saved text is served");
    });
  });
}

Deno.test("a read or a refused inline-edit request does not rebuild", opts, async () => {
  await withSite("", async ({ edit, rebuilds }) => {
    assertEquals((await edit("GET", "status")).status, 200);
    assertEquals((await edit("POST", "refuse")).status, 409);
    assertEquals(rebuilds(), 0);
    assertEquals((await edit("PATCH", "fields")).status, 200);
    assertEquals(rebuilds(), 1);
  });
});
