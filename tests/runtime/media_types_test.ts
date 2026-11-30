/**
 * Which co-located files a page address serves, built-in and configured types,
 * and pages whose address looks like a file name.
 */

import { assertEquals, assertStringIncludes } from "@std/assert";
import { dirname, join } from "@std/path";
import { bootstrap } from "../../src/runtime/bootstrap.ts";
import { createDuneApp } from "../../src/runtime/server.ts";

const ORIGIN = "http://localhost";
const OPTS = { sanitizeOps: false, sanitizeResources: false };

const TEMPLATE = `/** @jsxImportSource preact */
export default function T({ page, children }: any) {
  return (
    <html>
      <body>
        <h1>{page.frontmatter.title}</h1>
        {children}
      </body>
    </html>
  );
}
`;

type Req = (path: string) => Promise<Response>;

async function withSite(
  files: Record<string, string>,
  fn: (req: Req) => Promise<void>,
  system = "debug: false\n",
) {
  const root = await Deno.makeTempDir({ prefix: "dune_test_media_types_" });
  try {
    const write = async (path: string, text: string) => {
      await Deno.mkdir(dirname(join(root, path)), { recursive: true });
      await Deno.writeTextFile(join(root, path), text);
    };
    await write("config/site.yaml", `title: T\nurl: ${ORIGIN}\n`);
    await write("config/system.yaml", system);
    await write("themes/starter/templates/default.tsx", TEMPLATE);
    for (const [path, text] of Object.entries(files)) await write(`content/${path}`, text);

    const ctx = await bootstrap(root, {});
    ctx.config.theme.name = "starter";
    await ctx.engine.switchTheme("starter");
    const { app } = await createDuneApp(ctx, { root, port: 0, dev: false });
    const handler = app.handler();
    const get = (path: string) => handler(new Request(new URL(path, ORIGIN)));
    // Follows the redirect that gives a page its canonical address.
    await fn(async (path) => {
      const res = await get(path);
      if (res.status !== 301) return res;
      await res.body?.cancel();
      return get(res.headers.get("location")!);
    });
  } finally {
    await Deno.remove(root, { recursive: true }).catch(() => {});
  }
}

const md = (title: string, body = "Text") => `---\ntitle: ${title}\n---\n\n${body}\n`;

const ADDED: Record<string, string> = {
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xls: "application/vnd.ms-excel",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ppt: "application/vnd.ms-powerpoint",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  odt: "application/vnd.oasis.opendocument.text",
  ods: "application/vnd.oasis.opendocument.spreadsheet",
  odp: "application/vnd.oasis.opendocument.presentation",
  rtf: "application/rtf",
  txt: "text/plain",
  epub: "application/epub+zip",
  ics: "text/calendar",
  vcf: "text/vcard",
  m4a: "audio/mp4",
  flac: "audio/flac",
  mov: "video/quicktime",
  vtt: "text/vtt",
  srt: "application/x-subrip",
};

Deno.test("a relative link to each added type is served with its MIME type", OPTS, async () => {
  const links = Object.keys(ADDED).map((e) => `[${e}](file.${e})`).join("\n\n");
  const files: Record<string, string> = {
    "01.home/default.md": md("Home"),
    "docs/default.md": md("Docs", links),
  };
  for (const ext of Object.keys(ADDED)) files[`docs/file.${ext}`] = `content of ${ext}`;
  await withSite(files, async (req) => {
    const html = await (await req("/docs/")).text();
    for (const [ext, mime] of Object.entries(ADDED)) {
      assertStringIncludes(html, `href="/docs/file.${ext}"`);
      const res = await req(`/docs/file.${ext}`);
      assertEquals(res.status, 200, ext);
      assertEquals(res.headers.get("content-type"), mime, ext);
      assertEquals(await res.text(), `content of ${ext}`);
    }
  });
});

Deno.test("pages whose address ends in a media extension still resolve", OPTS, async () => {
  await withSite({
    "01.home/default.md": md("Home"),
    "x.txt/default.md": md("Folder page txt"),
    "calendar/x.ics.md": md("Flat page ics"),
    "02.talk.mov/default.md": md("Folder page mov"),
    "feed.dwg/default.md": md("Folder page dwg"),
  }, async (req) => {
    for (
      const [path, title] of [
        ["/x.txt", "Folder page txt"],
        ["/talk.mov", "Folder page mov"],
        ["/feed.dwg", "Folder page dwg"],
      ]
    ) {
      const res = await req(path);
      assertEquals(res.status, 200, path);
      assertStringIncludes(await res.text(), title);
    }
    const flat = await req("/calendar/x.ics");
    assertEquals(flat.status, 200);
    assertStringIncludes(await flat.text(), "Flat page ics");
  });
});

Deno.test("a site can add types, which are only ever downloads", OPTS, async () => {
  const system = `debug: false
content:
  extra_media_types: [dwg, .GPX, old2, md, mdx, tsx, yaml, env, key, bak, htm, xhtml, xml, js, mjs]
`;
  await withSite({
    "01.home/default.md": md("Home"),
    "docs/default.md": md("Docs", "[plan](plan.dwg)\n\n[track](track.GPX)"),
    "docs/plan.dwg": "drawing",
    "docs/track.GPX": "<gpx/>",
    "docs/.hidden.dwg": "hidden",
    "docs/default.md.old2": "source",
    "docs/prod.env.old2": "SECRET=1",
    "docs/notes.pl.dwg": "translated",
    "docs/sub/default.md": md("Sub page"),
    "docs/data.yaml": "secret: 1",
    "docs/prod.env": "SECRET=1",
    "docs/server.key": "key",
    "docs/page.htm": "<script></script>",
    "docs/page.xml": "<x/>",
    "docs/tool.js": "alert(1)",
    "docs/_drafts/old.dwg": "draft",
    "docs/_drafts/old.docx": "draft",
  }, async (req) => {
    const legacy = await req("/content-media/docs/plan.dwg");
    assertEquals(legacy.status, 200);
    await legacy.body?.cancel();
    for (const path of ["/docs/_drafts/old.dwg", "/content-media/docs/_drafts/old.docx"]) {
      const res = await req(path);
      assertEquals(res.status, 404, path);
      await res.body?.cancel();
    }

    assertStringIncludes(await (await req("/docs/")).text(), 'href="/docs/plan.dwg"');

    for (const name of ["plan.dwg", "track.GPX", "notes.pl.dwg"]) {
      const res = await req(`/docs/${name}`);
      assertEquals(
        [res.status, res.headers.get("content-type"), res.headers.get("x-content-type-options")],
        [200, "application/octet-stream", "nosniff"],
        name,
      );
      await res.body?.cancel();
    }

    // Refused entries change nothing: pages stay pages, other files stay private.
    assertStringIncludes(await (await req("/docs/sub")).text(), "Sub page");
    for (
      const name of [
        ".hidden.dwg",
        "default.md.old2",
        "prod.env.old2",
        "default.md",
        "data.yaml",
        "prod.env",
        "server.key",
        "page.htm",
        "page.xml",
        "tool.js",
      ]
    ) {
      const res = await req(`/docs/${name}`);
      assertEquals(res.status, 404, name);
      await res.body?.cancel();
    }
  }, system);
});
