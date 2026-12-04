/**
 * `runtime.authoring`: adding pages and files on behalf of an editor.
 */

import { assert, assertEquals, assertRejects, assertStringIncludes } from "@std/assert";
import { dirname, join } from "@std/path";
import { bootstrap } from "../../src/runtime/bootstrap.ts";
import {
  type AuthoringEditor,
  AuthoringError,
  editPublishedLine,
} from "../../src/authoring/mod.ts";
import type { DunePlugin } from "../../src/hooks/types.ts";

const opts = { sanitizeOps: false, sanitizeResources: false };

type Ctx = Awaited<ReturnType<typeof bootstrap>>;

const PERMISSIONS = {
  admin: ["pages.create", "pages.update", "media.upload", "media.delete"],
  editor: ["pages.create", "pages.update", "media.upload", "media.delete"],
  author: ["pages.create", "pages.update", "media.upload"],
} as const;

const who = (
  relation: "admin" | "editor" | "author",
  id: string = relation,
  extra: string[] = [],
): AuthoringEditor => ({
  ok: true,
  editor: { id, username: `${id}-name`, roles: [relation], relation, source: "site" },
  can: (p) => Promise.resolve([...PERMISSIONS[relation], ...extra].includes(p)),
});

const file = (name: string, content: string | Uint8Array = "data") =>
  new File([content as BlobPart], name);

async function withSite(
  fn: (ctx: Ctx, root: string, events: string[]) => Promise<void>,
  system = "debug: false\n",
) {
  const root = await Deno.makeTempDir({ prefix: "dune_test_authoring_" });
  const events: string[] = [];
  const recorder: DunePlugin = {
    name: "recorder",
    version: "1.0.0",
    hooks: {
      onPageCreate: ({ data }: { data: { sourcePath: string; actor?: string } }) => {
        events.push(`create ${data.sourcePath} by ${data.actor}`);
      },
      onPageUpdate: ({ data }: { data: { sourcePath: string; actor?: string } }) => {
        events.push(`update ${data.sourcePath} by ${data.actor}`);
      },
    } as unknown as DunePlugin["hooks"],
  };
  try {
    const write = async (path: string, text: string) => {
      await Deno.mkdir(dirname(join(root, path)), { recursive: true });
      await Deno.writeTextFile(join(root, path), text);
    };
    await write("config/site.yaml", "title: T\nurl: http://localhost\n");
    await write("config/system.yaml", system);
    await write("content/01.home/default.md", "---\ntitle: Home\n---\n\nHome\n");
    await write("content/02.docs/default.md", "---\ntitle: Docs\n---\n\nDocs\n");
    await write("content/02.docs/01.intro/default.md", "---\ntitle: Intro\n---\n\nIntro\n");
    const ctx = await bootstrap(root, { plugins: [recorder] });
    await fn(ctx, root, events);
  } finally {
    await Deno.remove(root, { recursive: true }).catch(() => {});
  }
}

const read = (root: string, path: string) => Deno.readTextFile(join(root, "content", path));
const settle = () => new Promise((r) => setTimeout(r, 30));

// ── createPage ───────────────────────────────────────────────────────────────

Deno.test(
  "createPage: a numbered draft below the parent, indexed at once, creator stamped",
  opts,
  async () => {
    await withSite(async (ctx, root, events) => {
      const created = await ctx.authoring.createPage(who("editor", "ed1"), {
        parent: "02.docs/default.md",
        title: "Getting started",
      });
      assertEquals(created.sourcePath, "02.docs/02.getting-started/default.md");
      assertEquals(created.published, false);
      assertEquals(created.route, "/docs/getting-started/");
      const text = await read(root, created.sourcePath);
      assertStringIncludes(text, "title: Getting started");
      assertStringIncludes(text, "published: false");
      assertStringIncludes(text, "createdBy: ed1");
      const indexed = ctx.engine.pages.find((p) => p.sourcePath === created.sourcePath);
      assertEquals(indexed?.published, false);
      await settle();
      assertEquals(events, ["create 02.docs/02.getting-started/default.md by ed1-name"]);
    });
  },
);

Deno.test(
  "createPage: published, template, extra frontmatter and body when asked",
  opts,
  async () => {
    await withSite(async (ctx, root) => {
      const created = await ctx.authoring.createPage(who("admin"), {
        parent: null,
        title: "News",
        template: "post",
        published: true,
        frontmatter: {
          date: "2026-12-04",
          author: "someone",
          createdBy: "forged",
          published: false,
        },
        body: "Hello\n\n",
      });
      assertEquals(created.sourcePath, "03.news/default.md");
      assertEquals(created.published, true);
      const text = await read(root, created.sourcePath);
      assertStringIncludes(text, "template: post");
      assertStringIncludes(text, "published: true");
      assertStringIncludes(text, "author: someone");
      assertStringIncludes(text, "createdBy: admin");
      assert(!text.includes("forged"));
      assert(text.endsWith("\nHello\n"));
    });
  },
);

Deno.test("createPage: names are made unique and numbering can be off", opts, async () => {
  await withSite(async (ctx) => {
    const a = await ctx.authoring.createPage(who("editor"), {
      parent: "02.docs/default.md",
      title: "FAQ",
    });
    const b = await ctx.authoring.createPage(who("editor"), {
      parent: "02.docs/default.md",
      title: "FAQ",
    });
    assertEquals([a.sourcePath, b.sourcePath], [
      "02.docs/02.faq/default.md",
      "02.docs/03.faq-2/default.md",
    ]);
    const plain = await ctx.authoring.createPage(who("editor"), {
      parent: null,
      title: "Über uns",
      numbered: false,
    });
    assertEquals(plain.sourcePath, "uber-uns/default.md");
  });
});

Deno.test("createPage: two at once do not take the same name", opts, async () => {
  await withSite(async (ctx) => {
    const both = await Promise.all(
      [1, 2, 3].map(() => ctx.authoring.createPage(who("editor"), { parent: null, title: "Same" })),
    );
    assertEquals(new Set(both.map((c) => c.sourcePath)).size, 3);
  });
});

Deno.test("createPage: a title with YAML in it cannot add frontmatter", opts, async () => {
  await withSite(async (ctx, root) => {
    const created = await ctx.authoring.createPage(who("editor"), {
      parent: null,
      title: "a: b\nroles: [public]\ntrusted_html: true",
    });
    const text = await read(root, created.sourcePath);
    assert(!/^trusted_html:/m.test(text));
    assert(!/^roles:/m.test(text));
    assertEquals(ctx.engine.pages.find((p) => p.sourcePath === created.sourcePath)?.gated, false);
  });
});

Deno.test("createPage: refusals", opts, async () => {
  await withSite(async (ctx) => {
    const refused = (
      input: Parameters<Ctx["authoring"]["createPage"]>[1],
      status: number,
      w = who("editor"),
    ) =>
      assertRejects(
        () => ctx.authoring.createPage(w, input),
        AuthoringError,
      ).then((e) => assertEquals(e.status, status));
    await refused({ parent: null, title: "  " }, 400);
    await refused({ parent: null, title: "x".repeat(201) }, 400);
    await refused({ parent: null, title: "!!!" }, 400);
    await refused({ parent: null, title: "x", template: "../x" }, 400);
    await refused({ parent: "nope/default.md", title: "x" }, 404);
    await refused({ parent: null, title: "x", frontmatter: { trusted_html: true } }, 400);
    const noCreate: AuthoringEditor = { ...who("editor"), can: () => Promise.resolve(false) };
    await refused({ parent: null, title: "x" }, 403, noCreate);
  });
});

Deno.test("createPage: an author may create a page, stamped as theirs", opts, async () => {
  await withSite(async (ctx, root) => {
    const created = await ctx.authoring.createPage(who("author", "au1"), {
      parent: null,
      title: "Mine",
    });
    assertStringIncludes(await read(root, created.sourcePath), "createdBy: au1");
  });
});

// ── setPublished ─────────────────────────────────────────────────────────────

Deno.test(
  "setPublished: publishes and unpublishes, keeping the rest of the page",
  opts,
  async () => {
    await withSite(async (ctx, root, events) => {
      const { sourcePath } = await ctx.authoring.createPage(who("editor"), {
        parent: null,
        title: "Draft",
        body: "Text here",
      });
      assertEquals(await ctx.authoring.setPublished(who("editor"), sourcePath, true), {
        published: true,
      });
      assertEquals(ctx.engine.pages.find((p) => p.sourcePath === sourcePath)?.published, true);
      const text = await read(root, sourcePath);
      assertStringIncludes(text, "published: true");
      assertStringIncludes(text, "Text here");
      assertEquals(await ctx.authoring.setPublished(who("editor"), sourcePath, false), {
        published: false,
      });
      await settle();
      assertEquals(events.filter((e) => e.startsWith("update")).length, 2);
    });
  },
);

Deno.test(
  "setPublished: changes only the published line of a hand-written page",
  opts,
  async () => {
    await withSite(async (ctx, root) => {
      const path = "03.hand/default.md";
      await Deno.mkdir(join(root, "content", "03.hand"), { recursive: true });
      const original =
        "---\n# keep this comment\ntitle: 'Hand written'\ndate: 2026-01-05\npublished: true # live\ntags: [a,   b]\n---\n\nBody\n";
      await Deno.writeTextFile(join(root, "content", path), original);
      await ctx.engine.rebuild();
      await ctx.authoring.setPublished(who("editor"), path, false);
      assertEquals(
        await read(root, path),
        original.replace("published: true # live", "published: false # live"),
      );

      // No published key: the line is added, nothing else moves.
      const bare = "---\n# c\ntitle: 'Bare'\n---\n\nB\n";
      await Deno.mkdir(join(root, "content", "04.bare"), { recursive: true });
      await Deno.writeTextFile(join(root, "content", "04.bare", "default.md"), bare);
      await ctx.engine.rebuild();
      await ctx.authoring.setPublished(who("editor"), "04.bare/default.md", false);
      assertEquals(
        await read(root, "04.bare/default.md"),
        "---\n# c\ntitle: 'Bare'\npublished: false\n---\n\nB\n",
      );
    });
  },
);

Deno.test("editPublishedLine: falls back to null where a line edit is not safe", () => {
  assertEquals(editPublishedLine("no frontmatter", true, false), null);
  assertEquals(editPublishedLine('---\n"published": true\n---\nx', false, true), null);
  assertEquals(editPublishedLine("---\npublished:\n  - a\n---\nx", false, true), null);
  assertEquals(
    editPublishedLine("---\r\ntitle: A\r\npublished: true\r\n---\r\nx", false, true),
    "---\r\ntitle: A\r\npublished: false\r\n---\r\nx",
  );
});

Deno.test("setPublished: an author only on a page they created", opts, async () => {
  await withSite(async (ctx) => {
    const mine = await ctx.authoring.createPage(who("author", "au1"), {
      parent: null,
      title: "Mine",
    });
    const theirs = await ctx.authoring.createPage(who("author", "au2"), {
      parent: null,
      title: "Theirs",
    });
    await ctx.authoring.setPublished(who("author", "au1"), mine.sourcePath, true);
    const e = await assertRejects(
      () => ctx.authoring.setPublished(who("author", "au1"), theirs.sourcePath, true),
      AuthoringError,
    );
    assertEquals(e.status, 403);
    // A page nobody stamped belongs to no author.
    const old = await assertRejects(
      () => ctx.authoring.setPublished(who("author", "au1"), "02.docs/default.md", true),
      AuthoringError,
    );
    assertEquals(old.status, 403);
  });
});

Deno.test("setPublished: unknown pages, non-Markdown pages and bad values", opts, async () => {
  await withSite(async (ctx, root) => {
    const e1 = await assertRejects(
      () => ctx.authoring.setPublished(who("editor"), "nope/default.md", true),
      AuthoringError,
    );
    assertEquals(e1.status, 404);
    await Deno.mkdir(join(root, "content/03.mdxpage"), { recursive: true });
    await Deno.writeTextFile(
      join(root, "content/03.mdxpage/default.mdx"),
      "---\ntitle: M\n---\n\nx\n",
    );
    await ctx.engine.rebuild();
    const e2 = await assertRejects(
      () => ctx.authoring.setPublished(who("editor"), "03.mdxpage/default.mdx", true),
      AuthoringError,
    );
    assertEquals(e2.status, 400);
    const e3 = await assertRejects(
      // deno-lint-ignore no-explicit-any
      () => ctx.authoring.setPublished(who("editor"), "02.docs/default.md", "yes" as any),
      AuthoringError,
    );
    assertEquals(e3.status, 400);
  });
});

// ── addMedia / removeMedia ───────────────────────────────────────────────────

Deno.test(
  "addMedia: stored next to the page, named safely, never overwriting, shown on the page",
  opts,
  async () => {
    await withSite(async (ctx, root, events) => {
      const first = await ctx.authoring.addMedia(who("editor"), {
        page: "02.docs/01.intro/default.md",
        file: file("../../Annual Report 2026.PDF", "%PDF-1"),
      });
      assertEquals(first.name, "annual-report-2026.pdf");
      assertEquals(first.url, "/docs/intro/annual-report-2026.pdf");
      assertEquals(first.type, "application/pdf");
      assertEquals(await read(root, "02.docs/01.intro/annual-report-2026.pdf"), "%PDF-1");
      const second = await ctx.authoring.addMedia(who("editor"), {
        page: "02.docs/01.intro/default.md",
        file: file("annual report 2026.pdf", "%PDF-2"),
      });
      assertEquals(second.name, "annual-report-2026-2.pdf");
      assertEquals(await read(root, "02.docs/01.intro/annual-report-2026.pdf"), "%PDF-1");
      const page = await ctx.engine.loadPage("02.docs/01.intro/default.md");
      assertEquals(page.media.map((m) => m.name).sort(), [
        "annual-report-2026-2.pdf",
        "annual-report-2026.pdf",
      ]);
      await settle();
      assertEquals(events.filter((e) => e.startsWith("update 02.docs/01.intro")).length, 2);
    });
  },
);

Deno.test("addMedia: file types, sizes and who may add what", opts, async () => {
  await withSite(async (ctx) => {
    const add = (
      name: string,
      w = who("editor"),
      content: string | Uint8Array = "x",
      page = "02.docs/default.md",
    ) => ctx.authoring.addMedia(w, { page, file: file(name, content) });
    const status = async (p: Promise<unknown>) =>
      (await assertRejects(() => p, AuthoringError)).status;
    assertEquals(await status(add("notes.md")), 415);
    assertEquals(await status(add("run.ts")), 415);
    assertEquals(await status(add("noextension")), 415);
    assertEquals(await status(add("a.png", who("editor"), "")), 400);
    assertEquals(await status(add("page.html")), 415, "an editor may not add HTML");
    assertEquals(await status(add("pic.svg")), 415, "nor SVG");
    assertEquals((await add("page.html", who("admin"))).type, "text/html");
    // Added since the media types were widened:
    assertEquals((await add("memo.docx")).type.includes("wordprocessingml"), true);
    const noPermission: AuthoringEditor = { ...who("editor"), can: () => Promise.resolve(false) };
    assertEquals(await status(add("a.png", noPermission)), 403);
    assertEquals(await status(add("a.png", who("editor"), "x", "nope/default.md")), 404);
  });
});

Deno.test("addMedia: the size limit and site-configured types", opts, async () => {
  await withSite(async (ctx) => {
    const big = new Uint8Array(1024 * 1024 + 1);
    const e = await assertRejects(
      () =>
        ctx.authoring.addMedia(who("editor"), {
          page: "02.docs/default.md",
          file: file("big.zip", big),
        }),
      AuthoringError,
    );
    assertEquals(e.status, 413);
    const ok = await ctx.authoring.addMedia(who("editor"), {
      page: "02.docs/default.md",
      file: file("plan.dwg", "drawing"),
    });
    assertEquals([ok.name, ok.type], ["plan.dwg", "application/octet-stream"]);
  }, "debug: false\ncontent:\n  max_upload_mb: 1\n  extra_media_types: [dwg]\n");
});

Deno.test("addMedia: an author only on pages they created", opts, async () => {
  await withSite(async (ctx) => {
    const mine = await ctx.authoring.createPage(who("author", "au1"), {
      parent: null,
      title: "Mine",
    });
    await ctx.authoring.addMedia(who("author", "au1"), {
      page: mine.sourcePath,
      file: file("a.png"),
    });
    const e = await assertRejects(
      () =>
        ctx.authoring.addMedia(who("author", "au2"), {
          page: mine.sourcePath,
          file: file("b.png"),
        }),
      AuthoringError,
    );
    assertEquals(e.status, 403);
  });
});

Deno.test(
  "removeMedia: needs media.delete, only media files, and takes the sidecar along",
  opts,
  async () => {
    await withSite(async (ctx, root) => {
      const added = await ctx.authoring.addMedia(who("editor"), {
        page: "02.docs/default.md",
        file: file("old.pdf"),
      });
      await Deno.writeTextFile(join(root, "content/02.docs/old.pdf.meta.yaml"), "alt: x\n");
      const status = async (p: Promise<unknown>) =>
        (await assertRejects(() => p, AuthoringError)).status;
      assertEquals(
        await status(
          ctx.authoring.removeMedia(who("author"), {
            page: "02.docs/default.md",
            name: added.name,
          }),
        ),
        403,
      );
      assertEquals(
        await status(
          ctx.authoring.removeMedia(who("editor"), {
            page: "02.docs/default.md",
            name: "../01.home/default.md",
          }),
        ),
        400,
      );
      assertEquals(
        await status(
          ctx.authoring.removeMedia(who("editor"), {
            page: "02.docs/default.md",
            name: "default.md",
          }),
        ),
        400,
      );
      assertEquals(
        await status(
          ctx.authoring.removeMedia(who("editor"), {
            page: "02.docs/default.md",
            name: "gone.pdf",
          }),
        ),
        404,
      );
      await ctx.authoring.removeMedia(who("editor"), {
        page: "02.docs/default.md",
        name: added.name,
      });
      assertEquals(
        await Deno.stat(join(root, "content/02.docs/old.pdf")).then(() => true, () => false),
        false,
      );
      assertEquals(
        await Deno.stat(join(root, "content/02.docs/old.pdf.meta.yaml")).then(
          () => true,
          () => false,
        ),
        false,
      );
      assertEquals((await ctx.engine.loadPage("02.docs/default.md")).media.length, 0);
    });
  },
);

// ── run ──────────────────────────────────────────────────────────────────────

Deno.test(
  "run: the permission is checked, the work runs in turn, the index is rebuilt after it",
  opts,
  async () => {
    await withSite(async (ctx, root) => {
      const order: string[] = [];
      const slow = ctx.authoring.run(who("editor"), "pages.update", async () => {
        order.push("slow start");
        await new Promise((r) => setTimeout(r, 40));
        await Deno.mkdir(join(root, "content/03.extra"), { recursive: true });
        await Deno.writeTextFile(
          join(root, "content/03.extra/default.md"),
          "---\ntitle: Extra\n---\n",
        );
        order.push("slow end");
        return "slow";
      });
      const fast = ctx.authoring.run(who("editor"), "pages.update", () => {
        order.push("fast");
        return Promise.resolve("fast");
      });
      assertEquals(await Promise.all([slow, fast]), ["slow", "fast"]);
      assertEquals(order, ["slow start", "slow end", "fast"]);
      assert(
        ctx.engine.pages.some((p) => p.sourcePath === "03.extra/default.md"),
        "rebuilt after the work",
      );

      const e = await assertRejects(
        () => ctx.authoring.run(who("author"), "media.delete", () => Promise.resolve(1)),
        AuthoringError,
      );
      assertEquals(e.status, 403);
    });
  },
);

Deno.test("run: a failing write does not block the ones after it", opts, async () => {
  await withSite(async (ctx) => {
    await assertRejects(
      () =>
        ctx.authoring.run(who("editor"), "pages.update", () => Promise.reject(new Error("boom"))),
      Error,
      "boom",
    );
    assertEquals(
      await ctx.authoring.run(who("editor"), "pages.update", () => Promise.resolve("ok")),
      "ok",
    );
  });
});
