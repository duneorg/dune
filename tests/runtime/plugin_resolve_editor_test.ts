/**
 * `runtime.resolveEditor()`: a plugin's own route identifies the editor, although
 * plugin public routes are registered before the site login's middleware.
 */

import { assertEquals } from "@std/assert";
import { join } from "@std/path";
import { bootstrap } from "../../src/runtime/bootstrap.ts";
import { createDuneApp } from "../../src/runtime/server.ts";
import { createLocalUserStore } from "../../src/auth/user-store.ts";
import { hashPassword } from "../../src/auth/passwords.ts";
import { createStorage } from "../../src/storage/mod.ts";
import type { DunePlugin } from "../../src/hooks/types.ts";
import type { PluginRuntime } from "../../src/plugin-api/runtime.ts";

const ORIGIN = "http://localhost";
const PASSWORD = "correct horse battery";
const OPTS = { sanitizeOps: false, sanitizeResources: false };

/** A plugin whose public route reports what `resolveEditor()` says about the caller. */
function probe(extra: Partial<DunePlugin> = {}): DunePlugin {
  let runtime: PluginRuntime;
  return {
    name: "probe",
    version: "1.0.0",
    hooks: {},
    mount(api) {
      runtime = api.runtime;
    },
    publicRoutes: [{
      method: "ALL",
      path: "/probe",
      handler: async (ctx) => {
        const r = await runtime.resolveEditor(ctx.req);
        if (!r.ok) return Response.json({ status: r.status });
        return Response.json({
          status: 200,
          username: r.editor.username,
          source: r.editor.source,
          relation: r.editor.relation,
          create: await r.can("pages.create"),
          users: await r.can("users.update"),
        });
      },
    }],
    ...extra,
  };
}

type Request_ = (path: string, init?: RequestInit) => Promise<Response>;

async function withSite(
  plugins: DunePlugin[],
  fn: (req: Request_, ids: Map<string, string>) => Promise<void>,
) {
  const root = await Deno.makeTempDir({ prefix: "dune_test_resolve_editor_" });
  try {
    await Deno.mkdir(join(root, "content", "01.home"), { recursive: true });
    await Deno.writeTextFile(
      join(root, "content", "01.home", "default.md"),
      "---\ntitle: Home\n---\n\nHello\n",
    );
    await Deno.mkdir(join(root, "config"), { recursive: true });
    await Deno.writeTextFile(
      join(root, "config", "site.yaml"),
      `title: T\nurl: ${ORIGIN}\nauth:\n  mode: dune\n  providers:\n    password:\n      enabled: true\n`,
    );
    await Deno.writeTextFile(join(root, "config", "system.yaml"), "debug: false\n");
    const users = createLocalUserStore({
      storage: createStorage({ rootDir: root }),
      usersDir: "data/users",
    });
    const passwordHash = await hashPassword(PASSWORD);
    const ids = new Map<string, string>();
    for (const [username, role] of [["boss", "admin"], ["writer", "author"], ["fan", "member"]]) {
      const user = await users.create({
        email: `${username}@example.test`,
        username,
        provider: "local",
        passwordHash,
        roles: [role],
      });
      ids.set(username, user.id);
    }
    const ctx = await bootstrap(root, { plugins });
    const { app } = await createDuneApp(ctx, { root, port: 0, dev: false });
    const handler = app.handler();
    await fn((path, init) => handler(new Request(new URL(path, ORIGIN), init)), ids);
  } finally {
    await Deno.remove(root, { recursive: true }).catch(() => {});
  }
}

async function login(req: Request_, identifier: string): Promise<string> {
  const res = await req("/auth/login", {
    method: "POST",
    headers: { "content-type": "application/json", origin: ORIGIN },
    body: JSON.stringify({ identifier, password: PASSWORD }),
  });
  assertEquals(res.status, 200);
  await res.body?.cancel();
  return res.headers.get("set-cookie")!.split(";")[0];
}

const ask = async (req: Request_, init?: RequestInit) => await (await req("/probe", init)).json();

Deno.test(
  "resolveEditor: a site user with edit rights resolves in a plugin route",
  OPTS,
  async () => {
    await withSite([probe()], async (req) => {
      const boss = await ask(req, { headers: { cookie: await login(req, "boss") } });
      assertEquals(boss, {
        status: 200,
        username: "boss",
        source: "site",
        relation: "admin",
        create: true,
        users: true,
      });
      const writer = await ask(req, { headers: { cookie: await login(req, "writer") } });
      assertEquals([writer.relation, writer.users], ["author", false]);
    });
  },
);

Deno.test(
  "resolveEditor: 403 without edit rights, 401 without or after a session",
  OPTS,
  async () => {
    await withSite([probe()], async (req) => {
      assertEquals(await ask(req, { headers: { cookie: await login(req, "fan") } }), {
        status: 403,
      });
      assertEquals(await ask(req), { status: 401 });
      assertEquals(await ask(req, { headers: { cookie: "dune_auth=nonsense" } }), { status: 401 });
      const cookie = await login(req, "boss");
      await (await req("/auth/logout", { headers: { cookie } })).body?.cancel();
      assertEquals(await ask(req, { headers: { cookie } }), { status: 401 });
    });
  },
);

Deno.test("resolveEditor: a forged user header is ignored", OPTS, async () => {
  await withSite([probe()], async (req) => {
    const forged = JSON.stringify({ id: "x", roles: ["admin"] });
    assertEquals(await ask(req, { headers: { "x-dune-user": forged } }), { status: 401 });
  });
});

Deno.test("resolveEditor: mutating requests must be same-origin", OPTS, async () => {
  await withSite([probe()], async (req) => {
    const cookie = await login(req, "boss");
    const post = (headers: Record<string, string>) =>
      ask(req, { method: "POST", headers: { cookie, ...headers } });
    assertEquals((await post({ origin: ORIGIN })).status, 200);
    assertEquals((await post({ "sec-fetch-site": "same-origin" })).status, 200);
    assertEquals(await post({ origin: "http://evil.example" }), { status: 403 });
    assertEquals(await post({ "sec-fetch-site": "same-site" }), { status: 403 });
    assertEquals(await post({}), { status: 403 });
  });
});

/** Signs in whoever sends the `adm` cookie as the user id in it, as an admin package would. */
const sessionPlugin: DunePlugin = {
  name: "test-session",
  version: "1.0.0",
  hooks: {},
  setup(api) {
    api.capabilities.provide("editor.session", () => ({
      sessionCookies: ["adm"],
      authenticate: (r: Request) => {
        const id = r.headers.get("cookie")?.match(/(?:^|; )adm=([^;]+)/)?.[1];
        return Promise.resolve(
          id
            ? { authenticated: true, user: { id, username: "root", roles: [] } }
            : { authenticated: false },
        );
      },
    } as never));
  },
};

Deno.test("resolveEditor: an editor.session user resolves, decided by authz", OPTS, async () => {
  await withSite([sessionPlugin, probe()], async (req, ids) => {
    const as = (id: string) => ask(req, { headers: { cookie: `adm=${id}` } });
    const boss = await as(ids.get("boss")!);
    assertEquals([boss.source, boss.relation, boss.create], ["session", "admin", true]);
    assertEquals(await as(ids.get("fan")!), { status: 403 });
    assertEquals(await as("nobody"), { status: 403 });
  });
});
