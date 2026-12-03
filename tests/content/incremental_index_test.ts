/**
 * An incremental rebuild gives the index a full one would. The site goes
 * through the kinds of change an editor, git or a plugin make, and after each
 * the two are compared.
 */

import { assertEquals } from "@std/assert";
import { dirname, join } from "@std/path";
import {
  buildIndex,
  type IndexBuilderOptions,
  updateIndex,
} from "../../src/content/index-builder.ts";
import { FormatRegistry } from "../../src/content/formats/registry.ts";
import { MarkdownHandler } from "../../src/content/formats/markdown.ts";
import { createStorage, MemoryStorageAdapter } from "../../src/storage/mod.ts";

const md = (fm: string, body = "Text") => `---\n${fm}---\n\n${body}\n`;

async function withSite(fn: (root: string) => Promise<void>) {
  const root = await Deno.makeTempDir({ prefix: "dune_test_incremental_index_" });
  try {
    await fn(root);
  } finally {
    await Deno.remove(root, { recursive: true }).catch(() => {});
  }
}

const options = (root: string, extra: Partial<IndexBuilderOptions> = {}): IndexBuilderOptions => {
  const formats = new FormatRegistry();
  formats.register(new MarkdownHandler());
  return {
    storage: createStorage({ rootDir: root }),
    contentDir: "content",
    formats,
    supportedLanguages: ["en", "de"],
    defaultLanguage: "en",
    blueprints: {
      post: {
        title: "Post",
        fields: { subtitle: { type: "text", label: "Subtitle", required: true } },
      },
    } as unknown as IndexBuilderOptions["blueprints"],
    ...extra,
  };
};

Deno.test("an incremental update equals a full build after every kind of change", async () => {
  await withSite(async (root) => {
    const write = async (path: string, fm: string, body?: string) => {
      const file = join(root, "content", path);
      await Deno.mkdir(dirname(file), { recursive: true });
      await Deno.writeTextFile(file, md(fm, body));
    };
    const remove = (path: string) => Deno.remove(join(root, "content", path), { recursive: true });
    const move = (from: string, to: string) =>
      Deno.rename(join(root, "content", from), join(root, "content", to));
    const later = () => new Promise((r) => setTimeout(r, 15));

    await write("01.home/default.md", "title: Home\n");
    await write("02.blog/default.md", "title: Blog\ntaxonomy:\n  tag: [news]\n");
    await write(
      "02.blog/01.first/post.md",
      "title: First\nsubtitle: ok\ntaxonomy:\n  tag: [news]\n",
    );
    await write("02.blog/02.second/post.md", "title: Second\n"); // blueprint error: no subtitle
    await write("02.blog/02.second/post.de.md", "title: Zweiter\nsubtitle: ok\n");
    await write("03.members/default.md", "title: Members\nroles: [member]\n");
    await write("03.members/01.secret/default.md", "title: Secret\n");
    await write("04.about.md", "title: About flat\n");
    await write("05.timed/default.md", `title: Timed\nunpublish_date: "2999-01-01"\n`);
    await write("_drafts/skipped.md", "title: Draft\n");
    await write("broken/default.md", "title: [unclosed\n");

    let current = await buildIndex(options(root));
    let startedAt = Date.now();

    const steps: [string, () => Promise<void>][] = [
      [
        "a body edit",
        () =>
          write(
            "02.blog/01.first/post.md",
            "title: First\nsubtitle: ok\ntaxonomy:\n  tag: [news]\n",
            "Edited",
          ),
      ],
      ["a title edit", () => write("01.home/default.md", "title: Start\n")],
      [
        "a new taxonomy term",
        () =>
          write(
            "02.blog/01.first/post.md",
            "title: First\nsubtitle: ok\ntaxonomy:\n  tag: [news, deno]\n",
          ),
      ],
      ["a new page", () => write("06.new/default.md", "title: New\n")],
      ["a removed page", () => remove("06.new")],
      ["a moved page", () => move("04.about.md", "07.moved.md")],
      [
        "a gate added to a parent",
        () =>
          write("02.blog/default.md", "title: Blog\nroles: [editor]\ntaxonomy:\n  tag: [news]\n"),
      ],
      [
        "the gate lifted again",
        () => write("02.blog/default.md", "title: Blog\ntaxonomy:\n  tag: [news]\n"),
      ],
      [
        "a blueprint error fixed",
        () => write("02.blog/02.second/post.md", "title: Second\nsubtitle: now ok\n"),
      ],
      ["a blueprint error introduced", () => write("02.blog/01.first/post.md", "title: First\n")],
      ["a broken page repaired", () => write("broken/default.md", "title: Fixed\n")],
      ["a page broken", () => write("03.members/01.secret/default.md", "title: [unclosed\n")],
      ["a translation removed", () => remove("02.blog/02.second/post.de.md")],
      ["a route collision", () => write("02.blog/03.x/default.md", "title: X\nslug: first\n")],
      ["nothing", async () => {}],
    ];

    for (const [name, change] of steps) {
      await later();
      await change();
      const full = await buildIndex(options(root));
      const next = await updateIndex(current.pages, current.taxonomyMap, {
        ...options(root),
        existingErrors: current.errors,
        reindexNewerThan: startedAt - 2000 + 10_000, // keep the reuse path under test
      });
      assertEquals(next.pages, full.pages, `pages after ${name}`);
      assertEquals(next.taxonomyMap, full.taxonomyMap, `taxonomy after ${name}`);
      assertEquals(
        next.errors.map((e) => `${e.path} ${e.message}`).sort(),
        full.errors.map((e) => `${e.path} ${e.message}`).sort(),
        `errors after ${name}`,
      );
      assertEquals(next.homeSlug, full.homeSlug, `home after ${name}`);
      current = next;
      startedAt = Date.now();
    }
  });
});

Deno.test("a file saved again within the clock's resolution is read again", async () => {
  await withSite(async (root) => {
    const file = join(root, "content", "01.home", "default.md");
    await Deno.mkdir(dirname(file), { recursive: true });
    await Deno.writeTextFile(file, md("title: One\n"));
    const first = await buildIndex(options(root));
    const mtime = (await Deno.stat(file)).mtime!;
    await Deno.writeTextFile(file, md("title: Two\n"));
    await Deno.utime(file, mtime, mtime); // the second save has the first one's time

    const reused = await updateIndex(first.pages, first.taxonomyMap, options(root));
    assertEquals(reused.pages[0].title, "One", "same mtime: taken as unchanged");

    const racy = await updateIndex(first.pages, first.taxonomyMap, {
      ...options(root),
      reindexNewerThan: mtime.getTime() - 1,
    });
    assertEquals(racy.pages[0].title, "Two", "modified since the cut-off: read again");
    assertEquals(racy.reindexed, 1);
  });
});

Deno.test("an unreadable file is reported, not fatal, in an update as in a build", async () => {
  await withSite(async (root) => {
    const file = join(root, "content", "01.home", "default.md");
    await Deno.mkdir(dirname(file), { recursive: true });
    await Deno.writeTextFile(file, md("title: Home\n"));
    const first = await buildIndex(options(root));
    const storage = options(root).storage;
    const flaky = {
      ...storage,
      listRecursive: (p: string) => storage.listRecursive(p),
      stat: () => Promise.reject(new Error("vanished")),
    } as typeof storage;
    const result = await updateIndex(first.pages, first.taxonomyMap, {
      ...options(root),
      storage: flaky,
    });
    assertEquals(result.pages.length, 0);
    assertEquals(result.errors.length, 1);
  });
});

Deno.test("a storage that reports no modification time is read in full every time", async () => {
  const storage = new MemoryStorageAdapter();
  const put = (path: string, fm: string) => storage.write(path, new TextEncoder().encode(md(fm)));
  await put("content/01.home/default.md", "title: One\n");
  const first = await buildIndex({ ...options("/unused"), storage });
  assertEquals(first.pages[0].mtime, 0);

  await put("content/01.home/default.md", "title: Two\n");
  const next = await updateIndex(first.pages, first.taxonomyMap, {
    ...options("/unused"),
    storage,
  });
  assertEquals(next.pages[0].title, "Two", "an mtime of 0 is not 'unchanged'");
  assertEquals(next.reindexed, 1);
});

Deno.test("site.home and the default roles apply to reused entries too", async () => {
  await withSite(async (root) => {
    const write = async (path: string, fm: string) => {
      const file = join(root, "content", path);
      await Deno.mkdir(dirname(file), { recursive: true });
      await Deno.writeTextFile(file, md(fm));
    };
    await write("01.home/default.md", "title: Home\n");
    await write("02.start/default.md", "title: Start\n");
    await write("03.docs/default.md", "title: Docs\n");
    await write("03.docs/01.guide/default.md", "title: Guide\nroles: public\n");
    const first = await buildIndex(options(root));

    // The options that are applied to every entry, not part of what an entry is built from.
    for (
      const extra of [
        { defaultRoles: ["member"] },
        { defaultRoles: ["member"], loginPath: "/docs" },
        { siteHome: "start" },
      ]
    ) {
      const full = await buildIndex(options(root, extra));
      const next = await updateIndex(first.pages, first.taxonomyMap, options(root, extra));
      assertEquals(next.pages, full.pages, JSON.stringify(extra));
      assertEquals(next.homeSlug, full.homeSlug, JSON.stringify(extra));
      assertEquals(next.reindexed, 0, "and nothing was read again");
    }
  });
});
