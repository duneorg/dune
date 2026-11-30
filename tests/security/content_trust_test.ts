import { assertEquals, assertThrows } from "@std/assert";
import { maySourceBeEditedBy } from "../../src/auth/content-trust.ts";
import { readFrontmatterBlock } from "../../src/content/frontmatter-block.ts";
import { MarkdownHandler } from "../../src/content/formats/markdown.ts";
import { MdxHandler } from "../../src/content/formats/mdx.ts";

Deno.test("frontmatter: script blocks are refused and never run", async () => {
  const g = globalThis as { __fmRan?: boolean };
  for (const lang of ["js", "javascript", "JavaScript", " js"]) {
    const raw = `---${lang}\n{ title: (globalThis.__fmRan = true) }\n---\nbody`;
    assertThrows(() => readFrontmatterBlock(raw));
    assertThrows(() => readFrontmatterBlock("﻿" + raw));
    for (const handler of [new MarkdownHandler(), new MdxHandler()]) {
      let failed = false;
      await handler.extractFrontmatter(raw, "x.md").catch(() => failed = true);
      assertEquals(failed, true);
      assertThrows(() => handler.extractBody(raw, "x.md"));
    }
  }
  assertEquals(g.__fmRan, undefined);
});

Deno.test("frontmatter: YAML and JSON still read", () => {
  assertEquals(readFrontmatterBlock("---\ntitle: A\n---\nx").data.title, "A");
  assertEquals(readFrontmatterBlock('---json\n{"title":"B"}\n---\nx').data.title, "B");
});

Deno.test("content trust: admin only by default, configurable per kind", () => {
  const base = { dir: "content" };
  const may = (role: string, path: string, fm = {}, extra = {}) =>
    maySourceBeEditedBy([role], path, fm, { ...base, ...extra });
  assertEquals(may("author", "a/default.md"), true);
  for (const role of ["author", "editor"]) {
    assertEquals(may(role, "a/default.mdx"), false);
    assertEquals(may(role, "a/page.TSX"), false);
    assertEquals(may(role, "a/default.md", { trusted_html: true }), false);
  }
  assertEquals(may("admin", "a/default.mdx", { trusted_html: true }), true);
  assertEquals(may("editor", "a/default.mdx", {}, { allow_mdx_format: ["editor"] }), true);
  assertEquals(may("editor", "a/page.tsx", {}, { allow_mdx_format: ["editor"] }), false);
  assertEquals(
    may("editor", "a/default.md", { trusted_html: true }, { allow_trusted_html: ["editor"] }),
    true,
  );
});
