/**
 * The `editor.inline` provider gets the authoring service with the request's
 * editor already applied, for a site login and for the permissions of each
 * relation alike.
 */

import { assertEquals } from "@std/assert";
import { dirname, join } from "@std/path";
import { bootstrap } from "../../src/runtime/bootstrap.ts";
import { createDuneApp } from "../../src/runtime/server.ts";
import { createLocalUserStore } from "../../src/auth/user-store.ts";
import { hashPassword } from "../../src/auth/passwords.ts";
import { createStorage } from "../../src/storage/mod.ts";
import type { DunePlugin } from "../../src/hooks/types.ts";
import { isAuthoringError } from "../../src/authoring/mod.ts";
import type { BoundAuthoring } from "../../src/authoring/types.ts";

const ORIGIN = "http://localhost";
const PASSWORD = "correct horse battery";
const opts = { sanitizeOps: false, sanitizeResources: false };

/** Stands in for the inline-edit plugin: runs one authoring call per request path. */
const provider: DunePlugin = {
  name: "authoring-probe",
  version: "1.0.0",
  hooks: {},
  setup(api) {
    api.capabilities.provide("editor.inline", () => ({
      handleUpgrade: () => new Response(null, { status: 204 }),
      handleRequest: async (
        req: Request,
        ctx: { path: string; authoring: BoundAuthoring },
      ) => {
        try {
          if (ctx.path === "create") {
            return Response.json(
              await ctx.authoring.createPage({ parent: null, title: "From the route" }),
              { status: 201 },
            );
          }
          if (ctx.path === "remove") {
            await ctx.authoring.removeMedia({ page: "01.home/default.md", name: "x.pdf" });
            return Response.json({ ok: true });
          }
          if (ctx.path === "run") {
            return Response.json({
              value: await ctx.authoring.run("pages.update", () => Promise.resolve(req.method)),
            });
          }
          return new Response("no", { status: 404 });
        } catch (err) {
          if (isAuthoringError(err)) {
            return Response.json({ error: err.message }, { status: err.status });
          }
          throw err;
        }
      },
    } as never));
  },
};

async function withSite(
  fn: (
    post: (path: string, as?: string) => Promise<Response>,
    root: string,
  ) => Promise<void>,
) {
  const root = await Deno.makeTempDir({ prefix: "dune_test_inline_authoring_" });
  try {
    const write = async (path: string, text: string) => {
      await Deno.mkdir(dirname(join(root, path)), { recursive: true });
      await Deno.writeTextFile(join(root, path), text);
    };
    await write(
      "config/site.yaml",
      `title: T\nurl: ${ORIGIN}\nauth:\n  mode: dune\n  providers:\n    password:\n      enabled: true\n`,
    );
    await write("content/01.home/default.md", "---\ntitle: Home\n---\n\nHi\n");
    const users = createLocalUserStore({
      storage: createStorage({ rootDir: root }),
      usersDir: "data/users",
    });
    const passwordHash = await hashPassword(PASSWORD);
    for (const [username, role] of [["boss", "admin"], ["writer", "author"], ["fan", "member"]]) {
      await users.create({
        email: `${username}@example.test`,
        username,
        provider: "local",
        passwordHash,
        roles: [role],
      });
    }
    const ctx = await bootstrap(root, { plugins: [provider] });
    const { app } = await createDuneApp(ctx, { root, port: 0, dev: false });
    const handler = app.handler();
    const login = async (username: string) => {
      const res = await handler(
        new Request(new URL("/auth/login", ORIGIN), {
          method: "POST",
          headers: { "content-type": "application/json", origin: ORIGIN },
          body: JSON.stringify({ identifier: username, password: PASSWORD }),
        }),
      );
      assertEquals(res.status, 200);
      await res.body?.cancel();
      return res.headers.get("set-cookie")!.split(";")[0];
    };
    await fn(async (path, as) =>
      handler(
        new Request(new URL(`/api/inline-edit/${path}`, ORIGIN), {
          method: "POST",
          headers: { origin: ORIGIN, ...(as ? { cookie: await login(as) } : {}) },
        }),
      ), root);
  } finally {
    await Deno.remove(root, { recursive: true }).catch(() => {});
  }
}

Deno.test(
  "the provider's request context carries the authoring service for the editor",
  opts,
  async () => {
    await withSite(async (post, root) => {
      // An author creates a page: allowed, a draft, stamped with their id.
      const created = await post("create", "writer");
      assertEquals(created.status, 201);
      const page = await created.json() as { sourcePath: string; published: boolean };
      assertEquals(page.published, false);
      const text = await Deno.readTextFile(join(root, "content", page.sourcePath));
      assertEquals(/^createdBy: \S+$/m.test(text), true);
      assertEquals(/^published: false$/m.test(text), true);

      // An author does not hold media.delete: the service refuses, the route reports it.
      assertEquals((await post("remove", "writer")).status, 403);
      // The admin does, and gets as far as the missing file.
      assertEquals((await post("remove", "boss")).status, 404);

      const ran = await post("run", "boss");
      assertEquals((await ran.json()).value, "POST");
    });
  },
);

Deno.test("a visitor and a member never reach the provider", opts, async () => {
  await withSite(async (post) => {
    assertEquals((await post("create")).status, 401);
    assertEquals((await post("create", "fan")).status, 403);
  });
});
