/**
 * Real WebSocket upgrades through createDuneApp() on a site with a login
 * (duneorg/dune#200).
 *
 * `Deno.upgradeWebSocket()` only takes over the connection of the Request that
 * `Deno.serve` created. The site-user middleware used to replace it, so the
 * server answered 101 and then treated the connection as plain HTTP. A handler
 * called directly cannot show that: these tests listen on a port.
 */

import { assertEquals } from "@std/assert";
import { join } from "@std/path";
import { bootstrap } from "../../src/runtime/bootstrap.ts";
import { createDuneApp } from "../../src/runtime/server.ts";
import type { DunePlugin } from "../../src/hooks/types.ts";
import { requireAuth } from "../../src/auth/api-guard.ts";
import { getUser, USER_HEADER } from "../../src/auth/types.ts";
import { createLocalUserStore } from "../../src/auth/user-store.ts";
import { createSessionManager, createSessionStore } from "../../src/session/mod.ts";
import { createStorage } from "../../src/storage/mod.ts";
import { SITE_COOKIE_NAME } from "../../src/auth/middleware.ts";
import { withSocketAddr } from "../../src/security/rate-limit.ts";

/** Upgrade `req` and send one message as soon as the socket is open. */
function greet(req: Request, message: string): Response {
  const { socket, response } = Deno.upgradeWebSocket(req);
  socket.onopen = () => socket.send(message);
  return response;
}

const plugin: DunePlugin = {
  name: "test-websockets",
  version: "1.0.0",
  hooks: {},
  setup(api) {
    api.capabilities.provide("editor.inline", () => ({
      handleUpgrade: (req: Request, user: { id: string }) => greet(req, user.id),
      handleRequest: () => new Response(null, { status: 204 }),
    } as never));
  },
  publicRoutes: [{
    path: "/plugin-ws",
    handler: (fc: { req: Request }) => greet(fc.req, "plugin"),
  }],
  mount({ app }) {
    app.get("/mounted-ws", (fc) => greet(fc.req, "mounted"));
  },
};

// A TSX content page runs behind the site-user middleware, so it sees the user.
const SOCKET_PAGE = `
export const handler = {
  async GET(req: Request) {
    const guard = await (globalThis as any).__duneTestGuard(req);
    const { socket, response } = Deno.upgradeWebSocket(req);
    socket.onopen = () => socket.send(guard.user?.id ?? "anonymous");
    return response;
  },
};
export default () => null;
`;

interface Site {
  base: string;
  editorId: string;
  cookie: string;
}

async function withSite(fn: (site: Site) => Promise<void>) {
  const root = await Deno.makeTempDir({ prefix: "dune_test_ws_upgrade_" });
  const globals = globalThis as Record<string, unknown>;
  globals.__duneTestGuard = (req: Request) => requireAuth(req, "none");
  try {
    await Deno.mkdir(join(root, "content", "01.home"), { recursive: true });
    await Deno.writeTextFile(
      join(root, "content", "01.home", "default.md"),
      "---\ntitle: Home\n---\n\nHi\n",
    );
    await Deno.mkdir(join(root, "content", "02.socket"), { recursive: true });
    await Deno.writeTextFile(join(root, "content", "02.socket", "page.tsx"), SOCKET_PAGE);
    await Deno.mkdir(join(root, "config"), { recursive: true });
    await Deno.writeTextFile(
      join(root, "config", "site.yaml"),
      "title: Test\nurl: http://localhost\nauth:\n  mode: dune\n",
    );
    const user = await createLocalUserStore({
      storage: createStorage({ rootDir: root }),
      usersDir: "data/users",
    }).create({ email: "editor@example.com", provider: "local", roles: ["editor"] });

    const ctx = await bootstrap(root, { plugins: [plugin] });
    const { app } = await createDuneApp(ctx, { root, port: 0, dev: false });
    const session = await createSessionManager(
      await createSessionStore({
        type: "local",
        storage: ctx.storage,
        sessionsDir: ".dune/admin/site-sessions",
        lifetimeMs: 60_000,
      }),
      60_000,
    ).create(user.id);

    const server = Deno.serve(
      { port: 0, hostname: "127.0.0.1", onListen() {} },
      withSocketAddr(app.handler()),
    );
    try {
      await fn({
        base: `127.0.0.1:${server.addr.port}`,
        editorId: user.id,
        cookie: `${SITE_COOKIE_NAME}=${session.id}`,
      });
    } finally {
      await server.shutdown();
    }
  } finally {
    delete globals.__duneTestGuard;
    await Deno.remove(root, { recursive: true }).catch(() => {});
  }
}

/** Open a socket and return its first message, or "failed" if it never delivers one. */
function firstMessage(
  site: Site,
  path: string,
  headers: Record<string, string> = {},
): Promise<string> {
  return new Promise((resolve) => {
    // Deno accepts request headers here; the DOM typing does not list them.
    const Socket = WebSocket as unknown as new (
      url: string,
      options: { headers: Record<string, string> },
    ) => WebSocket;
    const socket = new Socket(`ws://${site.base}${path}`, {
      headers: { origin: `http://${site.base}`, ...headers },
    });
    let message = "failed";
    const timer = setTimeout(() => socket.close(), 5_000);
    socket.onmessage = (event) => {
      message = String(event.data);
      socket.close();
    };
    socket.onerror = () => {};
    socket.onclose = () => {
      clearTimeout(timer);
      resolve(message);
    };
  });
}

const opts = { sanitizeOps: false, sanitizeResources: false };
const INLINE_EDIT = "/api/inline-edit/ws?path=01.home/default.md";

Deno.test("auth on, anonymous: sockets open and carry no user", opts, async () => {
  await withSite(async (site) => {
    assertEquals(await firstMessage(site, "/socket/"), "anonymous");
    assertEquals(await firstMessage(site, "/plugin-ws"), "plugin");
    assertEquals(await firstMessage(site, "/mounted-ws"), "mounted");
    // Inline editing still refuses a visitor.
    assertEquals(await firstMessage(site, INLINE_EDIT), "failed");
  });
});

Deno.test("auth on, signed in: sockets open and resolve the site user", opts, async () => {
  await withSite(async (site) => {
    const headers = { cookie: site.cookie };
    assertEquals(await firstMessage(site, INLINE_EDIT, headers), site.editorId);
    assertEquals(await firstMessage(site, "/socket/", headers), site.editorId);
    assertEquals(await firstMessage(site, "/plugin-ws", headers), "plugin");
    assertEquals(await firstMessage(site, "/mounted-ws", headers), "mounted");
  });
});

Deno.test("an upgrade carrying x-dune-user is refused", opts, async () => {
  await withSite(async (site) => {
    const forged = { [USER_HEADER]: JSON.stringify({ id: "forged", roles: ["admin"] }) };
    for (const path of [INLINE_EDIT, "/socket/", "/plugin-ws", "/mounted-ws"]) {
      assertEquals(await firstMessage(site, path, forged), "failed", path);
      assertEquals(
        await firstMessage(site, path, { ...forged, cookie: site.cookie }),
        "failed",
        path,
      );
    }
    const res = await fetch(`http://${site.base}/socket/`, {
      headers: { ...forged, upgrade: "websocket" },
    });
    await res.body?.cancel();
    assertEquals(res.status, 400);
  });
});

Deno.test("a plain request still gets x-dune-user from the session only", opts, async () => {
  await withSite(async (site) => {
    const res = await fetch(`http://${site.base}/auth/me`, {
      headers: { [USER_HEADER]: JSON.stringify({ id: "forged", roles: ["admin"] }) },
    });
    await res.body?.cancel();
    assertEquals(res.status, 401);
    assertEquals(getUser(new Request("http://localhost/")), null);
  });
});
