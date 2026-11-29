/**
 * Draft preview: signed-in editors see unpublished pages on the site.
 *
 * A {@link DraftPreview} exists only for a request core has resolved to an
 * editor (see `createEditorResolver()`). Everything that serves the public
 * (router, cache, sitemap, feeds, search, APIs) never receives one and keeps
 * leaving unpublished pages out.
 *
 * @module
 */

import type { PageIndex } from "../content/types.ts";
import type { EditorIdentity } from "../inline-edit/types.ts";
import { mayEditPage } from "../auth/editor.ts";

/** What one editor's request may see beyond the published site. */
export interface DraftPreview {
  /** Whether this editor may see this unpublished page (authors: only their own). */
  canView(page: PageIndex): Promise<boolean>;
  /** Set by the content handler when the response it returned renders a draft. */
  served: PageIndex | null;
}

/** Unpublished: `published: false`, outside its publish window, or in a non-published workflow state. */
export function isDraft(page: PageIndex): boolean {
  return !page.published || (!!page.status && page.status !== "published");
}

/** The preview of one editor's request. */
export function createDraftPreview(
  editor: Pick<EditorIdentity, "id" | "relation">,
  loadFrontmatter: (sourcePath: string) => Promise<Record<string, unknown> | null>,
): DraftPreview {
  return {
    served: null,
    async canView(page) {
      if (editor.relation !== "author") return true;
      // A page whose frontmatter cannot be read has no known owner: refuse.
      return mayEditPage(editor, await loadFrontmatter(page.sourcePath).catch(() => null));
    },
  };
}
