import { assertEquals } from "@std/assert";
import { diffIndex, isEmptyChange, snapshotIndex } from "../../src/search/changes.ts";
import type { InjectedSearchRecord } from "../../src/search/engine.ts";
import type { PageIndex } from "../../src/content/types.ts";

const page = (sourcePath: string, extra: Partial<PageIndex> = {}): PageIndex =>
  ({
    sourcePath,
    route: "/" + sourcePath,
    title: sourcePath,
    published: true,
    mtime: 1,
    taxonomy: {},
    ...extra,
  }) as unknown as PageIndex;
const rec = (route: string, body = "text"): InjectedSearchRecord => ({ route, title: route, body });

const A = page("a"), B = page("b"), C = page("c");
const diff = (
  before: [PageIndex[], InjectedSearchRecord[]],
  now: [PageIndex[], InjectedSearchRecord[]],
) => diffIndex(snapshotIndex(...before), snapshotIndex(...now), now[0], now[1]);

Deno.test("diffIndex: nothing differs", () => {
  const d = diff([[A, B], [rec("/x")]], [[A, B], [rec("/x")]]);
  assertEquals(isEmptyChange(d), true);
});

Deno.test("diffIndex: added, changed (even only by mtime) and removed pages", () => {
  const edited = { ...B, mtime: 2 };
  const d = diff([[A, B], []], [[A, edited, C], []]);
  assertEquals(d.upsert.map((p) => p.sourcePath), ["b", "c"]);
  assertEquals(d.remove, []);
  assertEquals(d.pages.map((p) => p.sourcePath), ["a", "b", "c"]);

  const gone = diff([[A, B, C], []], [[A], []]);
  assertEquals(gone.remove.map((p) => p.sourcePath), ["b", "c"]);
  assertEquals(gone.upsert, []);
});

Deno.test("diffIndex: a page that moved is removed at its old route and upserted at the new", () => {
  const moved = { ...B, route: "/elsewhere", mtime: 2 };
  const d = diff([[A, B], []], [[A, moved], []]);
  assertEquals(d.upsert.map((p) => p.route), ["/elsewhere"]);
  assertEquals(d.remove.map((p) => p.route), ["/b"]);
});

Deno.test("diffIndex: a page that stopped being published is an upsert, not a removal", () => {
  const d = diff([[A], []], [[{ ...A, published: false }], []]);
  assertEquals(d.upsert.map((p) => p.sourcePath), ["a"]);
  assertEquals(d.remove, []);
});

Deno.test("diffIndex: the snapshot is not changed by later edits to the entries", () => {
  const entry = page("a");
  const before = snapshotIndex([entry], []);
  entry.title = "changed in place";
  const d = diffIndex(before, snapshotIndex([entry], []), [entry], []);
  assertEquals(d.upsert.length, 1);
});

Deno.test("diffIndex: injected records are told apart by route", () => {
  const d = diff([[], [rec("/x"), rec("/y")]], [[], [rec("/x", "new text"), rec("/z")]]);
  assertEquals(d.injected.upsert.map((r) => r.route), ["/x", "/z"]);
  assertEquals(d.injected.remove.map((r) => r.route), ["/y"]);
  assertEquals(d.injected.all.length, 2);
});
