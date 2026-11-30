/**
 * Real WebSocket upgrades through MultisiteManager.handle().
 *
 * `Deno.upgradeWebSocket()` only takes over the connection of the Request that
 * `Deno.serve` created, so a prefix-routed site must not be handed a rebuilt
 * one. A handler called directly cannot show that: these tests listen on a port.
 */

import { assertEquals } from "@std/assert";
import { dirname, join } from "@std/path";
import { MultisiteManager } from "../../src/multisite/manager.ts";

/** Sends the URL path and query the handler saw as soon as the socket is open. */
const PLUGIN = `
function greet(req) {
  const url = new URL(req.url);
  const { socket, response } = Deno.upgradeWebSocket(req);
  socket.onopen = () => socket.send(url.pathname + url.search);
  return response;
}
export default {
  name: "ws",
  version: "1.0.0",
  hooks: {},
  setup() {},
  publicRoutes: [{ path: "/plugin-ws", handler: (fc) => greet(fc.req) }],
  mount({ app }) {
    app.get("/mounted-ws", (fc) => greet(fc.req));
  },
};
`;

const SOCKET_PAGE = `
export const handler = {
  GET(req: Request) {
    const url = new URL(req.url);
    const { socket, response } = Deno.upgradeWebSocket(req);
    socket.onopen = () => socket.send(url.pathname + url.search);
    return response;
  },
};
export default () => null;
`;

/** Open a socket and return its first message, or "failed" if it never delivers one. */
function firstMessage(url: string, headers: Record<string, string> = {}): Promise<string> {
  return new Promise((resolve) => {
    // Deno accepts request headers here; the DOM typing does not list them.
    const Socket = WebSocket as unknown as new (
      url: string,
      options: { headers: Record<string, string> },
    ) => WebSocket;
    const socket = new Socket(url, { headers });
    let message = "failed";
    const timer = setTimeout(() => socket.close(), 3_000);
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

Deno.test(
  "multisite: sockets open on prefix-routed and unprefixed sites",
  { sanitizeOps: false, sanitizeResources: false },
  async () => {
    const root = await Deno.makeTempDir({ prefix: "dune_test_multisite_ws_" });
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
          `title: ${site}\nurl: http://localhost\nplugins:\n  - src: ./plugins/ws.js\n`,
        );
        await write(`${site}/plugins/ws.js`, PLUGIN);
        await write(`${site}/content/01.home/default.md`, "---\ntitle: Home\n---\n\nhi\n");
        await write(`${site}/content/02.socket/page.tsx`, SOCKET_PAGE);
        await write(
          `${site}/deno.json`,
          `{"compilerOptions":{"jsx":"react-jsx","jsxImportSource":"preact"}}`,
        );
      }

      await manager.init(root, { port: 0 });
      const server = Deno.serve(
        { port: 0, hostname: "127.0.0.1", onListen() {} },
        (req, info) => manager.handle(req, info),
      );
      try {
        const base = `ws://127.0.0.1:${server.addr.port}`;
        for (const route of ["/plugin-ws", "/mounted-ws", "/socket/"]) {
          for (const prefix of ["", "/b"]) {
            assertEquals(
              await firstMessage(`${base}${prefix}${route}?q=1`),
              `${route}?q=1`,
              `${prefix}${route}`,
            );
          }
          // The header cannot be stripped from the original Request, so a
          // client that sends it never gets a socket on a prefixed site.
          const forged = { "x-dune-user": JSON.stringify({ id: "forged" }) };
          assertEquals(await firstMessage(`${base}/b${route}`, forged), "failed", route);
        }

        // Plain requests to the prefixed site are still routed with it stripped.
        const res = await fetch(`http://127.0.0.1:${server.addr.port}/b/`);
        await res.body?.cancel();
        assertEquals(res.status, 200);
      } finally {
        await server.shutdown();
      }
    } finally {
      manager.stop();
      Deno.chdir(cwd);
      await Deno.remove(root, { recursive: true }).catch(() => {});
    }
  },
);

Deno.test("multisite: only a clean upgrade keeps its Request object", () => {
  const manager = new MultisiteManager();
  const entry = { id: "b", root: ".", pathPrefix: "/b" };
  const adjust = (init: RequestInit) => {
    const req = new Request("http://localhost/b/ws?q=1", init);
    const next = manager.adjustRequest(req, entry);
    assertEquals(next.url, "http://localhost/ws?q=1");
    return next === req;
  };

  assertEquals(adjust({ headers: { upgrade: "WebSocket" } }), true);
  assertEquals(adjust({}), false);
  assertEquals(adjust({ method: "POST", headers: { upgrade: "websocket" } }), false);
  assertEquals(adjust({ headers: { upgrade: "websocket", "x-dune-user": "{}" } }), false);
});
