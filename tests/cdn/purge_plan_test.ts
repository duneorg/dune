import { assertEquals } from "@std/assert";
import { changedBodies, pathsShowingBodies } from "../../src/cdn/purge-plan.ts";
import type { PageIndex } from "../../src/content/types.ts";

const page = (sourcePath: string, route: string, extra: Partial<PageIndex> = {}): PageIndex =>
  ({
    sourcePath,
    route,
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
