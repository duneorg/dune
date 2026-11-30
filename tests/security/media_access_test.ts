/**
 * Co-located media: only media files are served, access is decided on the file
 * actually read, and media follows its pages' publication state and roles.
 */

import { assertEquals } from "@std/assert";
import { dirname, join } from "@std/path";
import { bootstrap } from "../../src/runtime/bootstrap.ts";
import { createDuneApp } from "../../src/runtime/server.ts";
import { buildStatic } from "../../src/ssg/builder.ts";
import { createLocalUserStore } from "../../src/auth/user-store.ts";
import { createSessionManager, createSessionStore } from "../../src/session/mod.ts";
import { createStorage } from "../../src/storage/mod.ts";
import { SITE_COOKIE_NAME } from "../../src/auth/middleware.ts";

const opts = { sanitizeOps: false, sanitizeResources: false };

/** A 1x1 PNG, so image processing has something real to work on. */
const PNG = Uint8Array.from(
  atob(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC",
  ),
  (c) => c.charCodeAt(0),
);

const page = (frontmatter: string) => `---\n${frontmatter}\n---\nbody\n`;

const CONTENT: Record<string, string | Uint8Array> = {
  "root.pdf": "ROOT",
  ".env": "TOKEN=x",
  ".git/config": "[remote]",
  ".git/a.pdf": "GIT",
  "_drafts/n.pdf": "DRAFTS",
  "01.home/default.md": page("title: Home"),
  "01.home/.hidden.pdf": "HIDDEN",
  "01.home/notes.log": "NOTES",
  "01.home/pic.png": PNG,
  "01.home/pic.png.meta.yaml": "alt: x\n",
  "01.home/my file.pdf": "SPACE",
  "01.home/über.pdf": "NFD",
  "02.draft/default.md": page("title: Draft\npublished: false"),
  "02.draft/a.pdf": "DRAFT",
  "02.draft/a.png": PNG,
  "02.draft/files/deep.pdf": "DEEP",
  "02.draft/_hero/hero.md": page("title: Hero"),
  "02.draft/_hero/h.pdf": "HERO",
  "03.future/default.md": page("title: Future\npublish_date: 2099-01-01"),
  "03.future/a.pdf": "FUTURE",
  "04.expired/default.md": page("title: Expired\nunpublish_date: 2000-01-01"),
  "04.expired/a.pdf": "EXPIRED",
  "05.review/default.md": page("title: Review\nstatus: in_review"),
  "05.review/a.pdf": "REVIEW",
  "06.members/default.md": page("title: Members\nroles: member"),
  "06.members/a.pdf": "MEMBERS",
  "06.members/a.png": PNG,
  "07.folder/default.md": page("title: Renamed\nslug: renamed\nroles: member"),
  "07.folder/a.pdf": "RENAMED",
  "08.live/default.md": page("title: Live"),
  "08.live/a.pdf": "LIVE",
  "08.live/_hero/hero.md": page("title: Hero"),
  "08.live/_hero/h.pdf": "LIVEHERO",
  "articles/pub.md": page("title: Pub"),
  "articles/hidden.md": page("title: Hidden\npublished: false"),
  "articles/shared.pdf": "SHARED",
  "unlisted/one.md": page("title: One\npublished: false"),
  "unlisted/two.md": page("title: Two\npublished: false"),
  "unlisted/a.pdf": "UNLISTED",
};

/** Requests that must reveal nothing to an anonymous visitor. */
const REFUSED = [
  // not media files
  "/content-media/02.draft/default.md",
  "/content-media/01.home/default.md",
  "/content-media/01.home/pic.png.meta.yaml",
  "/content-media/01.home/notes.log",
  "/content-media/.env",
  "/content-media/.git/config",
  "/content-media/.git/a.pdf",
  "/content-media/01.home/.hidden.pdf",
  "/content-media/_drafts/n.pdf",
  "/content-media/drafts/n.pdf",
  "/_drafts/n.pdf",
  // encoded separators and dot segments
  "/content-media/01.home/..%2F06.members/a.pdf",
  "/content-media/01.home%2F..%2F06.members%2Fa.pdf",
  "/content-media/01.home/..%2F06.members/default.md",
  "/content-media/01.home/..%5C06.members/a.pdf",
  "/members%2Fa.pdf",
  "/content-media/01.home/%00.pdf",
  // unpublished
  "/draft/a.pdf",
  "/content-media/02.draft/a.pdf",
  "/content-media/draft/a.pdf",
  "/draft/a.png?width=320",
  "/content-media/02.draft/a.png?width=320",
  "/draft/files/deep.pdf",
  "/draft/hero/h.pdf",
  "/content-media/02.draft/_hero/h.pdf",
  "/future/a.pdf",
  "/expired/a.pdf",
  "/review/a.pdf",
  "/unlisted/a.pdf",
  // role gated, however the path is spelled
  "/members/a.pdf",
  "/06.members/a.pdf",
  "/%6Dembers/a.pdf",
  "/MEMBERS/a.pdf",
  "/06.MEMBERS/a.pdf",
  "/content-media/06.MEMBERS/a.pdf",
  "/content-media/06.members/a.pdf",
  "/content-media/members/a.pdf",
  "/de/06.members/a.pdf",
  "/06.members/a.png?width=320",
  "/folder/a.pdf",
  "/07.folder/a.pdf",
  "/content-media/07.folder/a.pdf",
];

/** Requests that must keep working, with the expected body. */
const SERVED: Array<[string, string]> = [
  ["/content-media/root.pdf", "ROOT"],
  ["/root.pdf", "ROOT"],
  ["/home/my%20file.pdf", "SPACE"],
  ["/home/%C3%BCber.pdf", "NFD"],
  ["/live/a.pdf", "LIVE"],
  ["/08.live/a.pdf", "LIVE"],
  ["/content-media/08.live/a.pdf", "LIVE"],
  ["/live/hero/h.pdf", "LIVEHERO"],
  // a folder shared by several pages stays public while one of them is live
  ["/articles/shared.pdf", "SHARED"],
];

type Get = (path: string, cookie?: string) => Promise<Response>;

async function withSite(
  fn: (
    get: Get,
    cookieFor: (name: string) => Promise<string>,
    root: string,
    ctx: Awaited<ReturnType<typeof bootstrap>>,
  ) => Promise<void>,
  content:
    | Record<string, string | Uint8Array>
    | ((ids: Map<string, string>) => Record<string, string | Uint8Array>) = CONTENT,
  siteYaml = "",
) {
  const root = await Deno.makeTempDir({ prefix: "dune_test_media_access_" });
  try {
    const files: Record<string, string | Uint8Array> = {
      "config/site.yaml":
        `title: T\nurl: http://localhost\nauth:\n  mode: dune\n${siteYaml}theme:\n  name: t\n`,
      "config/system.yaml":
        "languages:\n  supported: [en, de]\n  default: en\nimages:\n  allowed_sizes: [320]\n",
      "themes/t/theme.yaml": "name: t\n",
      "themes/t/templates/default.tsx":
        "/** @jsxImportSource preact */\nexport default function T() { return <html><body /></html>; }\n",
    };
    const users = createLocalUserStore({
      storage: createStorage({ rootDir: root }),
      usersDir: "data/users",
    });
    const ids = new Map<string, string>();
    for (
      const [name, role] of [["editor", "editor"], ["member", "member"], ["writer", "author"], [
        "other",
        "author",
      ]]
    ) {
      const user = await users.create({
        email: `${name}@example.com`,
        provider: "local",
        roles: [role],
      });
      ids.set(name, user.id);
    }
    const written = typeof content === "function" ? content(ids) : content;
    for (const [rel, data] of Object.entries(written)) files[`content/${rel}`] = data;
    for (const [rel, data] of Object.entries(files)) {
      await Deno.mkdir(dirname(join(root, rel)), { recursive: true });
      await Deno.writeFile(
        join(root, rel),
        typeof data === "string" ? new TextEncoder().encode(data) : data,
      );
    }
    const ctx = await bootstrap(root, {});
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
    await fn(
      (path, cookie) =>
        handler(
          new Request(`http://localhost${path}`, { headers: cookie ? { cookie } : {} }),
        ),
      async (name) => `${SITE_COOKIE_NAME}=${(await sessions.create(ids.get(name)!)).id}`,
      root,
      ctx,
    );
  } finally {
    await Deno.remove(root, { recursive: true }).catch(() => {});
  }
}

Deno.test(
  "media: anonymous visitors get neither private files nor non-media files",
  opts,
  async () => {
    await withSite(async (get) => {
      for (const path of REFUSED) {
        const res = await get(path);
        await res.body?.cancel();
        assertEquals(res.status, 404, path);
      }
    });
  },
);

Deno.test("media: public files are still served, and cacheable", opts, async () => {
  await withSite(async (get) => {
    for (const [path, body] of SERVED) {
      const res = await get(path);
      assertEquals(res.status, 200, path);
      assertEquals(res.headers.get("cache-control"), "public, max-age=3600", path);
      assertEquals(await res.text(), body, path);
    }
    for (const path of ["/home/pic.png?width=320", "/content-media/01.home/pic.png?width=320"]) {
      const res = await get(path);
      await res.body?.cancel();
      assertEquals(res.status, 200, path);
    }
  });
});

Deno.test("media: an editor may fetch unpublished media, uncached", opts, async () => {
  await withSite(async (get, cookieFor) => {
    const editor = await cookieFor("editor");
    for (
      const path of [
        "/draft/a.pdf",
        "/content-media/02.draft/a.pdf",
        "/draft/a.png?width=320",
        "/content-media/02.draft/a.png?width=320",
        "/draft/hero/h.pdf",
        "/future/a.pdf",
        "/review/a.pdf",
      ]
    ) {
      const res = await get(path, editor);
      await res.body?.cancel();
      assertEquals(res.status, 200, path);
      assertEquals(res.headers.get("cache-control"), "private, no-store", path);
    }
    // Being an editor opens drafts, not source files or role gates.
    for (const path of ["/content-media/02.draft/default.md", "/members/a.pdf"]) {
      const res = await get(path, editor);
      await res.body?.cancel();
      assertEquals(res.status, 404, path);
    }
  });
});

/** Drafts of two authors, one nobody owns, and the ways they can nest or share. */
function authoredDrafts(ids: Map<string, string>): Record<string, string | Uint8Array> {
  const draft = (name?: string) =>
    page(`title: D\npublished: false${name ? `\ncreatedBy: ${ids.get(name)}` : ""}`);
  const live = (name: string) => page(`title: L\ncreatedBy: ${ids.get(name)}`);
  return {
    "02.mine/default.md": draft("writer"),
    "02.mine/a.pdf": "MINE",
    "02.mine/a.png": PNG,
    "02.mine/files/deep.pdf": "DEEP",
    "02.mine/_theirs/hero.md": draft("other"),
    "02.mine/_theirs/h.pdf": "THEIRHERO",
    "03.theirs/default.md": draft("other"),
    "03.theirs/a.pdf": "THEIRS",
    "03.theirs/a.png": PNG,
    "03.theirs/_mine/hero.md": live("writer"),
    "03.theirs/_mine/h.pdf": "NESTED",
    "04.nobody/default.md": draft(),
    "04.nobody/a.pdf": "NOBODY",
    "05.live/default.md": live("other"),
    "05.live/_mine/hero.md": draft("writer"),
    "05.live/_mine/h.pdf": "MYHERO",
    "pool/one.md": draft("writer"),
    "pool/two.md": draft("other"),
    "pool/s.pdf": "POOL",
  };
}

Deno.test("media: an author gets the media of their own drafts only", opts, async () => {
  const mine = [
    "/mine/a.pdf",
    "/content-media/02.mine/a.pdf",
    "/mine/a.png?width=320",
    "/content-media/02.mine/a.png?width=320",
    "/mine/files/deep.pdf",
    "/live/mine/h.pdf",
  ];
  const notMine = [
    "/theirs/a.pdf",
    "/content-media/03.theirs/a.pdf",
    "/theirs/a.png?width=320",
    "/content-media/03.theirs/a.png?width=320",
    "/nobody/a.pdf",
    // a module needs its parent viewable too, and the other way round
    "/theirs/mine/h.pdf",
    "/mine/theirs/h.pdf",
    // a folder of drafts only needs all of them viewable
    "/pool/s.pdf",
  ];
  await withSite(async (get, cookieFor) => {
    const check = async (name: string, paths: string[], status: number) => {
      const cookie = await cookieFor(name);
      for (const path of paths) {
        const res = await get(path, cookie);
        await res.body?.cancel();
        assertEquals(res.status, status, `${name} ${path}`);
      }
    };
    await check("writer", mine, 200);
    await check("writer", notMine, 404);
    await check("editor", [...mine, ...notMine], 200);
    await check("member", [...mine, ...notMine], 404);
  }, authoredDrafts);
});

Deno.test("media: a signed-in visitor gets what their roles allow, no drafts", opts, async () => {
  await withSite(async (get, cookieFor) => {
    const member = await cookieFor("member");
    for (const path of ["/members/a.pdf", "/content-media/06.members/a.pdf", "/folder/a.pdf"]) {
      const res = await get(path, member);
      await res.body?.cancel();
      assertEquals(res.status, 200, path);
      assertEquals(res.headers.get("cache-control"), "private, no-store", path);
    }
    const draft = await get("/draft/a.pdf", member);
    await draft.body?.cancel();
    assertEquals(draft.status, 404);
  });
});

Deno.test(
  "media: the site default gate covers files however they are addressed",
  opts,
  async () => {
    await withSite(
      async (get) => {
        for (const path of ["/02.docs/a.pdf", "/content-media/02.docs/a.pdf", "/root.pdf"]) {
          const res = await get(path);
          await res.body?.cancel();
          assertEquals(res.status, 404, path);
        }
      },
      { "root.pdf": "ROOT", "02.docs/default.md": page("title: Docs"), "02.docs/a.pdf": "DOCS" },
      "  default_roles: member\n",
    );
  },
);

Deno.test({
  name: "media: symlinks may not leave the content root or reach non-media files",
  ignore: Deno.build.os === "windows",
  ...opts,
  fn: async () => {
    await withSite(async (get, _cookieFor, root) => {
      await Deno.writeTextFile(join(root, "outside.pdf"), "OUTSIDE");
      const home = join(root, "content", "01.home");
      await Deno.symlink(join(root, "outside.pdf"), join(home, "out.pdf"));
      await Deno.symlink(join(home, "default.md"), join(home, "source.pdf"));
      await Deno.symlink(join(root, "content", "06.members", "a.pdf"), join(home, "gated.pdf"));
      await Deno.symlink(join(root, "content", "08.live", "a.pdf"), join(home, "inside.pdf"));

      for (const name of ["out.pdf", "source.pdf", "gated.pdf"]) {
        const res = await get(`/content-media/01.home/${name}`);
        await res.body?.cancel();
        assertEquals(res.status, 404, name);
      }
      const inside = await get("/content-media/01.home/inside.pdf");
      assertEquals(await inside.text(), "LIVE");
    });
  },
});

Deno.test("media: a static build copies public media only", opts, async () => {
  await withSite(async (_get, _cookieFor, root, ctx) => {
    const copied = async (includeDrafts: boolean) => {
      const outDir = includeDrafts ? "dist-drafts" : "dist";
      await buildStatic(root, ctx, {
        outDir,
        incremental: false,
        concurrency: 4,
        hybrid: false,
        includeDrafts,
        verbose: false,
      });
      return async (rel: string) => {
        try {
          return (await Deno.stat(join(root, outDir, rel))).isFile;
        } catch {
          return false;
        }
      };
    };

    const published = await copied(false);
    assertEquals(await published("live/a.pdf"), true);
    assertEquals(await published("articles/shared.pdf"), true);
    for (
      const rel of [
        "draft/a.pdf",
        "future/a.pdf",
        "review/a.pdf",
        "members/a.pdf",
        "folder/a.pdf",
        ".env",
        ".git/a.pdf",
        "drafts/n.pdf",
        "home/notes.log",
      ]
    ) {
      assertEquals(await published(rel), false, rel);
    }

    const withDrafts = await copied(true);
    assertEquals(await withDrafts("draft/a.pdf"), true);
    assertEquals(await withDrafts("members/a.pdf"), false);
    assertEquals(await withDrafts(".git/a.pdf"), false);
  });
});
