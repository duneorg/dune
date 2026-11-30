/**
 * Who may fetch a co-located media file. A file follows the pages that own it
 * (those in its folder, else in the nearest ancestor folder with pages):
 *
 * - Publication: hidden when none of its owners is live. In a folder shared by
 *   several pages, one live page keeps the folder's files public. A hidden file
 *   follows draft preview: an editor may fetch it only if they may view every
 *   page hiding it (authors: only pages they created).
 * - Roles: a visitor needs access to every owner, editor or not. A file with no
 *   owner falls under the site default gate.
 *
 * @module
 */

import type { PageIndex } from "../content/types.ts";
import type { EditorResolver } from "./editor.ts";
import { createDraftPreview } from "../routing/draft-preview.ts";
import {
  denialForIndexEntry,
  findPagesForContentPath,
  type GatedIndexEntry,
  siteDefaultGate,
} from "./gating.ts";

/** The pages that own a content-relative file path (decoded, `/`-separated). */
export function mediaOwners(pages: PageIndex[], filePath: string): PageIndex[] {
  if (filePath.includes("/")) return findPagesForContentPath(pages, filePath);
  // A file at the content root belongs to the pages written there.
  return pages.filter((p) => !p.sourcePath.includes("/") || p.route === "/");
}

/** Same rule as the router: published, and in no other workflow stage. */
function isLive(page: PageIndex): boolean {
  return page.published && (!page.status || page.status === "published");
}

/**
 * The unpublished pages that keep a file with these owners from being public;
 * empty when it is public. A modular section is only ever shown as part of its
 * parent, so an unpublished parent hides it too.
 */
export function hidingPages(pages: PageIndex[], owners: PageIndex[]): PageIndex[] {
  const live = owners.filter(isLive);
  const hiding = live.length > 0 ? [] : owners;
  const shownBy = live.length > 0 ? live : owners;
  if (shownBy.length === 0 || !shownBy.every((p) => p.isModule)) return hiding;
  const dir = shownBy[0].sourcePath.split("/").slice(0, -1).join("/");
  return [...hiding, ...hidingPages(pages, findPagesForContentPath(pages, dir))];
}

/** The entries whose role gates apply to a file: its owners, else the site default. */
export function mediaGates(owners: PageIndex[], defaultRoles: unknown): GatedIndexEntry[] {
  if (owners.length > 0) return owners.filter((o) => o.gated === true);
  const fallback = siteDefaultGate(defaultRoles);
  return fallback ? [fallback] : [];
}

/** Outcome of {@link checkMediaAccess}. */
export type MediaAccess =
  /** Serve it; `restricted` files must not enter any shared cache. */
  | { kind: "ok"; restricted: boolean }
  /** Not published for this visitor: answer as if it did not exist. */
  | { kind: "hidden" }
  /** A role gate refused; `response` is the page-level denial. */
  | { kind: "denied"; response: Response };

/** What {@link checkMediaAccess} decides from. */
export interface MediaAccessOptions {
  pages: PageIndex[];
  defaultRoles: unknown;
  resolveEditor: EditorResolver;
  /** Frontmatter of a page, to tell who created an unpublished one. */
  loadFrontmatter: (sourcePath: string) => Promise<Record<string, unknown> | null>;
}

/** Whether `req` comes from an editor who may view every one of these drafts. */
async function mayViewAll(
  req: Request,
  drafts: PageIndex[],
  options: MediaAccessOptions,
): Promise<boolean> {
  const resolved = await options.resolveEditor(req);
  if (!resolved.ok) return false;
  const preview = createDraftPreview(resolved.editor, options.loadFrontmatter);
  for (const draft of drafts) {
    if (!(await preview.canView(draft))) return false;
  }
  return true;
}

/** Decide whether `req` may fetch the resolved content file `filePath`. */
export async function checkMediaAccess(
  req: Request,
  filePath: string,
  options: MediaAccessOptions,
): Promise<MediaAccess> {
  const { pages } = options;
  const owners = mediaOwners(pages, filePath);
  const hiding = hidingPages(pages, owners);
  const live = hiding.length === 0;
  if (!live && !(await mayViewAll(req, hiding, options))) return { kind: "hidden" };

  const gates = mediaGates(owners, options.defaultRoles);
  for (const gate of gates) {
    const denial = await denialForIndexEntry(req, gate);
    if (denial) return { kind: "denied", response: denial };
  }
  return { kind: "ok", restricted: !live || gates.length > 0 };
}
