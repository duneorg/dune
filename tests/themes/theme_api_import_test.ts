/**
 * The site import-map entry for `@dune/theme-api` (themes loaded from files).
 */

import { assertEquals, assertStringIncludes } from "@std/assert";
import { join } from "@std/path";
import {
  addThemeApiImport,
  ensureThemeApiImport,
  themeApiImportHint,
} from "../../src/themes/theme-api.ts";

Deno.test("themeApiImportHint: only for an unmapped @dune/theme-api import", () => {
  const unmapped = new TypeError(
    'Import "@dune/theme-api" not a dependency and not in import map from "file:///s/themes/x/templates/search.tsx"',
  );
  assertStringIncludes(
    themeApiImportHint(unmapped)!,
    '"@dune/theme-api": "jsr:@dune/theme-api@^1"',
  );
  assertEquals(
    themeApiImportHint(new TypeError('Import "marked" not a dependency and not in import map')),
    null,
  );
  assertEquals(themeApiImportHint(new SyntaxError("Unexpected token")), null);
  assertEquals(themeApiImportHint("not an error"), null);
});

Deno.test("themeApiImportHint: matches what Deno actually throws", async () => {
  // Run outside this repo's import map so the specifier really is unmapped.
  const dir = await Deno.makeTempDir();
  try {
    await Deno.writeTextFile(join(dir, "deno.json"), "{}");
    await Deno.writeTextFile(join(dir, "t.ts"), 'import "@dune/theme-api";\n');
    await Deno.writeTextFile(
      join(dir, "main.ts"),
      'try { await import("./t" + ".ts"); } catch (e) { console.log((e as Error).message); }\n',
    );
    const out = await new Deno.Command(Deno.execPath(), {
      args: ["run", "-A", "--no-lock", "main.ts"],
      cwd: dir,
    }).output();
    const message = new TextDecoder().decode(out.stdout).trim();
    assertEquals(themeApiImportHint(new TypeError(message)) !== null, true, message);
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

Deno.test("addThemeApiImport: keeps the layout and the other entries", () => {
  const raw = `{
  "imports": {
    "preact": "npm:preact@^10"
  },
  "tasks": {}
}
`;
  assertEquals(
    addThemeApiImport(raw),
    `{
  "imports": {
    "@dune/theme-api": "jsr:@dune/theme-api@^1",
    "preact": "npm:preact@^10"
  },
  "tasks": {}
}
`,
  );
});

Deno.test("addThemeApiImport: empty and one-line import maps", () => {
  for (const raw of ['{"imports":{}}', '{ "imports": { "a": "npm:a" } }']) {
    const imports = JSON.parse(addThemeApiImport(raw)!).imports;
    assertEquals(imports["@dune/theme-api"], "jsr:@dune/theme-api@^1");
  }
});

Deno.test("addThemeApiImport: leaves what it should not touch", () => {
  // already mapped (any target), no imports, JSONC, or the first "imports" is a nested one
  assertEquals(addThemeApiImport('{"imports":{"@dune/theme-api":"./local/mod.ts"}}'), null);
  assertEquals(addThemeApiImport('{"importMap":"./map.json"}'), null);
  assertEquals(addThemeApiImport('// c\n{"imports":{}}'), null);
  assertEquals(addThemeApiImport('{"x":{"imports":{}},"imports":{}}'), null);
});

Deno.test("ensureThemeApiImport: writes once, and is quiet without a deno.json", async () => {
  const dir = await Deno.makeTempDir();
  try {
    const path = join(dir, "deno.json");
    assertEquals(await ensureThemeApiImport(path), false);
    await Deno.writeTextFile(path, '{"imports":{}}');
    assertEquals(await ensureThemeApiImport(path), true);
    assertEquals(await ensureThemeApiImport(path), false);
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});
