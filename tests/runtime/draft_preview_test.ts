/**
 * Editors see and can edit unpublished pages on the site; nobody else does.
 */

import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { dirname, join } from "@std/path";
import { bootstrap } from "../../src/runtime/bootstrap.ts";
import { createDuneApp } from "../../src/runtime/server.ts";
import { createLocalUserStore } from "../../src/auth/user-store.ts";
import { hashPassword } from "../../src/auth/passwords.ts";
import { createStorage } from "../../src/storage/mod.ts";
import type { DunePlugin } from "../../src/hooks/types.ts";

const ORIGIN = "http://localhost";
const PASSWORD = "correct horse battery";
const OPTS = { sanitizeOps: false, sanitizeResources: false };

const TEMPLATE = `/** @jsxImportSource preact */
export default function T({ page, children, collection }: any) {
  return (
    <html>
      <head><title>{page.frontmatter.title}</title></head>
      <body>
        <h1>{page.frontmatter.title}</h1>
        {children}
        <ul>
          {(collection?.items ?? []).map((i: any) => (
            <li>{i.frontmatter.title}{i.frontmatter.published === false ? " [draft]" : ""}</li>
          ))}
        </ul>
      </body>
    </html>
  );
}
`;

/** Records what the response transforms are told about the page. */
const barProbe: DunePlugin = {
  name: "bar-probe",
  version: "1.0.0",
  hooks: {},
  async transformResponse({ response, auth, page }) {
    const body = await response.text();
    const note = auth && page ? `<!--bar ${page.route} draft=${page.draft === true}-->` : "";
    return new Response(body + note, { status: response.status, headers: response.headers });
  },
};

/** Stands in for the inline-edit plugin: reports what core hands it for a save. */
const editProbe: DunePlugin = {
  name: "edit-probe",
  version: "1.0.0",
  hooks: {},
  setup(api) {
    api.capabilities.provide("editor.inline", () => ({
      handleRequest: async (
        _req: Request,
        ctx: { pageFrontmatter(p: string): Promise<Record<string, unknown> | null> },
      ) => Response.json(await ctx.pageFrontmatter("news/secret.md")),
    } as never));
  },
};

type Req = (path: string, init?: RequestInit) => Promise<Response>;
interface Site {
  req: Req;
  /** Cookie of a signed-in user: boss (admin), writer / other (authors), fan (member). */
  as(username: string): Promise<{ headers: { cookie: string } }>;
}

async function withSite(
  files: (ids: Map<string, string>) => Record<string, string>,
  fn: (site: Site) => Promise<void>,
  system = "debug: false\n",
) {
  const root = await Deno.makeTempDir({ prefix: "dune_test_drafts_" });
  try {
    const write = async (path: string, text: string) => {
      await Deno.mkdir(dirname(join(root, path)), { recursive: true });
      await Deno.writeTextFile(join(root, path), text);
    };
    await write(
      "config/site.yaml",
      `title: T\nurl: ${ORIGIN}\nauth:\n  mode: dune\n  providers:\n    password:\n      enabled: true\n`,
    );
    await write("config/system.yaml", system);
    await write("themes/starter/templates/default.tsx", TEMPLATE);
    const users = createLocalUserStore({
      storage: createStorage({ rootDir: root }),
      usersDir: "data/users",
    });
    const passwordHash = await hashPassword(PASSWORD);
    const ids = new Map<string, string>();
    for (
      const [username, role] of [["boss", "admin"], ["writer", "author"], ["other", "author"], [
        "fan",
        "member",
      ]]
    ) {
      const user = await users.create({
        email: `${username}@example.test`,
        username,
        provider: "local",
        passwordHash,
        roles: [role],
      });
      ids.set(username, user.id);
    }
    for (const [path, text] of Object.entries(files(ids))) await write(`content/${path}`, text);

    const ctx = await bootstrap(root, { plugins: [barProbe, editProbe] });
    ctx.config.theme.name = "starter";
    await ctx.engine.switchTheme("starter");
    const { app } = await createDuneApp(ctx, { root, port: 0, dev: false });
    const handler = app.handler();
    const req: Req = (path, init) => handler(new Request(new URL(path, ORIGIN), init));
    await fn({
      req,
      async as(username) {
        const res = await req("/auth/login", {
          method: "POST",
          headers: { "content-type": "application/json", origin: ORIGIN },
          body: JSON.stringify({ identifier: username, password: PASSWORD }),
        });
        assertEquals(res.status, 200);
        await res.body?.cancel();
        return { headers: { cookie: res.headers.get("set-cookie")!.split(";")[0] } };
      },
    });
  } finally {
    await Deno.remove(root, { recursive: true }).catch(() => {});
  }
}

const md = (title: string, extra = "", body = "Text") =>
  `---\ntitle: ${title}\n${extra}---\n\n${body}\n`;

const files = (ids: Map<string, string>) => ({
  "01.home/default.md": md("Home"),
  "news/default.md": md("News", "collection:\n  items:\n    '@self.children': true\n"),
  "news/public.md": md("Public story"),
  "news/secret.md": md(
    "Secret story",
    `published: false\ncreatedBy: ${ids.get("writer")}\n`,
    "zebrawords",
  ),
  "news/later.md": md("Later story", "publish_date: 2999-01-01\n"),
});

const text = async (res: Response) => {
  // The sitemap is served precompressed.
  const body = res.headers.get("content-encoding") === "gzip"
    ? new Response(res.body!.pipeThrough(new DecompressionStream("gzip")))
    : res;
  return [res.status, await body.text()] as const;
};

Deno.test("drafts: 404 and unlisted for visitors and signed-in non-editors", OPTS, async () => {
  await withSite(files, async ({ req, as }) => {
    for (const init of [undefined, await as("fan")]) {
      for (const path of ["/news/secret", "/news/later", "/news/secret/"]) {
        const [status, body] = await text(await req(path, init));
        assertEquals(status, 404, path);
        assert(!body.includes("zebrawords"));
      }
      const [status, list] = await text(await req("/news/", init));
      assertEquals(status, 200);
      assertStringIncludes(list, "Public story");
      assert(!list.includes("Secret story") && !list.includes("Later story"), list);
    }
  });
});

Deno.test("drafts: an editor sees the page, the bar and the container entry", OPTS, async () => {
  await withSite(files, async ({ req, as }) => {
    const boss = await as("boss");
    const res = await req("/news/secret", boss);
    assertEquals(res.headers.get("cache-control"), "private, no-store");
    assertEquals(res.headers.get("x-robots-tag"), "noindex");
    const [status, body] = await text(res);
    assertEquals(status, 200);
    assertStringIncludes(body, "zebrawords");
    assertStringIncludes(body, "<!--bar /news/secret draft=true-->");

    // A scheduled page counts as unpublished and behaves the same.
    assertEquals((await text(await req("/news/later", boss)))[0], 200);

    const list = await req("/news/", boss);
    assertEquals(list.headers.get("cache-control"), "private, no-store");
    assertEquals(list.headers.get("x-robots-tag"), null);
    const html = await list.text();
    assertStringIncludes(html, "Secret story [draft]");
    assertStringIncludes(html, "Later story");
    assertStringIncludes(html, "<!--bar /news/ draft=false-->");
  });
});

Deno.test(
  "drafts: published pages and nothing else for an editor's missing route",
  OPTS,
  async () => {
    await withSite(files, async ({ req, as }) => {
      const boss = await as("boss");
      assertEquals((await text(await req("/news/nothing", boss)))[0], 404);
      const res = await req("/news/public", boss);
      assertEquals(res.headers.get("x-robots-tag"), null);
      assertStringIncludes(await res.text(), "draft=false");
      // Reading only: other methods do not reach a draft.
      const post = await req("/news/secret", {
        method: "POST",
        headers: { ...boss.headers, origin: ORIGIN },
      });
      assertEquals(post.status, 404);
      await post.body?.cancel();
    });
  },
);

Deno.test("drafts: an author sees their own, not another author's", OPTS, async () => {
  await withSite(files, async ({ req, as }) => {
    const writer = await as("writer");
    assertEquals((await text(await req("/news/secret", writer)))[0], 200);
    const [, own] = await text(await req("/news/", writer));
    assertStringIncludes(own, "Secret story");
    assert(!own.includes("Later story"));

    const other = await as("other");
    assertEquals((await text(await req("/news/secret", other)))[0], 404);
    assert(!(await text(await req("/news/", other)))[1].includes("Secret story"));
  });
});

Deno.test("drafts: nothing an editor saw reaches a later visitor", OPTS, async () => {
  await withSite(files, async ({ req, as }) => {
    // Warm the shared cache, let the editor look, then look again anonymously.
    await (await req("/news/")).body?.cancel();
    const boss = await as("boss");
    for (const path of ["/news/", "/news/secret"]) await (await req(path, boss)).body?.cancel();
    const [, list] = await text(await req("/news/"));
    assert(!list.includes("Secret story") && !list.includes("<!--bar"), list);
    assertEquals((await text(await req("/news/secret")))[0], 404);
  });
});

Deno.test("drafts: sitemap, search and the public API stay without them", OPTS, async () => {
  await withSite(files, async ({ req, as }) => {
    const boss = await as("boss");
    await (await req("/news/secret", boss)).body?.cancel();
    for (const path of ["/sitemap.xml", "/api/pages", "/api/search?q=zebrawords"]) {
      for (const init of [undefined, boss]) {
        const [, body] = await text(await req(path, init));
        assert(!body.includes("news/secret"), `${path}: ${body.slice(0, 300)}`);
        // The endpoint answers and knows the published pages, so the absence means something.
        if (path !== "/api/search?q=zebrawords") assertStringIncludes(body, "news/public");
      }
    }
  });
});

Deno.test("drafts: language-prefixed routes", OPTS, async () => {
  await withSite(
    () => ({
      "01.home/default.en.md": md("Home"),
      "notes/default.en.md": md("Notes"),
      "notes/plan.de.md": md("Plan auf Deutsch", "published: false\n"),
    }),
    async ({ req, as }) => {
      assertEquals((await text(await req("/de/notes/plan")))[0], 404);
      const [status, body] = await text(await req("/de/notes/plan", await as("boss")));
      assertEquals(status, 200);
      assertStringIncludes(body, "Plan auf Deutsch");
    },
    "debug: false\nlanguages:\n  supported: [en, de]\n  default: en\n",
  );
});

const BILINGUAL = "debug: false\nlanguages:\n  supported: [en, de]\n  default: en\n";

/** What a path serves: status, whether it is marked as a draft, and the heading. */
async function served(req: Req, path: string, init?: RequestInit) {
  const res = await req(path, init);
  const noindex = res.headers.get("x-robots-tag") === "noindex";
  const [status, body] = await text(res);
  return [status, noindex, body.match(/<h1>(.*?)<\/h1>/)?.[1]];
}

Deno.test("drafts: a draft translation wins over the default-language fallback", OPTS, async () => {
  await withSite(
    (ids) => ({
      "01.home/default.md": md("Home"),
      "02.about/default.md": md("About"),
      "02.about/default.de.md": md(
        "Entwurf",
        `published: false\ncreatedBy: ${ids.get("writer")}\n`,
      ),
    }),
    async ({ req, as }) => {
      for (const who of ["boss", "writer"]) {
        const init = await as(who);
        assertEquals(await served(req, "/de/about/", init), [200, true, "Entwurf"], who);
        // The published default language is untouched.
        assertEquals(await served(req, "/about/", init), [200, false, "About"], who);
        const res = await req("/de/about", init);
        assertEquals([res.status, res.headers.get("location")], [301, "/de/about/"]);
        await res.body?.cancel();
      }
      // Whoever may not see the draft keeps the fallback.
      for (const init of [undefined, await as("fan"), await as("other")]) {
        assertEquals(await served(req, "/de/about/", init), [200, false, "About"]);
      }
      // What the transforms (the editing bar) are told about is the German draft.
      const [, body] = await text(await req("/de/about/", await as("boss")));
      assertStringIncludes(body, "<!--bar /about/ draft=true-->");
    },
    BILINGUAL,
  );
});

Deno.test("drafts: a draft home page is served at / and /<lang>/", OPTS, async () => {
  await withSite(
    () => ({
      "01.home/default.md": md("Home draft", "published: false\n"),
      "01.home/default.de.md": md("Start Entwurf", "published: false\n"),
    }),
    async ({ req, as }) => {
      const boss = await as("boss");
      for (const [path, title] of [["/", "Home draft"], ["/de/", "Start Entwurf"]]) {
        assertEquals(await served(req, path, boss), [200, true, title], path);
        assertEquals((await text(await req(path)))[0], 404, path);
      }
      assertEquals(await served(req, "/de", boss), [200, true, "Start Entwurf"]);
    },
    BILINGUAL,
  );
  // Published home, draft translation: "/<lang>/" shows the editor the draft.
  await withSite(
    () => ({
      "01.home/default.md": md("Home"),
      "01.home/default.de.md": md("Start Entwurf", "published: false\n"),
    }),
    async ({ req, as }) => {
      assertEquals(await served(req, "/de/", await as("boss")), [200, true, "Start Entwurf"]);
      assertEquals(await served(req, "/de/"), [200, false, "Home"]);
      assertEquals(await served(req, "/", await as("boss")), [200, false, "Home"]);
    },
    BILINGUAL,
  );
  // Single-language site.
  await withSite(
    () => ({ "01.home/default.md": md("Home draft", "published: false\n") }),
    async ({ req, as }) => {
      assertEquals(await served(req, "/", await as("boss")), [200, true, "Home draft"]);
      assertEquals((await text(await req("/")))[0], 404);
    },
  );
});

Deno.test("drafts: inline editing reaches a draft", OPTS, async () => {
  await withSite(files, async ({ req, as }) => {
    const boss = await as("boss");
    const res = await req("/api/inline-edit/content/news%2Fsecret.md/commit", {
      method: "POST",
      headers: { ...boss.headers, origin: ORIGIN },
    });
    assertEquals(res.status, 200);
    assertEquals((await res.json()).title, "Secret story");
  });
});
