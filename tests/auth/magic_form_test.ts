/**
 * The magic-link form as a browser submits it: LoginForm → POST /auth/magic/send
 * → emailed link → GET /auth/magic (#179).
 */

import { assertEquals, assertStringIncludes } from "@std/assert";
import { dirname, join } from "@std/path";
import { h } from "preact";
import { render } from "preact-render-to-string";
import { bootstrap } from "../../src/runtime/bootstrap.ts";
import { createDuneApp } from "../../src/runtime/server.ts";
import { logger } from "../../src/core/logger.ts";
import LoginForm from "../../src/ui/LoginForm.tsx";
import { createAuthRoutes } from "../../src/auth/routes.ts";
import { createSiteAuthMiddleware } from "../../src/auth/middleware.ts";
import { createLocalUserStore } from "../../src/auth/user-store.ts";
import { createSessionManager, createSessionStore } from "../../src/session/mod.ts";

const ORIGIN = "http://localhost";

Deno.test(
  "magic link: LoginForm's form post is accepted by the served site, same-origin only",
  { sanitizeOps: false, sanitizeResources: false },
  async () => {
    const root = await Deno.makeTempDir({ prefix: "dune_test_magic_form_" });
    // Without an email provider the link is logged; it is truncated, so catch it at send time.
    const sent: string[] = [];
    let restoreLog = () => {};
    const prevSecret = Deno.env.get("DUNE_AUTH_SECRET");
    Deno.env.set("DUNE_AUTH_SECRET", "test-secret-test-secret-test-secret");
    try {
      const files: Record<string, string> = {
        "content/01.home/default.md": "---\ntitle: Home\n---\nhi\n",
        "config/site.yaml":
          `title: T\nurl: ${ORIGIN}\nauth:\n  mode: dune\n  providers:\n    magic_link:\n      enabled: true\n`,
        "config/system.yaml": "debug: false\n",
      };
      for (const [rel, data] of Object.entries(files)) {
        await Deno.mkdir(dirname(join(root, rel)), { recursive: true });
        await Deno.writeTextFile(join(root, rel), data);
      }
      const ctx = await bootstrap(root, {});
      const { app } = await createDuneApp(ctx, { root, port: 0, dev: false });
      const handler = app.handler();
      // Patched after startup, which reconfigures the logger.
      const info = logger.info;
      logger.info = (event: string, data?: Record<string, unknown>) => {
        if (event === "auth.magic_link.dev") sent.push(String(data?.link));
        return info.call(logger, event, data);
      };
      restoreLog = () => logger.info = info;

      const html = render(h(LoginForm, { providers: ["magic"], redirectTo: "/p" }));
      const action = html.match(/action="([^"]+)"/)![1];
      const post = (fields: Record<string, string>, origin = ORIGIN) =>
        handler(
          new Request(new URL(action, ORIGIN), {
            method: "POST",
            headers: { origin, "content-type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams(fields),
          }),
        );

      const evil = await post({ email: "a@example.test" }, "http://evil.example");
      assertEquals(evil.status, 403);
      await evil.body?.cancel();

      const bad = await post({ email: "nope" });
      assertEquals(bad.status, 400);
      assertStringIncludes(await bad.text(), "Invalid email address");
      assertEquals(sent.length, 0);

      const ok = await post({ email: "a@example.test", next: "/p" });
      assertEquals(ok.status, 200);
      assertStringIncludes(await ok.text(), "Check your email");
      assertEquals(sent.length, 1);
    } finally {
      restoreLog();
      if (prevSecret === undefined) Deno.env.delete("DUNE_AUTH_SECRET");
      else Deno.env.set("DUNE_AUTH_SECRET", prevSecret);
      await Deno.remove(root, { recursive: true }).catch(() => {});
    }
  },
);

Deno.test("magic link: the emailed link carries a safe next, and following it lands there", async () => {
  const files = new Map<string, string>();
  const storage = {
    read: (p: string) => Promise.resolve(new TextEncoder().encode(files.get(p)!)),
    readText: (p: string) =>
      files.has(p) ? Promise.resolve(files.get(p)!) : Promise.reject(new Deno.errors.NotFound(p)),
    write: (p: string, d: string | Uint8Array) => {
      files.set(p, typeof d === "string" ? d : new TextDecoder().decode(d));
      return Promise.resolve();
    },
    exists: (p: string) => Promise.resolve(files.has(p)),
    delete: (p: string) => Promise.resolve(void files.delete(p)),
    list: () => Promise.resolve([]),
    // deno-lint-ignore no-explicit-any
  } as any;
  const userStore = createLocalUserStore({ storage, usersDir: "data/users" });
  const sessions = createSessionManager(
    await createSessionStore({
      type: "local",
      storage,
      sessionsDir: "data/sessions",
      lifetimeMs: 60_000,
    }),
    60_000,
  );
  const mails: string[] = [];
  const routes = createAuthRoutes({
    userStore,
    middleware: createSiteAuthMiddleware({ userStore, sessions, secure: false }),
    providers: new Map(),
    magicLinkEnabled: true,
    magicLinkSecret: "test-secret",
    siteUrl: ORIGIN,
    mode: "dune",
    sendEmail: (_to, _subject, text) => {
      mails.push(text);
      return Promise.resolve();
    },
  });

  const send = async (next: string) => {
    const res = await routes.magicSend(
      new Request(`${ORIGIN}/auth/magic/send`, {
        method: "POST",
        headers: { origin: ORIGIN, "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ email: "a@example.test", next }),
      }),
    );
    assertEquals(res.status, 200);
    await res.body?.cancel();
    return new URL(mails.at(-1)!.match(/https?:\/\/\S+/)![0]);
  };

  const link = await send("/p?x=1");
  assertEquals(link.searchParams.get("next"), "/p?x=1");
  const res = await routes.magicVerify(new Request(link));
  assertEquals([res.status, res.headers.get("location")], [302, "/p?x=1"]);

  // An off-site target never makes it into the email.
  assertEquals((await send("https://evil.example/")).searchParams.has("next"), false);
});
