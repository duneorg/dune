/**
 * The site's import-map entry for `@dune/theme-api`, the package themes take
 * their types and helpers from.
 *
 * A theme installed from JSR resolves it through its own manifest. A theme
 * loaded from files (a release ZIP unpacked into `themes/`, a local path)
 * resolves it through the site's `deno.json`, so the entry has to be there.
 */

export const THEME_API_SPECIFIER = "@dune/theme-api";
export const THEME_API_TARGET = "jsr:@dune/theme-api@^1";

// Deno words this "not in import map", "not a dependency and not in import map"
// or, with nothing mapped at all, just "not a dependency".
const UNMAPPED_RE = /Import "@dune\/theme-api(?:\/[^"]*)?" not (?:a dependency|in import map)/;

/** What to tell the site owner when a theme module failed to load for want of the entry. */
export function themeApiImportHint(err: unknown): string | null {
  if (!(err instanceof Error) || !UNMAPPED_RE.test(err.message)) return null;
  return `Add this to "imports" in the site's deno.json, then restart:\n` +
    `       "${THEME_API_SPECIFIER}": "${THEME_API_TARGET}"`;
}

/**
 * Add the entry to a deno.json text, before the first `imports` entry and in
 * the same layout. Returns `null` when there is nothing to do: the entry is
 * already there, or the file has no `imports` object this can edit safely
 * (not plain JSON, or the map lives in a separate import-map file).
 */
export function addThemeApiImport(raw: string): string | null {
  let imports: unknown;
  try {
    imports = JSON.parse(raw)?.imports;
  } catch {
    return null;
  }
  if (!imports || typeof imports !== "object" || THEME_API_SPECIFIER in imports) return null;

  const entry = `"${THEME_API_SPECIFIER}": "${THEME_API_TARGET}"`;
  const comma = Object.keys(imports).length > 0 ? "," : "";
  const updated = raw.replace(
    /("imports"\s*:\s*\{)(\s*)/,
    (_match, open: string, space: string) =>
      comma ? `${open}${space}${entry},${space || " "}` : `${open}${entry}${space}`,
  );

  // A nested "imports" key (e.g. under "scopes") could have matched first.
  try {
    return JSON.parse(updated).imports?.[THEME_API_SPECIFIER] === THEME_API_TARGET ? updated : null;
  } catch {
    return null;
  }
}

/** Add the entry to `{root}/deno.json`. True when the file was changed. */
export async function ensureThemeApiImport(denoJsonPath: string): Promise<boolean> {
  let raw: string;
  try {
    raw = await Deno.readTextFile(denoJsonPath);
  } catch {
    return false;
  }
  const updated = addThemeApiImport(raw);
  if (updated === null) return false;
  await Deno.writeTextFile(denoJsonPath, updated);
  return true;
}
