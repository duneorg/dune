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
 * Whether the page stands for its folder (`default.md`, a page folder's own
 * template file), as opposed to a flat file that sits next to others in it. A
 * flat file's parent is its folder; a folder page's parent is the folder above.
 */
const isFolderPage = (page: PageIndex): boolean =>
  dirname(page.sourcePath) === "." || page.parentPath !== dirname(page.sourcePath);

/**
 * The addresses that show the text of `changed` pages: the pages themselves, the
 * pages that stand for the folders above them (which include their modules and
 * list their children), and the home page. Neither a translation of the same page
 * nor the flat files next to it are among them.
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
    if (where.some((c) => c.page === page)) return true;
    if (!isFolderPage(page)) return false;
    const dir = dirname(page.sourcePath);
    return where.some((c) =>
      // A folder above it, or the page of its own folder in the same language (a flat file
      // is listed by the page of the folder it sits in).
      dir === "." || c.dir.startsWith(dir + "/") ||
      (dir === c.dir && page.language === c.page.language)
    );
  };
  return publicPaths(pages.filter(shows), options);
}
