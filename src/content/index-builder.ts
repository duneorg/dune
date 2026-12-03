/**
 * Content index builder — scans content directory and builds the PageIndex.
 *
 * This is the heart of Dune's performance story:
 *   - Scans content directory once, parses ALL frontmatter (not body)
 *   - Produces a lightweight PageIndex[] for routing, collections, taxonomy
 *   - Incremental updates: only reparse changed files (mtime/hash comparison)
 *   - Never loads full page content — that's lazy, on-demand
 *
 * Format-aware indexing:
 *   - .md / .mdx → Parse YAML frontmatter between --- delimiters
 *   - .tsx → Fast path: read .frontmatter.yaml sidecar. Fallback: AST extract.
 */

import { dirname } from "@std/path";
import { isWithinPublishWindow, parseScheduleDate } from "./schedule.ts";
import { ContentError } from "../core/errors.ts";
import type { StorageAdapter, StorageEntry, StorageStat } from "../storage/types.ts";
import type { ContentFormat, PageFrontmatter, PageIndex } from "./types.ts";
import type { FormatRegistry } from "./formats/registry.ts";
import type { BlueprintMap } from "../blueprints/types.ts";
import { validateFrontmatter } from "../blueprints/validator.ts";
import { normalizeRoutePath, parseRolesDirective, parseRolesSpec } from "../auth/gating.ts";
import type { RolesDirective } from "../auth/gating.ts";
import {
  calculateDepth,
  dirPathToRoute,
  getParentPath,
  isContentFile,
  isFlatContentFile,
  isInDraftsFolder,
  isInModuleFolder,
  isMetadataFile,
  parseContentFilename,
  parseFolderName,
  type RouteFileContext,
  sourcePathToRoute,
} from "./path-utils.ts";
import { logger } from "../core/logger.ts";

/** Options for {@link buildIndex} and {@link updateIndex}. */
export interface IndexBuilderOptions {
  /** Storage adapter for reading files */
  storage: StorageAdapter;
  /** Content directory path (relative to storage root) */
  contentDir: string;
  /** Format handler registry */
  formats: FormatRegistry;
  /** Explicit home page slug from config (overrides autodetect) */
  siteHome?: string;
  /** Supported language codes for i18n (e.g. ["en", "de", "fr"]) */
  supportedLanguages?: string[];
  /** Default language for files without suffix (from config) */
  defaultLanguage?: string;
  /**
   * Blueprint map for frontmatter validation.
   * When provided, each page's frontmatter is validated against the blueprint
   * matching its template name.  Violations are added to BuildResult.errors
   * (non-fatal — the page is still indexed).
   */
  blueprints?: BlueprintMap;
  /**
   * Custom frontmatter field names (or dot-paths) to extract into
   * `PageIndex.extra` for use in facet filtering and counting.
   *
   * Sourced from `system.search.facets[].field` in `site.yaml`. Fields that
   * resolve to a string or string[] are stored; others are silently skipped.
   *
   * Standard `PageIndex` fields (template, taxonomy, date, etc.) are always
   * available and do not need to be declared here.
   *
   * @example ["subtype", "taxonomy.category"]
   */
  facetFields?: string[];
  /**
   * Template names available in the active theme (stems of `.tsx` files in
   * the theme's `templates/` directory).
   *
   * When provided, a content file whose stem matches a template name is
   * treated as a template selector for its parent folder rather than a flat
   * content file — enabling Grav-style page folders like
   * `blog/my-post/post.md` → `/blog/my-post`.
   */
  templateNames?: Set<string>;
  /**
   * Site-wide default `roles:` value (`site.auth.default_roles`), applied to
   * every page that neither declares `roles:` nor inherits one. A page opts
   * out with `roles: public`.
   */
  defaultRoles?: unknown;
  /**
   * `site.auth.login_path`. The page served at this route is never gated by
   * inheritance or the site default (a visitor must be able to reach the page
   * they are sent to in order to sign in); its own `roles:` still applies.
   */
  loginPath?: string;
  /**
   * {@link updateIndex} only: the errors the previous index reported. Those of
   * a file that is reused unchanged are kept, since its frontmatter is not read
   * again.
   */
  existingErrors?: IndexError[];
  /**
   * {@link updateIndex} only: a file modified at or after this time (epoch ms)
   * is read again even when its modification time equals the indexed one. A
   * file saved twice within the clock's resolution would otherwise keep its
   * first version; pass the previous build's start minus a couple of seconds.
   */
  reindexNewerThan?: number;
}

/** Return type of {@link buildIndex} — the page index, taxonomy map, and build statistics. */
export interface BuildResult {
  /** The built page index */
  pages: PageIndex[];
  /** Taxonomy reverse index: { tag: { deno: ["path1", "path2"] } } */
  taxonomyMap: TaxonomyMap;
  /** Number of files scanned */
  scanned: number;
  /** Number of pages indexed */
  indexed: number;
  /** Errors encountered (non-fatal) */
  errors: IndexError[];
  /** Build duration in milliseconds */
  duration: number;
  /** Detected or configured home page slug (e.g., "home", "efficiency") */
  homeSlug: string;
  /** {@link updateIndex} only: how many files were read again. */
  reindexed?: number;
}

/** Non-fatal error encountered while indexing a content file. */
export interface IndexError {
  path: string;
  message: string;
}

/** Taxonomy reverse index */
export type TaxonomyMap = Record<string, Record<string, string[]>>;

/**
 * Build a complete content index from scratch.
 */
export async function buildIndex(
  options: IndexBuilderOptions,
): Promise<BuildResult> {
  const start = performance.now();
  const {
    storage,
    contentDir,
    formats,
    siteHome,
    supportedLanguages,
    defaultLanguage,
    blueprints,
    facetFields,
    templateNames,
  } = options;
  const defaultLang = defaultLanguage ?? "en";

  const pages: PageIndex[] = [];
  const taxonomyMap: TaxonomyMap = {};
  const errors: IndexError[] = [];
  let scanned = 0;

  // Recursively scan the content directory
  let entries: StorageEntry[];
  try {
    entries = await storage.listRecursive(contentDir);
  } catch (err) {
    throw new ContentError(
      `Failed to scan content directory "${contentDir}": ${err}`,
    );
  }

  // Process each file
  for (const entry of entries) {
    scanned++;

    // Skip directories, metadata files, and non-content files
    if (!entry.isFile) continue;
    if (isMetadataFile(entry.name)) continue;
    if (!isContentFile(entry.name)) continue;

    // Skip files in _drafts folders
    const relativePath = stripContentDir(entry.path, contentDir);
    if (isInDraftsFolder(relativePath)) continue;

    // Parse content filename (with language variant detection when i18n configured)
    const fileInfo = parseContentFilename(entry.name, supportedLanguages);
    if (!fileInfo) continue;

    // Get the format handler
    const handler = formats.get(fileInfo.ext);
    if (!handler) {
      errors.push({
        path: entry.path,
        message: `No format handler registered for ${fileInfo.ext}`,
      });
      continue;
    }

    try {
      // Get file stats for mtime
      const stat = await storage.stat(entry.path);

      // Read file content for frontmatter extraction
      const raw = await storage.readText(entry.path);

      // Extract frontmatter (fast — no body parsing/rendering)
      const frontmatter = await handler.extractFrontmatter(raw, entry.path);

      // Build the page index entry
      const pageIndex = buildPageIndex(
        relativePath,
        fileInfo.format,
        fileInfo.template,
        frontmatter,
        stat.mtime,
        raw,
        fileInfo.language ?? defaultLang,
        facetFields,
        routeContextFor(fileInfo.language, templateNames),
      );

      if (pageIndex) {
        pages.push(pageIndex);

        // Update taxonomy map
        if (frontmatter.taxonomy) {
          updateTaxonomyMap(taxonomyMap, frontmatter.taxonomy, pageIndex.sourcePath);
        }

        // Validate frontmatter against blueprint (non-fatal)
        if (blueprints) {
          const bpErrors = validateFrontmatter(frontmatter, pageIndex.template, blueprints);
          for (const e of bpErrors) {
            errors.push({
              path: entry.path,
              message: `[${pageIndex.template} blueprint] ${e.field}: ${e.message}`,
            });
          }
        }
      }
    } catch (err) {
      errors.push({
        path: entry.path,
        message: `${err}`,
      });
    }
  }

  // Sort pages by route for consistent ordering
  pages.sort((a, b) => a.route.localeCompare(b.route));

  // Deduplicate routes: directory-based pages win over flat files.
  const finalPages = deduplicateRoutes(pages);
  applyGatingInheritance(finalPages, options.defaultRoles, options.loginPath);

  const duration = performance.now() - start;
  const homeSlug = siteHome ?? detectHomeSlug(finalPages);

  return {
    pages: finalPages,
    taxonomyMap,
    scanned,
    indexed: finalPages.length,
    errors,
    duration,
    homeSlug,
  };
}

/**
 * Incrementally update the index with changed files.
 *
 * Compares each file's modification time with the indexed one and reads only
 * those that differ. The result is what {@link buildIndex} gives for the same
 * files, provided the options that shape an entry (languages, template names,
 * facet fields, blueprints) are the ones the existing pages were built with;
 * with other options, use `buildIndex`.
 */
export async function updateIndex(
  existingPages: PageIndex[],
  _existingTaxonomy: TaxonomyMap,
  options: IndexBuilderOptions,
): Promise<BuildResult> {
  const start = performance.now();
  const {
    storage,
    contentDir,
    formats,
    siteHome,
    supportedLanguages,
    defaultLanguage,
    blueprints,
    facetFields,
    templateNames,
  } = options;
  const defaultLang = defaultLanguage ?? "en";

  // Build a map of existing pages by sourcePath
  const existing = new Map<string, PageIndex>();
  for (const page of existingPages) {
    existing.set(page.sourcePath, page);
  }

  const pages: PageIndex[] = [];
  const taxonomyMap: TaxonomyMap = {};
  const errors: IndexError[] = [];
  let scanned = 0;
  let reindexed = 0;

  let entries: StorageEntry[];
  try {
    entries = await storage.listRecursive(contentDir);
  } catch (err) {
    throw new ContentError(
      `Failed to scan content directory "${contentDir}": ${err}`,
    );
  }

  // Track which paths are still present (for detecting deletions)
  const currentPaths = new Set<string>();

  for (const entry of entries) {
    scanned++;

    if (!entry.isFile) continue;
    if (isMetadataFile(entry.name)) continue;
    if (!isContentFile(entry.name)) continue;

    const relativePath = stripContentDir(entry.path, contentDir);
    if (isInDraftsFolder(relativePath)) continue;

    const fileInfo = parseContentFilename(entry.name, supportedLanguages);
    if (!fileInfo) continue;

    currentPaths.add(relativePath);

    // Check if file has changed.
    // Note: mtime comparison has known precision limits —
    //   • FAT32/HFS+: 2-second resolution, so two saves within the same
    //     2-second window may not be detected as changed. A file modified
    //     since `reindexNewerThan` is read again for that reason.
    //   • Virtual filesystems / network shares: mtime may be 0 (see fs.ts
    //     stat() for rationale, "unknown"). Such a file is always read again.
    let stat: StorageStat;
    try {
      stat = await storage.stat(entry.path);
    } catch (err) {
      // Gone since the listing, as in buildIndex: reported, not fatal.
      errors.push({ path: entry.path, message: `${err}` });
      continue;
    }
    const existingPage = existing.get(relativePath);

    // A page with a publish window is time-dependent, so its entry can't be
    // reused on mtime alone. An mtime of 0 means "unknown" (the memory adapter, file
    // systems that keep none): two zeros are no evidence that the file is unchanged.
    if (
      existingPage && stat.mtime !== 0 && existingPage.mtime === stat.mtime &&
      !(options.reindexNewerThan !== undefined && stat.mtime >= options.reindexNewerThan) &&
      existingPage.publishAt === undefined && existingPage.unpublishAt === undefined
    ) {
      // Unchanged — reuse existing index entry
      pages.push(existingPage);
      for (const e of options.existingErrors ?? []) {
        if (e.path === entry.path) errors.push(e);
      }

      // Rebuild taxonomy from existing data
      if (existingPage.taxonomy) {
        updateTaxonomyMap(taxonomyMap, existingPage.taxonomy, existingPage.sourcePath);
      }
      continue;
    }

    // Changed or new — reindex
    reindexed++;
    const handler = formats.get(fileInfo.ext);
    if (!handler) {
      errors.push({
        path: entry.path,
        message: `No format handler registered for ${fileInfo.ext}`,
      });
      continue;
    }

    try {
      const raw = await storage.readText(entry.path);
      const frontmatter = await handler.extractFrontmatter(raw, entry.path);

      const pageIndex = buildPageIndex(
        relativePath,
        fileInfo.format,
        fileInfo.template,
        frontmatter,
        stat.mtime,
        raw,
        fileInfo.language ?? defaultLang,
        facetFields,
        routeContextFor(fileInfo.language, templateNames),
      );

      if (pageIndex) {
        pages.push(pageIndex);
        if (frontmatter.taxonomy) {
          updateTaxonomyMap(taxonomyMap, frontmatter.taxonomy, pageIndex.sourcePath);
        }

        // Validate frontmatter against blueprint (non-fatal)
        if (blueprints) {
          const bpErrors = validateFrontmatter(frontmatter, pageIndex.template, blueprints);
          for (const e of bpErrors) {
            errors.push({
              path: entry.path,
              message: `[${pageIndex.template} blueprint] ${e.field}: ${e.message}`,
            });
          }
        }
      }
    } catch (err) {
      errors.push({ path: entry.path, message: `${err}` });
    }
  }

  pages.sort((a, b) => a.route.localeCompare(b.route));

  // Deduplicate routes: directory-based pages win over flat files.
  const finalPages = deduplicateRoutes(pages);
  applyGatingInheritance(finalPages, options.defaultRoles, options.loginPath);

  const duration = performance.now() - start;
  const homeSlug = siteHome ?? detectHomeSlug(finalPages);

  return {
    pages: finalPages,
    taxonomyMap,
    scanned,
    indexed: finalPages.length,
    errors,
    duration,
    homeSlug,
    reindexed,
  };
}

// === Internal helpers ===

/** Route classification context for one file. */
function routeContextFor(
  language: string | undefined,
  templateNames: Set<string> | undefined,
): RouteFileContext {
  return { language, templateNames };
}

/** Check whether a sourcePath is a flat-file (filename stem has a numeric prefix). */
function isFlatFilePath(sp: string): boolean {
  const parts = sp.split("/");
  const fn = parts[parts.length - 1];
  const stem = fn.slice(0, fn.lastIndexOf(".") >= 0 ? fn.lastIndexOf(".") : fn.length);
  return /^\d+\./.test(stem);
}

/**
 * Resolve each page's effective access rule and write it to `gated` / `roles`.
 *
 * Precedence, first match wins:
 *   1. the page's own `roles:`
 *   2. the nearest ancestor directory's `roles:`
 *   3. the site default (`site.auth.default_roles`)
 *
 * The page at `site.auth.login_path` (if any), and its translations, count as
 * `roles: public` unless they declare their own rule.
 *
 * `roles: public` is an explicit opt-out at any level; it ends the search
 * with "open". A value that is absent or malformed means "keep looking".
 *
 * A directory's rule is the one declared by its page in the same language,
 * else by its page in another language (a section translated into DE/FR is
 * not left open because only the EN `default.md` carries `roles:`). Where
 * languages disagree, a gate beats `public`, so ambiguity fails closed.
 *
 * Idempotent: always starts from `ownRoles`, so it can be re-run whenever any
 * page or the site default changes.
 */
export function applyGatingInheritance(
  pages: PageIndex[],
  defaultRoles: unknown,
  loginPath?: string,
): void {
  const fallback = parseRolesDirective(defaultRoles);

  // The login page and its translations: every page in a folder whose page
  // sits at the login route (translations share the folder, not the route).
  const loginRoute = loginPath === undefined ? null : normalizeRoutePath(loginPath);
  const loginDirs = new Set<string>();
  if (loginRoute !== null) {
    for (const page of pages) {
      if (!isFlatFilePath(page.sourcePath) && normalizeRoutePath(page.route) === loginRoute) {
        loginDirs.add(dirname(page.sourcePath));
      }
    }
  }
  const isLoginPage = (page: PageIndex): boolean =>
    loginRoute !== null && (
      normalizeRoutePath(page.route) === loginRoute ||
      (!isFlatFilePath(page.sourcePath) && loginDirs.has(dirname(page.sourcePath)))
    );

  // Directory → the pages that represent it (folder pages, not flat siblings).
  const byDir = new Map<string, PageIndex[]>();
  for (const page of pages) {
    if (isFlatFilePath(page.sourcePath)) continue;
    const dir = dirname(page.sourcePath);
    const list = byDir.get(dir);
    if (list) list.push(page);
    else byDir.set(dir, [page]);
  }

  const dirDirective = (dir: string, language: string): RolesDirective => {
    const group = byDir.get(dir);
    if (!group) return { kind: "inherit" };
    const same = group.find((p) => p.language === language);
    if (same) {
      const own = parseRolesDirective(same.ownRoles);
      if (own.kind !== "inherit") return own;
    }
    let sawPublic = false;
    for (const p of group) {
      if (p === same) continue;
      const d = parseRolesDirective(p.ownRoles);
      if (d.kind === "gate") return d;
      if (d.kind === "public") sawPublic = true;
    }
    return sawPublic ? { kind: "public" } : { kind: "inherit" };
  };

  for (const page of pages) {
    let directive = parseRolesDirective(page.ownRoles);

    // The login page itself is reachable by anyone unless it says otherwise.
    if (directive.kind === "inherit" && isLoginPage(page)) {
      directive = { kind: "public" };
    }

    // Walk up from the page's parent folder. Stop at the first decision.
    let dir = page.parentPath;
    while (directive.kind === "inherit" && dir) {
      directive = dirDirective(dir, page.language);
      const up = dirname(dir);
      dir = up === "." || up === "" || up === dir ? null : up;
    }
    if (directive.kind === "inherit") directive = fallback;

    if (directive.kind === "gate") {
      page.gated = true;
      page.roles = directive.spec;
    } else {
      page.gated = false;
      delete page.roles;
    }
  }
}

/**
 * Deduplicate routable pages by route.
 * Directory-based pages (non-flat) win over flat-file pages when routes collide.
 * Among same-type collisions the first-encountered page wins.
 */
function deduplicateRoutes(pages: PageIndex[]): PageIndex[] {
  const nonRoutable: PageIndex[] = [];
  // Key is "route::language" — multilingual variants share a route but differ
  // by language, which is intentional and not a collision.
  const routeMap = new Map<string, PageIndex>();

  for (const page of pages) {
    if (!page.route) {
      nonRoutable.push(page);
      continue;
    }
    const key = `${page.route}::${page.language}`;
    const existing = routeMap.get(key);
    if (existing) {
      // If one page is unpublished, silently prefer the published one — no warning.
      // This covers intentional cases like README.md alongside default.md in a submodule.
      if (!page.published && existing.published) {
        continue; // existing (published) already wins — nothing to do
      }
      if (page.published && !existing.published) {
        routeMap.set(key, page); // replace unpublished incumbent with published page
        continue;
      }

      const existingIsFlat = isFlatFilePath(existing.sourcePath);
      const newIsFlat = isFlatFilePath(page.sourcePath);
      if (!existingIsFlat && newIsFlat) {
        // Existing directory-based page wins
        logger.warn("content.index.route_collision", {
          route: page.route,
          kept: existing.sourcePath,
          dropped: page.sourcePath,
          resolution: "directory-wins",
        });
      } else if (existingIsFlat && !newIsFlat) {
        // New directory-based page wins — replace
        logger.warn("content.index.route_collision", {
          route: page.route,
          kept: existing.sourcePath,
          dropped: page.sourcePath,
          resolution: "directory-wins",
        });
        routeMap.set(key, page);
      } else {
        // Both same type — keep first
        logger.warn("content.index.route_collision", {
          route: page.route,
          kept: existing.sourcePath,
          dropped: page.sourcePath,
          resolution: "first-wins",
        });
      }
    } else {
      routeMap.set(key, page);
    }
  }

  const result = [...nonRoutable, ...routeMap.values()];
  result.sort((a, b) => a.route.localeCompare(b.route));
  return result;
}

/** Build a single PageIndex entry from parsed data. */
function buildPageIndex(
  sourcePath: string,
  format: ContentFormat,
  defaultTemplate: string,
  frontmatter: PageFrontmatter,
  mtime: number,
  _rawContent: string,
  language: string,
  facetFields?: string[],
  routeCtx?: RouteFileContext,
): PageIndex | null {
  const isModule = isInModuleFolder(sourcePath);

  // Determine route
  const route = sourcePathToRoute(sourcePath, frontmatter.slug, routeCtx);

  // Non-routable pages (modules, etc.) still get indexed for collection queries
  // but with an empty route
  const finalRoute = route ?? "";

  // Determine order: flat files use their own numeric prefix; directory-based use folder prefix
  const parts = sourcePath.split("/");
  const filename = parts[parts.length - 1];
  const filenameStem = filename.slice(
    0,
    filename.lastIndexOf(".") >= 0 ? filename.lastIndexOf(".") : filename.length,
  );
  const flatMatch = filenameStem.match(/^(\d+)\.(.*)/);
  const folderName = parts.length > 1 ? parts[parts.length - 2] : "";
  const folderInfo = parseFolderName(folderName);
  const order = frontmatter.order != null
    ? frontmatter.order
    : flatMatch
    ? parseInt(flatMatch[1], 10)
    : folderInfo.order;

  // Template: frontmatter override > filename convention
  const template = frontmatter.template ?? defaultTemplate;

  // Compute a hash of the frontmatter for change detection
  const hash = computeHash(JSON.stringify(frontmatter));

  // `published: false` always wins; publish_date / unpublish_date can only
  // narrow it to a time window (see content/schedule.ts).
  const publishAt = parseScheduleDate(frontmatter.publish_date, "publish_date", sourcePath);
  const unpublishAt = parseScheduleDate(frontmatter.unpublish_date, "unpublish_date", sourcePath);
  const published = (frontmatter.published ?? true) &&
    isWithinPublishWindow(Date.now(), publishAt, unpublishAt);

  return {
    sourcePath,
    route: finalRoute,
    language,
    format,
    template,
    title: frontmatter.title || "",
    navTitle: frontmatter.nav_title || frontmatter.title || "",
    // @std/yaml (and most YAML parsers) parse bare date values like
    // `date: 2025-06-15` as JS Date objects, not strings.  The PageFrontmatter
    // type declares `date?: string` but the runtime value may be a Date.  Cast
    // through `unknown` so we can perform the runtime check and coerce to an
    // ISO date string ("YYYY-MM-DD"), ensuring PageIndex.date is always
    // string|null as declared regardless of parser behaviour.
    date: (frontmatter.date as unknown) instanceof Date
      ? (frontmatter.date as unknown as Date).toISOString().slice(0, 10)
      : (frontmatter.date ?? null),
    ...normaliseDateModified(frontmatter.dateModified),
    published,
    ...(publishAt !== undefined ? { publishAt } : {}),
    ...(unpublishAt !== undefined ? { unpublishAt } : {}),
    status: inferStatus(frontmatter, published),
    visible: frontmatter.visible ?? true,
    routable: frontmatter.routable ?? true,
    isModule,
    order,
    depth: isFlatContentFile(sourcePath, routeCtx) && finalRoute
      ? Math.max(0, finalRoute.split("/").filter(Boolean).length - 1)
      : calculateDepth(sourcePath),
    parentPath: isFlatContentFile(sourcePath, routeCtx)
      ? (sourcePath.split("/").slice(0, -1).join("/") || null)
      : getParentPath(sourcePath),
    taxonomy: frontmatter.taxonomy ?? {},
    // Own declaration only; `applyGatingInheritance` overwrites `gated` and
    // `roles` with the effective values once every page is indexed.
    gated: parseRolesSpec(frontmatter.roles) !== null,
    roles: frontmatter.roles,
    ownRoles: frontmatter.roles,
    mtime,
    hash,
    coverImage: buildCoverImageUrl(sourcePath, frontmatter.image as string | undefined),
    fileUrl: buildFileUrl(
      sourcePath,
      frontmatter.file as string | undefined,
      frontmatter.file_url as string | undefined,
    ),
    termPageFor: normaliseTermPageFor(frontmatter.termPageFor),
    extra: extractFacetExtra(frontmatter, facetFields),
  };
}

/**
 * Coerce the raw `dateModified` frontmatter value to `{ dateModified: "YYYY-MM-DD" }`,
 * or `{}` when it is absent or not a valid date (callers then fall back to mtime).
 * The YAML parser may yield a Date for unquoted dates, so both forms are accepted.
 */
function normaliseDateModified(raw: unknown): { dateModified?: string } {
  let iso: string | undefined;
  if (raw instanceof Date) {
    if (!Number.isNaN(raw.getTime())) iso = raw.toISOString().slice(0, 10);
  } else if (typeof raw === "string") {
    const m = /^(\d{4}-\d{2}-\d{2})(?:$|[T ])/.exec(raw.trim());
    // Round-trip, not just Date.parse(): V8 rolls "2024-02-31" over to Mar 2
    // instead of rejecting it, and the raw string would reach <lastmod>.
    if (m && new Date(`${m[1]}T00:00:00Z`).toISOString().slice(0, 10) === m[1]) iso = m[1];
  }
  return iso ? { dateModified: iso } : {};
}

/**
 * Normalise the raw `termPageFor` frontmatter value to a consistent
 * `Record<vocab, value>` form, or `undefined` if not set.
 *
 * - `"ewr"` → `{ tag: "ewr" }` (string → implied `tag` vocab)
 * - `{ category: "politics" }` → `{ category: "politics" }` (passthrough)
 * - `undefined` / anything else → `undefined`
 */
function normaliseTermPageFor(
  raw: unknown,
): Record<string, string> | undefined {
  if (!raw) return undefined;
  if (typeof raw === "string" && raw.trim()) {
    return { tag: raw.trim() };
  }
  if (typeof raw === "object" && !Array.isArray(raw)) {
    const result: Record<string, string> = {};
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      if (typeof v === "string" && v.trim()) result[k] = v.trim();
    }
    return Object.keys(result).length > 0 ? result : undefined;
  }
  return undefined;
}

/**
 * Extract declared facet field values from frontmatter into a flat map for
 * storage in `PageIndex.extra`.
 *
 * Only string and string[] values are stored; other types are skipped.
 * Dot-paths (e.g. "taxonomy.category") are resolved via `resolveDotPath`.
 * Returns `undefined` when no fields are declared or none resolve.
 */
function extractFacetExtra(
  frontmatter: PageFrontmatter,
  fields?: string[],
): Record<string, string | string[]> | undefined {
  if (!fields?.length) return undefined;
  const result: Record<string, string | string[]> = {};
  for (const field of fields) {
    const val = resolveDotPath(frontmatter as Record<string, unknown>, field);
    if (typeof val === "string") {
      result[field] = val;
    } else if (Array.isArray(val)) {
      const strs = val.filter((v): v is string => typeof v === "string");
      if (strs.length) result[field] = strs;
    }
  }
  return Object.keys(result).length > 0 ? result : undefined;
}

/**
 * Resolve a dot-path into a plain object, e.g. "taxonomy.category" →
 * obj.taxonomy?.category. Returns undefined if any segment is missing.
 */
function resolveDotPath(obj: Record<string, unknown>, path: string): unknown {
  const parts = path.split(".");
  let cur: unknown = obj;
  for (const p of parts) {
    if (cur === null || cur === undefined || typeof cur !== "object") return undefined;
    cur = (cur as Record<string, unknown>)[p];
  }
  return cur;
}

/** Update the taxonomy reverse index. */
function updateTaxonomyMap(
  map: TaxonomyMap,
  taxonomy: Record<string, string[]>,
  sourcePath: string,
): void {
  for (const [taxName, values] of Object.entries(taxonomy)) {
    if (!map[taxName]) map[taxName] = {};

    const valArray = Array.isArray(values) ? values : [values];
    for (const val of valArray) {
      const strVal = String(val);
      if (!map[taxName][strVal]) map[taxName][strVal] = [];
      if (!map[taxName][strVal].includes(sourcePath)) {
        map[taxName][strVal].push(sourcePath);
      }
    }
  }
}

/** Strip the content directory prefix from a path. */
function stripContentDir(path: string, contentDir: string): string {
  if (path.startsWith(contentDir + "/")) {
    return path.slice(contentDir.length + 1);
  }
  return path;
}

/** Infer workflow status from frontmatter. */
function inferStatus(
  frontmatter: PageFrontmatter,
  published: boolean,
): "draft" | "in_review" | "published" | "archived" {
  // Explicit status takes precedence
  const status = frontmatter.status;
  if (
    status === "draft" || status === "in_review" ||
    status === "published" || status === "archived"
  ) {
    return status;
  }
  // Infer from the effective published flag (includes the publish window)
  return published ? "published" : "draft";
}

/**
 * Detect the home page slug from content structure.
 *
 * Finds the first ordered top-level folder (lowest numeric prefix > 0).
 * Falls back to "home" if no ordered folders are found (backward compatibility).
 */
export function detectHomeSlug(pages: PageIndex[]): string {
  // Find top-level pages with explicit ordering
  const ordered = pages
    .filter((p) => p.depth === 0 && p.order > 0)
    .sort((a, b) => a.order - b.order);

  if (ordered.length > 0) {
    // Extract the folder slug from the first ordered page's sourcePath
    const parts = ordered[0].sourcePath.split("/");
    if (parts.length > 0) {
      const info = parseFolderName(parts[0]);
      return info.slug;
    }
  }

  // Fallback for backward compatibility
  return "home";
}

/**
 * Derive the cover image URL from the page's `image` frontmatter field.
 *
 * The image field is expected to be a filename (e.g. "cover.jpg") co-located
 * with the content file. The URL is built from the route-based path for the
 * page's directory (numeric prefixes stripped).
 *
 * @example
 *   sourcePath: "02.blog/01.post/default.md"
 *   image: "cover.jpg"
 *   → "/blog/post/cover.jpg"
 */
function buildCoverImageUrl(sourcePath: string, image: string | undefined): string | undefined {
  if (!image || typeof image !== "string") return undefined;
  const dir = sourcePath.split("/").slice(0, -1).join("/");
  if (!dir) return undefined;
  return `${dirPathToRoute(dir)}/${image}`;
}

/**
 * Derive the file redirect URL for a file-type page.
 *
 * Accepts either:
 *   - `file` frontmatter (filename only) → auto-computes `/{route-prefix}/{file}`
 *   - `file_url` frontmatter (explicit URL) → used as-is (backward compat)
 *
 * `file` takes precedence over `file_url` when both are present.
 */
function buildFileUrl(
  sourcePath: string,
  file: string | undefined,
  fileUrl: string | undefined,
): string | undefined {
  if (file && typeof file === "string") {
    const dir = sourcePath.split("/").slice(0, -1).join("/");
    if (!dir) return undefined;
    return `${dirPathToRoute(dir)}/${file}`;
  }
  if (fileUrl && typeof fileUrl === "string") {
    return fileUrl;
  }
  return undefined;
}

/** Compute a simple hash of a string for change detection. */
function computeHash(input: string): string {
  // Use a simple hash for v0.1 — not crypto-strength, just change detection
  let hash = 0;
  for (let i = 0; i < input.length; i++) {
    const char = input.charCodeAt(i);
    hash = ((hash << 5) - hash) + char;
    hash |= 0; // Convert to 32-bit int
  }
  return hash.toString(36);
}
