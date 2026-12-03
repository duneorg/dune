import { assertEquals } from "@std/assert";
import { changedBodies, pathsShowingBodies } from "../../src/cdn/purge-plan.ts";
import type { PageIndex } from "../../src/content/types.ts";

/** What the index records as the parent: the folder above a folder page, the folder of a flat file. */
const parentOf = (sourcePath: string): string | null => {
  const parts = sourcePath.split("/");
  const flat = parts.length >= 2 && !/^(default|index)(\.[a-z]{2})?\.md$/.test(parts.at(-1)!) &&
    !/^\d+\./.test(parts.at(-2)!);
  const up = parts.slice(0, flat ? -1 : -2).join("/");
  return up || null;
};

const page = (sourcePath: string, route: string, extra: Partial<PageIndex> = {}): PageIndex =>
  ({
    sourcePath,
    route,
    parentPath: parentOf(sourcePath),
    language: "en",
    published: true,
    routable: true,
    status: "published",
    visible: true,
    mtime: 1,
    hash: "h",
    title: "T",
    ...extra,
  }) as unknown as PageIndex;

const SITE = [
  page("01.home/default.md", "/home"),
  page("02.blog/default.md", "/blog"),
  page("02.blog/01.a/default.md", "/blog/a"),
  page("02.blog/02.b/default.md", "/blog/b"),
  page("03.other/default.md", "/other"),
];
const touch = (pages: PageIndex[], sourcePath: string, extra: Partial<PageIndex> = {}) =>
  pages.map((p) => p.sourcePath === sourcePath ? { ...p, mtime: p.mtime + 1, ...extra } : p);

Deno.test("changedBodies: no change, or only mtime changes", () => {
  assertEquals(changedBodies(SITE, SITE), []);
  const next = touch(SITE, "02.blog/01.a/default.md");
  assertEquals(changedBodies(SITE, next)?.map((p) => p.route), ["/blog/a"]);
});

Deno.test("changedBodies: anything else is a structural change", () => {
  const touched = (extra: Partial<PageIndex>) => touch(SITE, "03.other/default.md", extra);
  assertEquals(changedBodies(SITE, touched({ title: "New" })), null);
  assertEquals(changedBodies(SITE, touched({ hash: "other" })), null);
  assertEquals(changedBodies(SITE, touched({ published: false })), null);
  assertEquals(changedBodies(SITE, touched({ route: "/moved" })), null);
  assertEquals(changedBodies(SITE, SITE.slice(1)), null);
  assertEquals(changedBodies(SITE, [...SITE, page("04.new/default.md", "/new")]), null);
  assertEquals(changedBodies(SITE.slice(1), [...SITE.slice(1), SITE[0]]), null);
});

Deno.test("pathsShowingBodies: the page, the folders above it and home, not its siblings", () => {
  const changed = [SITE[2]];
  assertEquals(
    [...pathsShowingBodies(changed, SITE, { homeSlug: "home" })].sort(),
    ["/", "/blog", "/blog/a", "/home"],
  );
});

Deno.test("pathsShowingBodies: a page in the content root is shown by the root page only", () => {
  const root = page("default.md", "/");
  const pages = [root, ...SITE];
  assertEquals(
    [...pathsShowingBodies([SITE[4]], pages, { homeSlug: "home" })].sort(),
    ["/", "/home", "/other"],
  );
});

Deno.test("pathsShowingBodies: nothing changed, nothing to purge", () => {
  assertEquals([...pathsShowingBodies([], SITE, { homeSlug: "home" })], []);
});

Deno.test("pathsShowingBodies: a flat file is shown by its folder's page, a translation is not", () => {
  const pages = [
    page("01.home/default.md", "/home"),
    page("02.blog/default.md", "/blog"),
    page("02.blog/default.de.md", "/blog", { language: "de" }),
    page("02.blog/post.md", "/blog/post"),
  ];
  assertEquals(
    [...pathsShowingBodies([pages[3]], pages, { homeSlug: "home" })].sort(),
    ["/", "/blog", "/blog/post", "/home"],
  );
  assertEquals(
    [...pathsShowingBodies([pages[2]], pages, {
      homeSlug: "home",
      supportedLanguages: ["en", "de"],
      defaultLanguage: "en",
    })].sort(),
    ["/", "/de", "/de/", "/de/blog", "/de/home", "/home"].sort(),
  );
});

Deno.test("pathsShowingBodies: flat files next to the edited one are not purged", () => {
  const flat = (dir: string, n: number) => page(`${dir}/article-${n}.md`, `/${dir}/article-${n}`);
  const pages = [
    page("01.home/default.md", "/home"),
    page("articles/default.md", "/articles"),
    ...Array.from({ length: 50 }, (_, n) => flat("articles", n)),
    page("articles/sub/default.md", "/articles/sub"),
    ...Array.from({ length: 50 }, (_, n) => flat("articles/sub", n)),
  ];
  const paths = (changed: PageIndex) =>
    [...pathsShowingBodies([changed], pages, { homeSlug: "home" })].sort();
  // A flat file: itself, the page of its folder, home. No sibling.
  assertEquals(paths(pages[5]), ["/", "/articles", "/articles/article-3", "/home"]);
  // A flat file one folder down: also the page of the folder above, still no flat files.
  const nested = pages.find((p) => p.route === "/articles/sub/article-7")!;
  assertEquals(
    paths(nested),
    ["/", "/articles", "/articles/sub", "/articles/sub/article-7", "/home"],
  );
});
