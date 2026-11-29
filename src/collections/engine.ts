/**
 * Collection engine — declarative page queries with filtering, sorting,
 * pagination, and chainable modifiers.
 *
 * Collections resolve against the content index (lightweight PageIndex
 * entries). Full Page objects are loaded lazily only when accessed.
 *
 * Two usage modes:
 *   1. Declarative (frontmatter) — collection definition in YAML
 *   2. Programmatic — engine.collection({ items: ..., filter: ... })
 */

import { dirname } from "@std/path";
import { effectiveOrder } from "../content/path-utils.ts";
import type {
  Collection,
  CollectionDefinition,
  CollectionSource,
  ContentFormat,
  Page,
  PageFrontmatter,
  PageIndex,
} from "../content/types.ts";
import type { TaxonomyMap } from "../content/index-builder.ts";
import type { FlexEngine } from "../flex/engine.ts";
import type { FlexRecord } from "../flex/types.ts";
import { flexRecordToPageIndex } from "../flex/page-index.ts";

/**
 * Default sort direction when `order.dir` is omitted: newest-first for
 * dates (the universal blog convention), oldest/lowest-first for
 * everything else — matching `content.pages()`'s `orderDir` default and
 * page-loader.ts's nav/sibling sort, both of which are ascending for
 * `order`/`title`. A single blanket "desc" default here previously made
 * `by: title`/`by: order` silently reverse-sort unless `dir: asc` was
 * spelled out.
 */
function defaultOrderDir(by: string): "asc" | "desc" {
  return by === "date" ? "desc" : "asc";
}

/** Options for {@link createCollectionEngine}. */
export interface CollectionEngineOptions {
  /** All page indexes */
  pages: PageIndex[];
  /** Taxonomy reverse index */
  taxonomyMap: TaxonomyMap;
  /** Function to load a full Page by source path */
  loadPage: (sourcePath: string) => Promise<Page>;
  /**
   * Optional Flex engine for `@flex` collection sources.
   * Required when any collection definition uses `{ "@flex": "type" }`.
   */
  flex?: FlexEngine;
  /**
   * Cross-site collection registry (multi-site setups).
   * Maps site IDs to their respective collection engines.
   * Required when using `{ "@site.children": "siteId:/route" }` sources.
   * Set via `setSiteRegistry()` after all sites have been bootstrapped.
   */
  siteRegistry?: Map<string, CollectionEngine>;
}

/** Per-request options of {@link CollectionEngine.resolve}. */
export interface CollectionResolveOptions {
  /**
   * Which unpublished pages to include, for an editor's request. Without it a
   * collection holds published pages only. The result belongs to that request.
   */
  includeDraft?: (page: PageIndex) => Promise<boolean>;
}

/** Resolves declarative page queries into {@link Collection} objects. Obtain via {@link createCollectionEngine}. */
export interface CollectionEngine {
  /**
   * Resolve a collection from a declarative definition.
   * @param definition The collection query definition
   * @param contextPage The page that owns this collection (for @self.* sources)
   * @param contextFrontmatter Full frontmatter of the context page (for @frontmatter sources)
   * @param requestedPage 1-based page number for paginated collections (from a route's /page:N segment). Ignored when `definition.pagination` is unset.
   */
  resolve(
    definition: CollectionDefinition,
    contextPage: PageIndex,
    contextFrontmatter?: Record<string, unknown>,
    requestedPage?: number,
    options?: CollectionResolveOptions,
  ): Promise<Collection>;

  /**
   * Query pages programmatically.
   * @param requestedPage 1-based page number for paginated collections.
   */
  query(definition: CollectionDefinition, requestedPage?: number): Promise<Collection>;

  /**
   * Rebuild with new data (after content index changes).
   */
  rebuild(pages: PageIndex[], taxonomyMap: TaxonomyMap): void;

  /**
   * Return the direct children of the page at the given route.
   * Used by `@site.children` cross-site collection sources.
   */
  getPagesAtRoute(route: string): PageIndex[];

  /**
   * Return all descendants of the page at the given route.
   * Used by `@site.descendants` cross-site collection sources.
   */
  getPageDescendants(route: string): PageIndex[];

  /**
   * Register the cross-site collection registry.
   * Called by MultisiteManager after all sites have been bootstrapped
   * so that `@site.*` collection sources can resolve pages from peer sites.
   */
  setSiteRegistry(registry: Map<string, CollectionEngine>): void;
}

/**
 * Create a collection engine.
 */
export function createCollectionEngine(
  options: CollectionEngineOptions,
): CollectionEngine {
  let { pages, taxonomyMap, loadPage } = options;
  const flex = options.flex;
  let siteRegistry = options.siteRegistry;

  function resolveSource(
    source: CollectionSource,
    contextPage: PageIndex,
    contextFrontmatter?: Record<string, unknown>,
  ): PageIndex[] {
    // Determine which source type is specified
    if ("@self.children" in source) {
      return getChildren(contextPage);
    }
    if ("@self.siblings" in source) {
      return getSiblings(contextPage);
    }
    if ("@self.modules" in source) {
      return getModules(contextPage);
    }
    if ("@self.descendants" in source) {
      return getDescendants(contextPage);
    }
    if ("@page.children" in source) {
      const targetRoute = (source as { "@page.children": string })["@page.children"];
      const target = findPageByRoute(targetRoute);
      return target ? getChildren(target) : [];
    }
    if ("@page.descendants" in source) {
      const targetRoute = (source as { "@page.descendants": string })["@page.descendants"];
      const target = findPageByRoute(targetRoute);
      return target ? getDescendants(target) : [];
    }
    if ("@taxonomy.category" in source) {
      const values = (source as { "@taxonomy.category": string | string[] })["@taxonomy.category"];
      return findByTaxonomy("category", values);
    }
    if ("@taxonomy.tag" in source) {
      const values = (source as { "@taxonomy.tag": string | string[] })["@taxonomy.tag"];
      return findByTaxonomy("tag", values);
    }
    if ("@taxonomy" in source) {
      const criteria = (source as { "@taxonomy": Record<string, string | string[]> })["@taxonomy"];
      return findByMultipleTaxonomies(criteria);
    }

    if ("@site.children" in source) {
      const spec = (source as { "@site.children": string })["@site.children"];
      const colonIdx = spec.indexOf(":");
      if (colonIdx === -1) return [];
      const siteId = spec.slice(0, colonIdx);
      const route = spec.slice(colonIdx + 1);
      return siteRegistry?.get(siteId)?.getPagesAtRoute(route) ?? [];
    }

    if ("@site.descendants" in source) {
      const spec = (source as { "@site.descendants": string })["@site.descendants"];
      const colonIdx = spec.indexOf(":");
      if (colonIdx === -1) return [];
      const siteId = spec.slice(0, colonIdx);
      const route = spec.slice(colonIdx + 1);
      return siteRegistry?.get(siteId)?.getPageDescendants(route) ?? [];
    }

    if ("@frontmatter" in source) {
      const fieldName = (source as { "@frontmatter": string })["@frontmatter"];
      if (!contextFrontmatter) return [];
      const fieldValue = contextFrontmatter[fieldName];
      if (!Array.isArray(fieldValue)) return [];
      // Each item can be a slug string or an object with a slug property
      const slugs = (fieldValue as unknown[])
        .map((item) =>
          typeof item === "string"
            ? item
            : (item as Record<string, unknown>)?.slug as string | undefined
        )
        .filter((s): s is string => typeof s === "string" && s.length > 0);
      // Preserve declaration order.
      // A slug starting with "/" is treated as a full route (unambiguous).
      // Otherwise match by the terminal route segment (last path component).
      // Full-route form is preferred when the same terminal slug exists under
      // multiple sections — e.g. use "/blog/intro" instead of "intro".
      return slugs
        .map((slug) =>
          slug.startsWith("/")
            ? pages.find((p) => p.route.toLowerCase() === slug.toLowerCase())
            : pages.find((p) => p.route.split("/").pop() === slug)
        )
        .filter((p): p is PageIndex => p !== undefined);
    }

    return [];
  }

  /**
   * Flat content file in the same directory as `page`, detected by route
   * shape: it routes one level below the page's own route. Route-based
   * rather than path-based so it always agrees with the index builder's
   * sibling-aware classification (sole-stem page folders, language
   * variants).
   */
  function isFlatSibling(page: PageIndex, p: PageIndex, myDir: string): boolean {
    if (dirname(p.sourcePath) !== myDir) return false;
    if (!p.route || !page.route || p.route === page.route) return false;
    const base = page.route.endsWith("/") ? page.route.slice(0, -1) : page.route;
    const prefix = base === "" ? "/" : base + "/";
    return p.route.startsWith(prefix) && !p.route.slice(prefix.length).includes("/");
  }

  function getChildren(page: PageIndex): PageIndex[] {
    const myDir = dirname(page.sourcePath);
    return pages.filter((p) => {
      if (p.sourcePath === page.sourcePath) return false;
      if (p.isModule) return false;
      const pDir = dirname(p.sourcePath);
      // Folder-based child: p's folder's parent is my directory
      if (dirname(pDir) === myDir) return true;
      // Flat content file in the same directory
      if (isFlatSibling(page, p, myDir)) return true;
      return false;
    });
  }

  function getSiblings(page: PageIndex): PageIndex[] {
    if (!page.parentPath) return [];
    return pages.filter((p) => {
      if (p.sourcePath === page.sourcePath) return false;
      return p.parentPath === page.parentPath && !p.isModule;
    });
  }

  function getModules(page: PageIndex): PageIndex[] {
    const myDir = dirname(page.sourcePath);
    return pages.filter((p) => {
      if (p.sourcePath === page.sourcePath) return false;
      const pDir = dirname(p.sourcePath);
      const pParent = dirname(pDir);
      return pParent === myDir && p.isModule;
    });
  }

  function getDescendants(page: PageIndex): PageIndex[] {
    const myDir = dirname(page.sourcePath);
    return pages.filter((p) => {
      if (p.sourcePath === page.sourcePath) return false;
      if (p.isModule) return false;
      const pDir = dirname(p.sourcePath);
      // Folder-based descendant: p's directory is nested under my directory
      if (pDir.startsWith(myDir + "/")) return true;
      // Flat content file in the same directory
      if (isFlatSibling(page, p, myDir)) return true;
      return false;
    });
  }

  function findPageByRoute(route: string): PageIndex | undefined {
    const withSlash = route.startsWith("/") ? route : "/" + route;
    // Indexed routes may carry a trailing slash (e.g. "/blog/") while
    // frontmatter sources naturally spell "/blog" — treat them as equal.
    const normalized = withSlash.length > 1 && withSlash.endsWith("/")
      ? withSlash.slice(0, -1)
      : withSlash;
    return pages.find((p) => {
      const pRoute = p.route.length > 1 && p.route.endsWith("/") ? p.route.slice(0, -1) : p.route;
      return pRoute === normalized;
    });
  }

  function findByTaxonomy(
    taxonomy: string,
    values: string | string[],
  ): PageIndex[] {
    const taxMap = taxonomyMap[taxonomy];
    if (!taxMap) return [];

    const valArray = Array.isArray(values) ? values : [values];
    const seen = new Set<string>();
    const results: PageIndex[] = [];

    for (const val of valArray) {
      const sourcePaths = taxMap[val];
      if (!sourcePaths) continue;
      for (const sp of sourcePaths) {
        if (seen.has(sp)) continue;
        seen.add(sp);
        const page = pages.find((p) => p.sourcePath === sp);
        if (page) results.push(page);
      }
    }

    return results;
  }

  function findByMultipleTaxonomies(
    criteria: Record<string, string | string[]>,
  ): PageIndex[] {
    let candidatePaths: Set<string> | null = null;

    for (const [taxonomy, values] of Object.entries(criteria)) {
      const taxMap = taxonomyMap[taxonomy];
      if (!taxMap) return [];

      const valArray = Array.isArray(values) ? values : [values];
      const matching = new Set<string>();

      for (const val of valArray) {
        const paths = taxMap[val];
        if (paths) {
          for (const p of paths) matching.add(p);
        }
      }

      if (candidatePaths === null) {
        candidatePaths = matching;
      } else {
        const intersection = new Set<string>();
        for (const p of candidatePaths) {
          if (matching.has(p)) intersection.add(p);
        }
        candidatePaths = intersection;
      }

      if (candidatePaths.size === 0) return [];
    }

    if (!candidatePaths) return [];
    return [...candidatePaths]
      .map((sp) => pages.find((p) => p.sourcePath === sp))
      .filter((p): p is PageIndex => p !== undefined);
  }

  function applyFilter(
    items: PageIndex[],
    filter: CollectionDefinition["filter"],
  ): PageIndex[] {
    if (!filter) return items;

    return items.filter((page) => {
      // Published filter
      if (filter.published !== undefined && page.published !== filter.published) {
        return false;
      }
      // Visible filter
      if (filter.visible !== undefined && page.visible !== filter.visible) {
        return false;
      }
      // Routable filter
      if (filter.routable !== undefined && page.routable !== filter.routable) {
        return false;
      }
      // Template filter
      if (filter.template) {
        const templates = Array.isArray(filter.template) ? filter.template : [filter.template];
        if (!templates.includes(page.template)) return false;
      }
      // Taxonomy filter
      if (filter.taxonomy) {
        for (const [taxName, taxValues] of Object.entries(filter.taxonomy)) {
          const pageValues = page.taxonomy[taxName];
          if (!pageValues) return false;

          const required = Array.isArray(taxValues) ? taxValues : [taxValues];
          const hasMatch = required.some((v) => pageValues.includes(v));
          if (!hasMatch) return false;
        }
      }
      return true;
    });
  }

  function applyOrder(
    items: PageIndex[],
    order: CollectionDefinition["order"],
  ): PageIndex[] {
    if (!order) return items;

    const sorted = [...items];
    const dir = (order.dir ?? defaultOrderDir(order.by)) === "asc" ? 1 : -1;

    sorted.sort((a, b) => {
      let result = 0;

      switch (order.by) {
        case "date": {
          const da = a.date ?? "";
          const db = b.date ?? "";
          result = da.localeCompare(db);
          break;
        }
        case "title":
          result = a.title.localeCompare(b.title);
          break;
        case "order":
          result = effectiveOrder(a.order) - effectiveOrder(b.order);
          break;
        case "random":
          result = Math.random() - 0.5;
          break;
        default:
          // Custom field — try to compare as strings
          // Custom fields would need full Page objects; for now, use order
          result = effectiveOrder(a.order) - effectiveOrder(b.order);
          break;
      }

      return result * dir;
    });

    return sorted;
  }

  function buildCollection(
    allItems: PageIndex[],
    definition: CollectionDefinition,
    overrideLoadPage?: (sourcePath: string) => Promise<Page>,
    requestedPage = 1,
    drafts?: ReadonlySet<PageIndex>,
  ): Collection {
    const pageLoader = overrideLoadPage ?? loadPage;
    // Apply default published filter
    let items = allItems.filter((p) => p.published || drafts?.has(p));

    // Apply user filters
    items = applyFilter(items, definition.filter);

    // Apply ordering
    items = applyOrder(items, definition.order);

    const total = items.length;

    let pageNum = 1;
    let totalPages = 1;
    let offset: number;
    let limit: number;

    if (definition.pagination) {
      // Paginated collections slice by pageSize + the requested page number
      // (threaded in from the route's /page:N segment), not by the
      // unrelated offset/limit frontmatter fields — otherwise every page
      // renders the same items while page/pages/hasNext/hasPrev report as
      // if slicing had happened.
      const pageSize = typeof definition.pagination === "object" ? definition.pagination.size : 10;
      totalPages = Math.max(1, Math.ceil(total / pageSize));
      pageNum = Math.min(Math.max(1, requestedPage), totalPages);
      offset = (pageNum - 1) * pageSize;
      limit = pageSize;
    } else {
      offset = definition.offset ?? 0;
      limit = definition.limit ?? total;
    }

    items = items.slice(offset, offset + limit);

    return createCollectionObject(items, total, pageNum, totalPages, pageLoader);
  }

  /** Resolve a `{ "@flex": "type" }` source into a Collection of Flex records. */
  async function resolveFlexSource(
    flexType: string,
    definition: CollectionDefinition,
    requestedPage = 1,
  ): Promise<Collection> {
    if (!flex) {
      throw new Error(
        `Collection source "@flex" requires a Flex engine. ` +
          `Pass flex to createCollectionEngine options.`,
      );
    }
    const records = await flex.list(flexType);
    const recordMap = new Map(records.map((r) => [r._id, r]));
    const indexes = records.map((r) =>
      flexRecordToPageIndex({
        id: r._id,
        type: flexType,
        fields: r,
        createdAt: r._createdAt,
        updatedAt: r._updatedAt,
      })
    );
    const flexLoader = async (sourcePath: string): Promise<Page> => {
      const id = sourcePath.split("/").pop()?.replace(".yaml", "") ?? "";
      const record = recordMap.get(id) ?? await flex.get(flexType, id);
      if (!record) throw new Error(`Flex record not found: ${sourcePath}`);
      return flexRecordToPage(record, flexType);
    };
    return buildCollection(indexes, definition, flexLoader, requestedPage);
  }

  return {
    async resolve(
      definition: CollectionDefinition,
      contextPage: PageIndex,
      contextFrontmatter?: Record<string, unknown>,
      requestedPage = 1,
      options?: CollectionResolveOptions,
    ): Promise<Collection> {
      if ("@flex" in definition.items) {
        return resolveFlexSource(
          (definition.items as { "@flex": string })["@flex"],
          definition,
          requestedPage,
        );
      }
      const sourceItems = resolveSource(definition.items, contextPage, contextFrontmatter);
      let drafts: Set<PageIndex> | undefined;
      if (options?.includeDraft) {
        drafts = new Set();
        for (const item of sourceItems) {
          if (!item.published && await options.includeDraft(item)) drafts.add(item);
        }
      }
      return buildCollection(sourceItems, definition, undefined, requestedPage, drafts);
    },

    async query(definition: CollectionDefinition, requestedPage = 1): Promise<Collection> {
      if ("@flex" in definition.items) {
        return resolveFlexSource(
          (definition.items as { "@flex": string })["@flex"],
          definition,
          requestedPage,
        );
      }
      // For programmatic queries without a context page, resolve source
      // using a dummy context (only matters for @self.* sources)
      const dummyContext: PageIndex = {
        sourcePath: "",
        route: "/",
        language: "",
        format: "md",
        template: "default",
        title: "",
        navTitle: "",
        date: null,
        published: true,
        visible: true,
        routable: true,
        isModule: false,
        order: 0,
        depth: 0,
        parentPath: null,
        taxonomy: {},
        mtime: 0,
        hash: "",
        status: "published",
      };
      const sourceItems = resolveSource(definition.items, dummyContext);
      return buildCollection(sourceItems, definition, undefined, requestedPage);
    },

    rebuild(newPages: PageIndex[], newTaxonomyMap: TaxonomyMap): void {
      pages = newPages;
      taxonomyMap = newTaxonomyMap;
    },

    getPagesAtRoute(route: string): PageIndex[] {
      const target = findPageByRoute(route);
      return target ? getChildren(target) : [];
    },

    getPageDescendants(route: string): PageIndex[] {
      const target = findPageByRoute(route);
      return target ? getDescendants(target) : [];
    },

    setSiteRegistry(registry: Map<string, CollectionEngine>): void {
      siteRegistry = registry;
    },
  };
}

// ─── Flex Object → PageIndex / Page adapters ──────────────────────────────────

/**
 * Convert a FlexRecord into a synthetic Page so collection consumers can
 * access all fields uniformly through `page.frontmatter.*`.
 *
 * Behaviour:
 * - `page.frontmatter` contains all user-defined fields plus `_id`, `_type`,
 *   `_createdAt`, `_updatedAt`.
 * - `page.html()` returns an empty string (flex records have no Markdown body).
 * - `page.component()` returns null (not a TSX content page).
 * - `page.media` is empty (flex records have no co-located media).
 */
function flexRecordToPage(record: FlexRecord, type: string): Page {
  const { _id, _type, _createdAt, _updatedAt, ...userFields } = record;
  const title = String((userFields.name ?? userFields.title ?? _id) as string);
  const date = _createdAt ? new Date(_createdAt).toISOString().split("T")[0] : null;

  const frontmatter: PageFrontmatter = {
    title,
    date,
    ...userFields,
    _id,
    _type,
    _createdAt,
    _updatedAt,
  } as unknown as PageFrontmatter;

  return {
    sourcePath: `flex-objects/${type}/${_id}.yaml`,
    route: `/flex/${type}/${_id}`,
    language: "en",
    format: "md" as ContentFormat,
    template: `flex/${type}`,
    navTitle: title,
    frontmatter,
    rawContent: null,
    html: async () => "",
    component: async () => null,
    media: [],
    order: 0,
    depth: 0,
    isModule: false,
    modules: [],
    status: "published",
  } as unknown as Page;
}

/**
 * Create a Collection object with chainable modifiers.
 */
function createCollectionObject(
  indexItems: PageIndex[],
  total: number,
  page: number,
  totalPages: number,
  loadPage: (sourcePath: string) => Promise<Page>,
): Collection {
  // Lazy page loading — items are resolved only when accessed
  let loadedItems: Page[] | null = null;

  const loadItems = async (): Promise<Page[]> => {
    if (loadedItems) return loadedItems;
    const pages = await Promise.all(
      indexItems.map((idx) => loadPage(idx.sourcePath)),
    );
    // Populate excerpt on each page while we're already in an async context.
    // summary() is lazyOnce-cached on the Page object, so this is idempotent
    // across concurrent collection loads. Templates can then read item.excerpt
    // synchronously without any async calls in JSX.
    await Promise.all(
      pages.map(async (p) => {
        p.excerpt = await p.summary();
      }),
    );
    loadedItems = pages;
    return loadedItems;
  };

  const collection: Collection & { load(): Promise<Page[]> } = {
    async load(): Promise<Page[]> {
      return await loadItems();
    },
    get items(): Page[] {
      // Synchronous access — returns loaded items or empty array.
      // Always call `await collection.load()` before accessing this getter to
      // guarantee items are populated. The engine pre-loads collections for
      // template rendering (see routing/routes.ts), so templates receive a
      // fully loaded collection. In programmatic contexts, call load() first.
      if (loadedItems) return loadedItems;
      // Trigger background load and return empty for this synchronous access.
      // A .catch() is attached to prevent unhandled rejection if load fails.
      loadItems().catch((err) => {
        console.error("[dune] Failed to load collection items:", err);
      });
      return [];
    },
    total,
    page,
    pages: totalPages,
    hasNext: page < totalPages,
    hasPrev: page > 1,

    order(by: string, dir?: "asc" | "desc"): Collection {
      const sorted = [...indexItems].sort((a, b) => {
        const mult = (dir ?? defaultOrderDir(by)) === "asc" ? 1 : -1;
        switch (by) {
          case "date":
            return ((a.date ?? "").localeCompare(b.date ?? "")) * mult;
          case "title":
            return a.title.localeCompare(b.title) * mult;
          case "order":
            return (effectiveOrder(a.order) - effectiveOrder(b.order)) * mult;
          default:
            return 0;
        }
      });
      return createCollectionObject(sorted, sorted.length, 1, 1, loadPage);
    },

    filter(fn: (page: Page) => boolean): Collection {
      // filter() requires items to be loaded first (via await collection.load()).
      // If called before loading, warn and return an empty collection rather
      // than silently returning wrong data with no indication of the problem.
      if (!loadedItems) {
        console.warn(
          "[dune] collection.filter() called before items were loaded. " +
            "Call `await collection.load()` first to populate items.",
        );
        return createCollectionObject([], 0, 1, 1, loadPage);
      }
      const filtered = loadedItems.filter(fn);
      const filteredIndexes = filtered.map((p) =>
        indexItems.find((idx) => idx.sourcePath === p.sourcePath)!
      ).filter(Boolean);
      return createCollectionObject(
        filteredIndexes,
        filteredIndexes.length,
        1,
        1,
        loadPage,
      );
    },

    slice(start: number, end?: number): Collection {
      const sliced = indexItems.slice(start, end);
      return createCollectionObject(sliced, sliced.length, 1, 1, loadPage);
    },

    paginate(size: number, pageNum: number = 1): Collection {
      const offset = (pageNum - 1) * size;
      const paged = indexItems.slice(offset, offset + size);
      const pages = Math.ceil(indexItems.length / size);
      return createCollectionObject(
        paged,
        indexItems.length,
        pageNum,
        pages,
        loadPage,
      );
    },
  };

  return collection;
}
