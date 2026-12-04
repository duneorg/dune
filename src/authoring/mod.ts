/**
 * The write service behind `PluginRuntime.authoring`: create a page, publish it,
 * store or remove a file, on behalf of an editor whose permission and ownership
 * it checks. See `types.ts` for the contract.
 *
 * @module
 */

import { basename, dirname, join } from "@std/path";
import { stringify as stringifyYaml } from "@std/yaml";
import { parseUserYaml } from "../security/safe-yaml.ts";
import { dirPathToRoute, isMediaFile } from "../content/path-utils.ts";
import { resolveMediaTypes } from "../content/media-types.ts";
import { getMimeType } from "../content/page-loader.ts";
import type { DuneEngine } from "../core/engine.ts";
import type { DuneConfig } from "../config/types.ts";
import type { HookRegistry } from "../hooks/types.ts";
import { logger } from "../core/logger.ts";
import type { PluginEditorResolution } from "../auth/editor.ts";
import {
  type AddedMedia,
  type AuthoringEditor,
  AuthoringError,
  type BoundAuthoring,
  type CreatedPage,
  type NewPageInput,
  type PluginAuthoring,
} from "./types.ts";

export { AuthoringError, isAuthoringError } from "./types.ts";
export type {
  AddedMedia,
  AuthoringEditor,
  BoundAuthoring,
  CreatedPage,
  NewPageInput,
  PluginAuthoring,
} from "./types.ts";

/** What the service works with. */
export interface AuthoringDeps {
  engine: DuneEngine;
  hooks: HookRegistry;
  config: DuneConfig;
}

const DEFAULT_MAX_UPLOAD_MB = 25;
const MAX_TITLE = 200;
/** Types only an admin may add: documents a browser renders (served sandboxed). */
const ADMIN_ONLY_EXTENSIONS = new Set([".html", ".svg"]);

/** A URL- and folder-safe name: lower case, accents folded, letters, digits and hyphens. */
export function slugify(text: string): string {
  return text.toLowerCase()
    .replace(/ß/g, "ss")
    .normalize("NFD").replace(/\p{M}/gu, "")
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "")
    .slice(0, 80).replace(/-+$/, "");
}

/** Split a Markdown file into its frontmatter and the rest; `null` when the block is not valid YAML. */
function splitFile(src: string): { fm: Record<string, unknown>; body: string } | null {
  const match = src.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!match) return { fm: {}, body: src };
  try {
    const fm = parseUserYaml(match[1]) ?? {};
    return typeof fm === "object" && !Array.isArray(fm)
      ? { fm: fm as Record<string, unknown>, body: match[2] }
      : null;
  } catch {
    return null;
  }
}

const render = (fm: Record<string, unknown>, body: string) =>
  `---\n${stringifyYaml(fm).trimEnd()}\n---\n${body}`;

/**
 * Change only the `published:` line of the frontmatter text, so comments, quoting and
 * date formats elsewhere stay as written. Inserts the line when the key is absent.
 * `null` when the text has no frontmatter block, or the key is there in a form a line
 * edit cannot safely touch (quoted key, multi-line value): the caller re-renders then.
 */
export function editPublishedLine(
  text: string,
  published: boolean,
  hasKey: boolean,
): string | null {
  const m = text.match(/^(---\r?\n)([\s\S]*?)(\r?\n---)(?=\r?\n|$)/);
  if (!m) return null;
  const eol = m[1].endsWith("\r\n") ? "\r\n" : "\n";
  const block = m[2];
  const line = /^published:[ \t]*(?:[^\r\n#]*?)([ \t]+#[^\r\n]*)?(?=\r?$)/m;
  let next: string;
  if (line.test(block)) {
    // A value that continues on the next indented line is not a single-line edit.
    if (/^published:[ \t]*(?:[|>][^\r\n]*)?\r?\n[ \t]+\S/m.test(block)) return null;
    next = block.replace(line, (_all, comment) => `published: ${published}${comment ?? ""}`);
  } else if (hasKey) {
    return null;
  } else {
    next = `${block}${block === "" ? "" : eol}published: ${published}`;
  }
  return m[1] + next + m[3] + text.slice(m[0].length);
}

/** Create the write service of a site. */
export function createAuthoring(deps: AuthoringDeps): PluginAuthoring {
  const { engine, hooks, config } = deps;
  const contentDir = engine.contentDir;
  const storage = engine.contentStorage;
  const at = (rel: string) => join(contentDir, rel);

  /** Writes run one after another: two creations cannot take the same name. */
  let queue: Promise<unknown> = Promise.resolve();
  function inTurn<T>(work: () => Promise<T>): Promise<T> {
    const result = queue.then(work);
    queue = result.catch(() => {});
    return result;
  }

  /** Run `work`, then rebuild the index so the change is on the site. */
  const write = <T>(work: () => Promise<T>): Promise<T> =>
    inTurn(async () => {
      const value = await work();
      await engine.rebuild();
      return value;
    });

  async function allow(who: AuthoringEditor, permission: string): Promise<void> {
    if (!await who.can(permission)) throw new AuthoringError("You may not do this", 403);
  }

  function announce(
    event: "onPageCreate" | "onPageUpdate",
    who: AuthoringEditor,
    sourcePath: string,
    title: string,
  ): void {
    const payload = event === "onPageCreate"
      ? { sourcePath, title, actor: who.editor.username }
      : { sourcePath, actor: who.editor.username };
    hooks.fire(event, payload).catch((err) =>
      logger.warn("authoring.hook_failed", {
        event,
        sourcePath,
        reason: err instanceof Error ? err.message : String(err),
      })
    );
  }

  /** The indexed page at `sourcePath`, and its Markdown file split in two. */
  async function readPage(sourcePath: unknown) {
    const page = typeof sourcePath === "string"
      ? engine.pages.find((p) => p.sourcePath === sourcePath)
      : undefined;
    if (!page) throw new AuthoringError("Page not found", 404);
    let text: string;
    try {
      text = await storage.readText(at(page.sourcePath));
    } catch {
      throw new AuthoringError("Page not found", 404);
    }
    return { page, text, parts: page.format === "md" ? splitFile(text) : null };
  }

  /** An author may only touch pages they created. */
  function ownedBy(who: AuthoringEditor, fm: Record<string, unknown>): void {
    if (who.editor.relation === "author" && fm.createdBy !== who.editor.id) {
      throw new AuthoringError("You may only change pages you created", 403);
    }
  }

  /** The first free folder name among `dir`'s children for `slug`: `slug`, `slug-2`, ... */
  async function freeFolder(
    dir: string,
    slug: string,
    numbered: boolean,
  ): Promise<{ folder: string; slug: string }> {
    let names: string[] = [];
    try {
      names = (await storage.list(at(dir))).filter((e) => !e.isFile).map((e) => e.name);
    } catch { /* the folder does not exist yet */ }
    const taken = new Set(names.map((n) => n.replace(/^\d+\./, "").toLowerCase()));
    let name = slug;
    for (let n = 2; taken.has(name) || await storage.exists(at(join(dir, name))); n++) {
      name = `${slug}-${n}`;
    }
    let next = 1;
    for (const n of names) {
      const m = /^(\d+)\./.exec(n);
      if (m) next = Math.max(next, parseInt(m[1], 10) + 1);
    }
    return { folder: numbered ? `${String(next).padStart(2, "0")}.${name}` : name, slug: name };
  }

  const service: PluginAuthoring = {
    async createPage(who, input: NewPageInput): Promise<CreatedPage> {
      await allow(who, "pages.create");

      const title = typeof input.title === "string" ? input.title.trim() : "";
      if (!title || title.length > MAX_TITLE) {
        throw new AuthoringError(`A title of 1 to ${MAX_TITLE} characters is needed`);
      }
      const template = input.template ?? "default";
      if (typeof template !== "string" || !/^[a-z0-9_-]{1,64}$/i.test(template)) {
        throw new AuthoringError("Invalid template");
      }
      const slug = slugify(input.slug?.trim() || title);
      if (!slug) throw new AuthoringError("The title needs at least one letter or digit");
      const extra = input.frontmatter ?? {};
      if ("trusted_html" in extra) {
        throw new AuthoringError("trusted_html cannot be set when adding a page");
      }

      let parentDir = "";
      if (input.parent !== null && input.parent !== undefined) {
        const parent = engine.pages.find((p) => p.sourcePath === input.parent);
        if (!parent) throw new AuthoringError("Parent page not found", 404);
        parentDir = dirname(parent.sourcePath);
        if (parentDir === ".") parentDir = "";
      }

      return await write(async () => {
        const { folder } = await freeFolder(parentDir, slug, input.numbered !== false);
        const pageDir = parentDir ? `${parentDir}/${folder}` : folder;
        const sourcePath = `${pageDir}/default.md`;
        const published = input.published === true;
        const fm = {
          ...extra,
          title,
          template,
          published,
          createdBy: who.editor.id,
        };
        const body = input.body ? `\n${input.body.replace(/\s*$/, "")}\n` : "\n";
        await storage.write(at(sourcePath), render(fm, body));
        return { sourcePath, pageDir, published };
      }).then(async ({ sourcePath, pageDir, published }) => {
        const indexed = engine.pages.find((p) => p.sourcePath === sourcePath);
        announce("onPageCreate", who, sourcePath, title);
        return {
          sourcePath,
          route: indexed?.route ?? (dirPathToRoute(pageDir) || "/"),
          published,
        };
      });
    },

    async setPublished(who, sourcePath, published) {
      await allow(who, "pages.update");
      if (typeof published !== "boolean") {
        throw new AuthoringError("published must be true or false");
      }
      return await write(async () => {
        const { page, parts, text } = await readPage(sourcePath);
        if (!parts) {
          throw new AuthoringError(
            "Only Markdown pages with valid frontmatter can be published here",
          );
        }
        ownedBy(who, parts.fm);
        if (parts.fm.published !== published) {
          const edited = editPublishedLine(text, published, "published" in parts.fm);
          parts.fm.published = published;
          await storage.write(
            at(page.sourcePath),
            edited ?? render(parts.fm, parts.body),
          );
        }
        return { page, published };
      }).then(({ page, published }) => {
        announce("onPageUpdate", who, page.sourcePath, page.title);
        return { published };
      });
    },

    async addMedia(who, input) {
      await allow(who, "media.upload");
      const file = input?.file;
      if (!(file instanceof File)) throw new AuthoringError("A file is needed");

      // Only the name itself, whatever path a browser or script sends along.
      const original = (file.name.split(/[\\/]/).pop() ?? "").replace(/\p{Cc}/gu, "").trim();
      const dot = original.lastIndexOf(".");
      const extension = dot > 0 ? original.slice(dot).toLowerCase() : "";
      const types = resolveMediaTypes(config.system.content.extra_media_types).types;
      if (!extension || !isMediaFile(original, types)) {
        throw new AuthoringError("This file type is not supported", 415);
      }
      if (ADMIN_ONLY_EXTENSIONS.has(extension) && who.editor.relation !== "admin") {
        throw new AuthoringError("Only an admin may add this kind of file", 415);
      }
      if (file.size === 0) throw new AuthoringError("The file is empty");
      const maxMb = config.system.content.max_upload_mb ?? DEFAULT_MAX_UPLOAD_MB;
      if (file.size > maxMb * 1024 * 1024) {
        throw new AuthoringError(`The file is larger than ${maxMb} MB`, 413);
      }

      return await write(async () => {
        const { page, parts } = await readPage(input.page);
        if (who.editor.relation === "author") ownedBy(who, parts?.fm ?? {});
        const dir = dirname(page.sourcePath) === "." ? "" : dirname(page.sourcePath);
        const base = slugify(original.slice(0, dot)) || "file";
        let name = `${base}${extension}`;
        for (let n = 2; await storage.exists(at(join(dir, name))); n++) {
          name = `${base}-${n}${extension}`;
        }
        await storage.write(at(join(dir, name)), new Uint8Array(await file.arrayBuffer()));
        return {
          page,
          media: {
            name,
            url: `${dirPathToRoute(dir)}/${name}`,
            type: getMimeType(name, types),
            size: file.size,
          } satisfies AddedMedia,
        };
      }).then(({ page, media }) => {
        announce("onPageUpdate", who, page.sourcePath, page.title);
        return media;
      });
    },

    async removeMedia(who, input) {
      await allow(who, "media.delete");
      const name = typeof input?.name === "string" ? input.name : "";
      const types = resolveMediaTypes(config.system.content.extra_media_types).types;
      if (!name || name !== basename(name) || !isMediaFile(name, types)) {
        throw new AuthoringError("Not a file that can be removed here");
      }
      return await write(async () => {
        const { page } = await readPage(input.page);
        const dir = dirname(page.sourcePath) === "." ? "" : dirname(page.sourcePath);
        const target = at(join(dir, name));
        if (!await storage.exists(target)) throw new AuthoringError("File not found", 404);
        await storage.delete(target);
        const sidecar = `${target}.meta.yaml`;
        if (await storage.exists(sidecar)) await storage.delete(sidecar);
        return page;
      }).then((page) => {
        announce("onPageUpdate", who, page.sourcePath, page.title);
      });
    },

    async run(who, permission, work) {
      await allow(who, permission);
      return await write(work);
    },
  };

  return service;
}

/**
 * The service for one request's editor. `who` is looked up when a method is
 * called and must resolve to the editor (core has already checked it for the
 * request); a request that no longer resolves is refused with a 403.
 */
export function bindAuthoring(
  service: PluginAuthoring,
  who: () => Promise<PluginEditorResolution>,
): BoundAuthoring {
  const editor = async (): Promise<AuthoringEditor> => {
    const resolved = await who();
    if (!resolved.ok) throw new AuthoringError("You may not do this", 403);
    return resolved;
  };
  return {
    createPage: async (input) => service.createPage(await editor(), input),
    setPublished: async (sourcePath, published) =>
      service.setPublished(await editor(), sourcePath, published),
    addMedia: async (input) => service.addMedia(await editor(), input),
    removeMedia: async (input) => service.removeMedia(await editor(), input),
    run: async (permission, work) => service.run(await editor(), permission, work),
  };
}
