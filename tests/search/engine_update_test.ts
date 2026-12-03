/**
 * `update()` leaves the built-in engine as a full `build()` over the same pages
 * would: the same results, scores and suggestions, and no terms left behind by
 * a page that was edited or removed.
 */

import { assertEquals } from "@std/assert";
import { createSearchEngine, type InjectedSearchRecord } from "../../src/search/engine.ts";
import { diffIndex, snapshotIndex } from "../../src/search/changes.ts";
import { FormatRegistry } from "../../src/content/formats/registry.ts";
import type { PageIndex } from "../../src/content/types.ts";
import type { StorageAdapter } from "../../src/storage/types.ts";

const files = new Map<string, string>();
const storage = {
  readText: (path: string) =>
    files.has(path) ? Promise.resolve(files.get(path)!) : Promise.reject(new Error(path)),
} as unknown as StorageAdapter;
const formats = new FormatRegistry();
formats.register({
  extensions: [".md"],
  extractFrontmatter: () => Promise.resolve({ title: "" }),
  extractBody: (raw: string) => raw,
  renderToHtml: () => Promise.resolve(""),
});

let mtime = 1;
const page = (name: string, title: string, body: string, extra: Partial<PageIndex> = {}) => {
  files.set(`content/${name}/default.md`, body);
  return {
    sourcePath: `${name}/default.md`,
    route: `/${name}`,
    language: "en",
    format: "md",
    template: "default",
    title,
    navTitle: title,
    date: null,
    published: true,
    status: "published",
    visible: true,
    routable: true,
    isModule: false,
    order: 1,
    depth: 1,
    parentPath: null,
    taxonomy: {},
    mtime: mtime++,
    hash: "h",
    ...extra,
  } as PageIndex;
};
const rec = (route: string, body: string): InjectedSearchRecord => ({ route, title: route, body });

const QUERIES = ["zebrafish", "wombat", "kangaroo", "alpha", "beta", "pdf", "zeb", "nothing here"];
const make = (pages: PageIndex[], records: InjectedSearchRecord[]) =>
  createSearchEngine({ pages, storage, contentDir: "content", formats, injectedRecords: records });

async function same(
  updated: ReturnType<typeof make>,
  pages: PageIndex[],
  records: InjectedSearchRecord[],
  label: string,
) {
  const fresh = make(pages, records);
  await fresh.build();
  for (const q of QUERIES) {
    const view = async (e: ReturnType<typeof make>) =>
      (await e.search(q, 50)).map((r) => [r.page.sourcePath, r.score, r.excerpt]).sort();
    assertEquals(await view(updated), await view(fresh), `${label}: "${q}"`);
    assertEquals(
      (await updated.suggest(q.slice(0, 3))).sort(),
      (await fresh.suggest(q.slice(0, 3))).sort(),
      `${label}: suggest "${q.slice(0, 3)}"`,
    );
  }
}

Deno.test("update() gives the index a full build would, step by step", async () => {
  const records: InjectedSearchRecord[] = [rec("/pdf/1", "kangaroo pdf")];
  let pages = [
    page("a", "Alpha page", "zebrafish alpha"),
    page("b", "Beta page", "wombat beta"),
    page("c", "Gamma", "plain"),
  ];
  const engine = make(pages, records);
  await engine.build();
  let before = snapshotIndex(pages, records);

  const step = async (label: string, change: () => void) => {
    change();
    const now = snapshotIndex(pages, records);
    await engine.update!(diffIndex(before, now, pages, records));
    before = now;
    await same(engine, pages, records, label);
  };

  await step("body edited", () => {
    pages = pages.map((p) =>
      p.sourcePath === "a/default.md" ? page("a", "Alpha page", "wombat alpha") : p
    );
  });
  await step("title edited", () => {
    pages = pages.map((p) =>
      p.sourcePath === "b/default.md" ? page("b", "Beta zebra", "wombat beta") : p
    );
  });
  await step("page added", () => {
    pages = [...pages, page("d", "Delta", "zebrafish delta")];
  });
  await step("page removed", () => {
    pages = pages.filter((p) => p.sourcePath !== "a/default.md");
  });
  await step("page unpublished", () => {
    pages = pages.map((p) => p.sourcePath === "d/default.md" ? { ...p, published: false } : p);
  });
  await step("page republished", () => {
    pages = pages.map((p) =>
      p.sourcePath === "d/default.md" ? { ...p, published: true, mtime: mtime++ } : p
    );
  });
  await step("taxonomy added", () => {
    pages = pages.map((p) =>
      p.sourcePath === "c/default.md" ? { ...p, taxonomy: { tag: ["alpha"] }, mtime: mtime++ } : p
    );
  });
  await step("page moved to another route", () => {
    pages = pages.map((p) =>
      p.sourcePath === "c/default.md" ? { ...p, route: "/moved", mtime: mtime++ } : p
    );
  });
  await step("record changed, added and removed", () => {
    records.length = 0;
    records.push(rec("/pdf/1", "wombat pdf"), rec("/pdf/2", "kangaroo pdf"));
  });
  await step("record removed", () => {
    records.length = 0;
    records.push(rec("/pdf/2", "kangaroo pdf"));
  });
  await step("nothing", () => {});
});
