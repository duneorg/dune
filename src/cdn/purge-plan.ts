/**
 * What a rebuild changed, for `cdn.purge: changed`: whether only the text of
 * existing pages differs from the previous index, and which addresses show it.
 *
 * @module
 */

import { dirname } from "@std/path";
import type { PageIndex } from "../content/types.ts";
import { type PublicPathOptions, publicPaths } from "./purge-paths.ts";

/** The index entry without its modification time. */
const withoutMtime = (page: PageIndex): string => JSON.stringify({ ...page, mtime: 0 });

/**
 * The pages whose file changed while everything else the index says about them
 * stayed as it was, or `null` when the site's structure changed: a page added,
 * removed, moved, published or unpublished, or any of its frontmatter (title,
 * taxonomy, visibility, roles, ...). Those can alter navigation, lists and
 * taxonomy pages anywhere, so they need a full purge.
 */
export function changedBodies(previous: PageIndex[], current: PageIndex[]): PageIndex[] | null {
  if (previous.length !== current.length) return null;
  const before = new Map(previous.map((p) => [p.sourcePath, p]));
  const changed: PageIndex[] = [];
  for (const page of current) {
    const old = before.get(page.sourcePath);
    if (!old || withoutMtime(old) !== withoutMtime(page)) return null;
    if (old.mtime !== page.mtime) changed.push(page);
  }
  return changed;
}

/**
 * The addresses that show the text of `changed` pages: the pages themselves, the
 * pages above them in the folder tree (which include their modules and list
 * their children), and the home page. A translation of the same page is not
 * among them.
 */
export function pathsShowingBodies(
  changed: PageIndex[],
  pages: PageIndex[],
  options: PublicPathOptions,
): Set<string> {
  if (changed.length === 0) return new Set();
  const homeRoute = `/${options.homeSlug}`.toLowerCase();
  const where = changed.map((p) => ({ page: p, dir: dirname(p.sourcePath) }));
  const shows = (page: PageIndex): boolean => {
    if (page.route.toLowerCase().replace(/(.)\/$/, "$1") === homeRoute) return true;
    const dir = dirname(page.sourcePath);
    return where.some((c) =>
      c.page === page ||
      // A folder above it, or the page of the same folder and language (a flat file
      // sits next to the page that lists it).
      dir === "." || c.dir.startsWith(dir + "/") ||
      (dir === c.dir && page.language === c.page.language)
    );
  };
  return publicPaths(pages.filter(shows), options);
}
