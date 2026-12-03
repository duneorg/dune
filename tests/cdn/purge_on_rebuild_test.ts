/**
 * What the CDN is asked to purge after `engine.rebuild()`: the addresses
 * visitors use, including those that stopped serving since the last rebuild.
 */

import { assert, assertEquals } from "@std/assert";
import { dirname, join } from "@std/path";
import { bootstrap } from "../../src/runtime/bootstrap.ts";

const opts = { sanitizeOps: false, sanitizeResources: false };
const BASE = "https://www.example.com";

const cdnYaml = (purge?: string) =>
  `cdn:
  provider: cloudflare
  base_url: ${BASE}
${purge ? `  purge: ${purge}\n` : ""}  cloudflare:
    zoneId: zone
    apiToken: token
`;
const CDN_YAML = cdnYaml();

type Site = {
  ctx: Awaited<ReturnType<typeof bootstrap>>;
  write: (path: string, frontmatter?: string, body?: string) => Promise<void>;
  remove: (path: string) => Promise<void>;
  move: (from: string, to: string) => Promise<void>;
  /** Rebuild and return the purged paths (base URL removed), sorted. */
  rebuild: () => Promise<string[]>;
  failNextPurge: () => void;
};

async function withSite(
  files: string[],
  config: { site?: string; system?: string; purge?: string },
  fn: (site: Site) => Promise<void>,
) {
  const root = await Deno.makeTempDir({ prefix: "dune_test_cdn_purge_" });
  const realFetch = globalThis.fetch;
  let purged: string[] = [];
  let fail = false;
  globalThis.fetch = ((_input: unknown, init?: RequestInit) => {
    if (fail) {
      fail = false;
      return Promise.resolve(new Response("nope", { status: 500 }));
    }
    purged.push(...(JSON.parse(String(init?.body)) as { files: string[] }).files);
    return Promise.resolve(Response.json({ success: true }));
  }) as typeof fetch;

  const write = async (path: string, frontmatter = "", body = "Body") => {
    const file = join(root, "content", path);
    await Deno.mkdir(dirname(file), { recursive: true });
    await Deno.writeTextFile(file, `---\ntitle: T\n${frontmatter}---\n\n${body}\n`);
  };
  try {
    await Deno.mkdir(join(root, "config"), { recursive: true });
    await Deno.writeTextFile(
      join(root, "config", "site.yaml"),
      `title: T\nurl: ${BASE}\n${config.site ?? ""}${cdnYaml(config.purge)}`,
    );
    if (config.system) {
      await Deno.writeTextFile(join(root, "config", "system.yaml"), config.system);
    }
    for (const f of files) await write(f);
    const ctx = await bootstrap(root);
    await fn({
      ctx,
      write,
      remove: (path) => Deno.remove(join(root, "content", path), { recursive: true }),
      move: async (from, to) => {
        await Deno.rename(join(root, "content", from), join(root, "content", to));
      },
      rebuild: async () => {
        purged = [];
        await ctx.engine.rebuild();
        for (const url of purged) assert(url.startsWith(BASE + "/"), url);
        return purged.map((u) => u.slice(BASE.length)).sort();
      },
      failNextPurge: () => fail = true,
    });
  } finally {
    globalThis.fetch = realFetch;
    await Deno.remove(root, { recursive: true }).catch(() => {});
  }
}

const languages = (includeDefault: boolean) =>
  `languages:\n  supported: [en, de]\n  default: en\n  include_default_in_url: ${includeDefault}\n`;

Deno.test("cdn purge: the home page is purged at / and at its folder route", opts, async () => {
  await withSite(
    ["01.home/default.md", "02.about/default.md"],
    {},
    async ({ rebuild }) => {
      assertEquals(await rebuild(), ["/", "/about/", "/home/"]);
    },
  );
});

Deno.test("cdn purge: a configured site.home is the page at /", opts, async () => {
  await withSite(
    ["01.start/default.md", "02.welcome/default.md"],
    { site: "home: welcome\n" },
    async ({ rebuild }) => {
      assertEquals(await rebuild(), ["/", "/start/", "/welcome/"]);
    },
  );
});

const MULTI = [
  "01.home/default.md",
  "01.home/default.de.md",
  "02.about/default.md",
  "02.about/default.de.md",
  "03.only-en/default.md",
  "04.nur-de/default.de.md",
];

Deno.test("cdn purge: multilingual addresses carry the language prefix", opts, async () => {
  await withSite(MULTI, { system: languages(false) }, async ({ rebuild }) => {
    assertEquals(await rebuild(), [
      "/",
      "/about/",
      "/de",
      "/de/",
      "/de/about/",
      "/de/home/",
      "/de/nur-de/",
      // No German file: /de serves the default-language page there.
      "/de/only-en/",
      "/home/",
      "/only-en/",
    ]);
  });
});

Deno.test("cdn purge: include_default_in_url adds the default prefix", opts, async () => {
  await withSite(
    ["01.home/default.md", "02.about/default.md"],
    { system: languages(true) },
    async ({ rebuild }) => {
      assertEquals(await rebuild(), [
        "/",
        "/about/",
        "/de",
        "/de/",
        "/de/about/",
        "/de/home/",
        "/en",
        "/en/",
        "/en/about/",
        "/en/home/",
        "/home/",
      ]);
    },
  );
});

Deno.test("cdn purge: a translation that stops serving is still purged", opts, async () => {
  await withSite(
    ["01.home/default.md", "02.nur/default.de.md"],
    { system: languages(false) },
    async ({ rebuild, remove }) => {
      await remove("02.nur");
      assert((await rebuild()).includes("/de/nur/"));
    },
  );
});

Deno.test("cdn purge: a deleted page is purged once more", opts, async () => {
  await withSite(
    ["01.home/default.md", "02.gone/default.md"],
    {},
    async ({ rebuild, remove }) => {
      await remove("02.gone");
      assertEquals(await rebuild(), ["/", "/gone/", "/home/"]);
      assertEquals(await rebuild(), ["/", "/home/"]);
    },
  );
});

Deno.test("cdn purge: a moved page is purged at the old and new address", opts, async () => {
  await withSite(
    ["01.home/default.md", "02.old/default.md"],
    {},
    async ({ rebuild, move }) => {
      await move("02.old", "02.new");
      assertEquals(await rebuild(), ["/", "/home/", "/new/", "/old/"]);
    },
  );
});

Deno.test("cdn purge: a page added and then deleted at runtime is purged", opts, async () => {
  await withSite(["01.home/default.md"], {}, async ({ rebuild, write, remove }) => {
    await write("02.later/default.md");
    await rebuild();
    await remove("02.later");
    assert((await rebuild()).includes("/later/"));
  });
});

Deno.test("cdn purge: unpublishing purges the address once more", opts, async () => {
  await withSite(
    ["01.home/default.md", "02.hide/default.md"],
    {},
    async ({ rebuild, write }) => {
      await write("02.hide/default.md", "published: false\n");
      assertEquals(await rebuild(), ["/", "/hide/", "/home/"]);
      assertEquals(await rebuild(), ["/", "/home/"]);
    },
  );
});

Deno.test("cdn purge: addresses from a failed purge are sent again", opts, async () => {
  await withSite(
    ["01.home/default.md", "02.gone/default.md"],
    {},
    async ({ rebuild, remove, failNextPurge }) => {
      await remove("02.gone");
      failNextPurge();
      assertEquals(await rebuild(), []);
      assertEquals(await rebuild(), ["/", "/gone/", "/home/"]);
      assertEquals(await rebuild(), ["/", "/home/"]);
    },
  );
});

// ─── purge: changed ──────────────────────────────────────────────────────────

const TREE = [
  "01.home/default.md",
  "02.blog/default.md",
  "02.blog/01.first/default.md",
  "02.blog/02.second/default.md",
  "03.about/default.md",
];

Deno.test("cdn purge changed: a rebuild that changed nothing purges nothing", opts, async () => {
  await withSite(TREE, { purge: "changed" }, async ({ rebuild }) => {
    assertEquals(await rebuild(), []);
  });
});

Deno.test(
  "cdn purge changed: an edited text purges the page, the pages above it and home",
  opts,
  async () => {
    await withSite(TREE, { purge: "changed" }, async ({ rebuild, write }) => {
      await new Promise((r) => setTimeout(r, 20));
      await write("02.blog/01.first/default.md", "", "Edited");
      assertEquals(await rebuild(), ["/", "/blog/", "/blog/first/", "/home/"]);
      // Nothing changed since: nothing to purge.
      assertEquals(await rebuild(), []);
    });
  },
);

Deno.test("cdn purge changed: changed frontmatter still purges everything", opts, async () => {
  await withSite(TREE, { purge: "changed" }, async ({ rebuild, write }) => {
    await new Promise((r) => setTimeout(r, 20));
    await write("03.about/default.md", "nav_title: About us\n");
    assertEquals(await rebuild(), [
      "/",
      "/about/",
      "/blog/",
      "/blog/first/",
      "/blog/second/",
      "/home/",
    ]);
  });
});

Deno.test("cdn purge changed: a page added or removed purges everything", opts, async () => {
  await withSite(TREE, { purge: "changed" }, async ({ rebuild, write, remove }) => {
    await write("04.new/default.md");
    assertEquals((await rebuild()).length, 7);
    await remove("04.new");
    assert((await rebuild()).includes("/new/"));
  });
});

Deno.test("cdn purge changed: addresses from a failed purge are sent again", opts, async () => {
  await withSite(TREE, { purge: "changed" }, async ({ rebuild, write, failNextPurge }) => {
    await new Promise((r) => setTimeout(r, 20));
    await write("03.about/default.md", "", "Edited");
    failNextPurge();
    assertEquals(await rebuild(), []);
    // Nothing new changed, but the earlier purge never arrived.
    assertEquals(await rebuild(), ["/", "/about/", "/home/"]);
    assertEquals(await rebuild(), []);
  });
});

Deno.test("cdn purge changed: a failed full purge is not downgraded", opts, async () => {
  await withSite(TREE, { purge: "changed" }, async ({ rebuild, write, remove, failNextPurge }) => {
    await remove("03.about");
    failNextPurge();
    assertEquals(await rebuild(), []);
    await new Promise((r) => setTimeout(r, 20));
    await write("02.blog/01.first/default.md", "", "Edited");
    assert((await rebuild()).includes("/about/"), "the deleted page is purged by the retry");
  });
});

Deno.test("cdn purge changed: multilingual addresses of an edited page", opts, async () => {
  await withSite(
    MULTI,
    { system: languages(false), purge: "changed" },
    async ({ rebuild, write }) => {
      await new Promise((r) => setTimeout(r, 20));
      await write("02.about/default.de.md", "", "Bearbeitet");
      assertEquals(
        await rebuild(),
        ["/de", "/de/", "/de/about/", "/de/home/", "/home/", "/"].sort(),
      );
    },
  );
});

Deno.test(
  "cdn purge changed: editing one flat file leaves the flat files next to it alone",
  opts,
  async () => {
    const flats = Array.from({ length: 20 }, (_, n) => `articles/article-${n}.md`);
    await withSite(
      ["01.home/default.md", "articles/default.md", ...flats],
      { purge: "changed" },
      async ({ rebuild, write }) => {
        await new Promise((r) => setTimeout(r, 20));
        await write("articles/article-3.md", "", "Edited");
        assertEquals(await rebuild(), ["/", "/articles/", "/articles/article-3", "/home/"]);
      },
    );
  },
);

// ─── base_url ────────────────────────────────────────────────────────────────

async function bootLogs(cdnYaml: string): Promise<string> {
  const root = await Deno.makeTempDir({ prefix: "dune_test_cdn_base_url_" });
  const lines: string[] = [];
  const realError = console.error;
  try {
    await Deno.mkdir(join(root, "config"), { recursive: true });
    await Deno.mkdir(join(root, "content", "01.home"), { recursive: true });
    await Deno.writeTextFile(join(root, "config", "site.yaml"), `title: T\n${cdnYaml}`);
    await Deno.writeTextFile(
      join(root, "content", "01.home", "default.md"),
      "---\ntitle: Home\n---\n",
    );
    console.error = (...a: unknown[]) => lines.push(a.join(" "));
    await bootstrap(root);
  } finally {
    console.error = realError;
    await Deno.remove(root, { recursive: true }).catch(() => {});
  }
  return lines.join("\n");
}

Deno.test("cdn: a provider without base_url is reported at startup", opts, async () => {
  const out = await bootLogs(
    "cdn:\n  provider: cloudflare\n  cloudflare:\n    zoneId: z\n    apiToken: t\n",
  );
  assert(out.includes("cdn.purge.disabled"), out);
  assert(out.includes("cdn.base_url"), out);
});

Deno.test("cdn: no warning with base_url, or without a cdn block", opts, async () => {
  assert(!(await bootLogs(CDN_YAML)).includes("cdn.purge.disabled"));
  assert(!(await bootLogs("")).includes("cdn.purge.disabled"));
});
