/**
 * Adding content from the site itself: `PluginRuntime.authoring`. The contract
 * a plugin sees; `@dune/plugin-api` carries a copy, and a contract test keeps
 * the two equal.
 *
 * @module
 */

import type { PluginEditorResolution } from "../auth/editor.ts";

/** A signed-in editor: the successful result of `runtime.resolveEditor()`. */
export type AuthoringEditor = Extract<PluginEditorResolution, { ok: true }>;

/**
 * Why a call was refused. `status` is the HTTP status a route should answer with.
 * Test with {@link isAuthoringError} rather than `instanceof`.
 */
export class AuthoringError extends Error {
  override name = "AuthoringError";
  constructor(
    message: string,
    readonly status: 400 | 403 | 404 | 409 | 413 | 415 = 400,
  ) {
    super(message);
  }
}

/** True if `err` is an {@link AuthoringError}. */
export function isAuthoringError(err: unknown): err is AuthoringError {
  return err instanceof Error && err.name === "AuthoringError" &&
    typeof (err as { status?: unknown }).status === "number";
}

/** What {@link PluginAuthoring.createPage} needs to create a page. */
export interface NewPageInput {
  /**
   * The page the new one is added below, as its `sourcePath` (`02.docs/default.md`):
   * the new page becomes a folder inside the folder of that page. `null` adds it to
   * the top of the content folder.
   */
  parent: string | null;
  /** The page title, 1 to 200 characters. */
  title: string;
  /** The folder's name; made from the title when absent. Made unique among its siblings. */
  slug?: string;
  /** Template name. Default `"default"`. */
  template?: string;
  /**
   * More frontmatter. `title`, `template`, `published` and `createdBy` are set by
   * the service and ignored here. `trusted_html` is refused.
   */
  frontmatter?: Record<string, unknown>;
  /** The page text. Default empty. */
  body?: string;
  /** Whether visitors can see the page. Default `false`: a draft that editors see. */
  published?: boolean;
  /** Give the folder an ordering number (`03.slug`). Default `true`. */
  numbered?: boolean;
}

/** The page {@link PluginAuthoring.createPage} made. */
export interface CreatedPage {
  /** Content-relative path of the page file (`02.docs/03.faq/default.md`). */
  sourcePath: string;
  /** Where visitors (or, for a draft, editors) find it. */
  route: string;
  published: boolean;
}

/** The file {@link PluginAuthoring.addMedia} stored. */
export interface AddedMedia {
  /** The stored file name, which may differ from the uploaded one. */
  name: string;
  /** Where it is served from, to link or embed. */
  url: string;
  /** MIME type. */
  type: string;
  size: number;
}

/**
 * {@link PluginAuthoring} for the editor of one request: the same methods without
 * `who`. Handed to the `editor.inline` provider as `InlineEditRequestContext.authoring`.
 */
export interface BoundAuthoring {
  createPage(input: NewPageInput): Promise<CreatedPage>;
  setPublished(sourcePath: string, published: boolean): Promise<{ published: boolean }>;
  addMedia(input: { page: string; file: File }): Promise<AddedMedia>;
  removeMedia(input: { page: string; name: string }): Promise<void>;
  run<T>(permission: string, work: () => Promise<T>): Promise<T>;
}

/**
 * Adding and changing content on behalf of an editor. Every method throws an
 * {@link AuthoringError} when it refuses, and returns once the index has been
 * rebuilt, so the change is on the site. Writes run one after another, so two at
 * once cannot take the same name.
 */
export interface PluginAuthoring {
  /**
   * Create a Markdown page below `parent`. Needs `pages.create`. The editor's id is
   * stamped as `createdBy`. Fires `onPageCreate`.
   */
  createPage(who: AuthoringEditor, input: NewPageInput): Promise<CreatedPage>;
  /**
   * Publish or unpublish a Markdown page. Needs `pages.update`; an author only on a
   * page they created. Fires `onPageUpdate`.
   */
  setPublished(
    who: AuthoringEditor,
    sourcePath: string,
    published: boolean,
  ): Promise<{ published: boolean }>;
  /**
   * Store a file next to a page. Needs `media.upload`; an author only on a page they
   * created. The type must be one the site serves (the built-in media types plus
   * `system.content.extra_media_types`; HTML and SVG only for an admin), and the file
   * no larger than `system.content.max_upload_mb` (default 25). An existing file is
   * never overwritten: the name gets a number. Fires `onPageUpdate` for the page.
   */
  addMedia(who: AuthoringEditor, input: { page: string; file: File }): Promise<AddedMedia>;
  /**
   * Delete a file stored next to a page. Needs `media.delete`, which an author does
   * not hold. Fires `onPageUpdate` for the page.
   */
  removeMedia(who: AuthoringEditor, input: { page: string; name: string }): Promise<void>;
  /**
   * Run a write of your own: `permission` is checked, the work runs in turn with the
   * other writes, and the index is rebuilt after it. Announcing the change with the
   * page hooks is the work's job.
   */
  run<T>(who: AuthoringEditor, permission: string, work: () => Promise<T>): Promise<T>;
}
