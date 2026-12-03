/**
 * Search engine — full-text search over the content index.
 *
 * Builds a lightweight inverted index from page titles, frontmatter,
 * and content bodies. Supports incremental updates and relevance scoring.
 *
 * For v0.1: in-memory index built at startup. No persistence.
 * Future: store index in .dune/search-index.json or KV.
 */

import type { PageIndex } from "../content/types.ts";
import { stripTags } from "../security/sanitize-html.ts";
import { flexRecordToPageIndex } from "../flex/page-index.ts";
import type { StorageAdapter } from "../storage/types.ts";
import type { FormatRegistry } from "../content/formats/registry.ts";
import type { DuneConfig } from "../config/types.ts";

/** Options for {@link createSearchEngine}. */
export interface SearchEngineOptions {
  /** All page indexes */
  pages: PageIndex[];
  /** Storage adapter for reading content files */
  storage: StorageAdapter;
  /** Content directory (relative to storage root) */
  contentDir: string;
  /** Format handlers for extracting body text */
  formats: FormatRegistry;
  /**
   * Additional frontmatter field names to include in the full-text index.
   * By default only title, template, taxonomy values, and body text are indexed.
   * Specify extra field names here to make custom frontmatter fields searchable.
   * @example ["summary", "author", "tags"]
   */
  customFields?: string[];
  /**
   * Per-field relevance weight multipliers (field name → multiplier).
   * Keys: "title", "body", "summary", or any customField name.
   * Default weight for any unspecified field: 1.
   */
  fieldWeights?: Record<string, number>;
  /** Return highlighted excerpts. Default: true */
  highlightMatches?: boolean;
  /** Character length of returned excerpts. Default: 160 */
  excerptLength?: number;
  /**
   * Pre-loaded Flex Object records to index alongside content pages.
   * Each entry produces a synthetic PageIndex at route /flex/{type}/{id}.
   */
  flexRecords?: Array<{
    type: string;
    id: string;
    fields: Record<string, unknown>;
  }>;
  /**
   * Records injected by plugins (e.g. extracted PDF text) to index alongside
   * content pages. Unlike `pages`, these are indexed from the in-memory
   * `body`/`fields` without reading a content file, and each carries its own
   * result `route`. Collected via the `onSearchRecordsCollect` hook.
   */
  injectedRecords?: InjectedSearchRecord[];
}

/**
 * A search record contributed by a plugin via the `onSearchRecordsCollect`
 * hook. Indexed from memory (no file read) and surfaced as a synthetic
 * {@link PageIndex} at `route`.
 */
export interface InjectedSearchRecord {
  /** Result link and unique index key, e.g. `/pdf/issue-1.pdf`. */
  route: string;
  /** Display title. */
  title: string;
  /** Plain text body to full-text index. */
  body: string;
  /** Optional additional indexed fields (field name → text). */
  fields?: Record<string, string>;
  /** Template label for facets/filtering. Default: `"page"`. */
  template?: string;
}

/** A single result returned by {@link SearchEngine.search}. */
export interface SearchResult {
  /** The matched page */
  page: PageIndex;
  /** Relevance score (higher = better) */
  score: number;
  /** Matching excerpt/context around the hit */
  excerpt: string;
  /** Query terms that matched (for <mark> highlighting) */
  highlights?: string[];
  /** Facet field values extracted from this result's frontmatter */
  facetValues?: Record<string, string | string[]>;
}

/**
 * Narrows results to documents whose `field` resolves to exactly `value`.
 * `field` is either a {@link PageIndex} top-level property name (`template`,
 * `language`) or a facet field declared via `system.search.facets[].field`
 * in `site.yaml`, resolved from {@link PageIndex.extra}.
 */
export interface SearchFilter {
  field: string;
  value: string;
}

/** Options accepted by {@link SearchEngine.search}. */
export interface SearchOptions {
  /** Narrow results to a single field=value match. */
  filter?: SearchFilter;
  /** Result order. Default: `"relevance"`. */
  sort?: "relevance" | "date";
  /**
   * Skip this many matching results before collecting `limit` of them —
   * for paging through a result set. Default: `0`.
   */
  offset?: number;
}

/** Value → count map returned by {@link SearchEngine.facetCounts}. */
export type FacetCounts = Record<string, number>;

/**
 * What changed since a search engine last indexed, for {@link SearchEngine.update}.
 * Core compares the page index and the plugin-injected records with those it last
 * handed the engine, so only what differs is listed.
 */
export interface SearchChanges {
  /** The whole current page index (what `rebuild()` would receive). */
  pages: PageIndex[];
  /** Pages added, or whose index entry (including its file's modification time) changed. */
  upsert: PageIndex[];
  /**
   * Pages that no longer exist, and the previous entry of a page whose route
   * changed (a moved page is removed at its old route and upserted at the new one).
   */
  remove: PageIndex[];
  /** The plugin-injected records, as `rebuild()` would receive them. */
  injected: {
    /** Every current record. */
    all: InjectedSearchRecord[];
    /** Records added, or whose content changed. */
    upsert: InjectedSearchRecord[];
    /** Records that no longer exist. */
    remove: InjectedSearchRecord[];
  };
}

/** Full-text search engine over the Dune content index. Obtain via {@link createSearchEngine}. */
export interface SearchEngine {
  /** Build the search index (call after content index is ready) */
  build(): Promise<void>;
  /**
   * Search for pages matching a query.
   *
   * Async to allow external search backends (e.g. Meilisearch) to make
   * network calls. The built-in in-memory engine resolves immediately.
   */
  search(
    query: string,
    limit?: number,
    options?: SearchOptions,
  ): Promise<SearchResult[]>;
  /**
   * Count distinct values of `field` across all documents matching `query`
   * (ignoring `limit` and any filter) — used to render facet tabs with
   * counts. Optional: engines that don't implement faceting simply omit it,
   * and callers should treat a missing method as "no counts available".
   */
  facetCounts?(query: string, field: string): Promise<FacetCounts>;
  /**
   * Rebuild the index (after content changes).
   *
   * `injectedRecords` are the plugin-contributed records collected afresh for
   * this rebuild (`onSearchRecordsCollect` fires again on every rebuild). The
   * array is the same one the engine was handed at creation, updated in
   * place, so an engine that kept that reference already sees them; an engine
   * that copied it takes them from here.
   */
  rebuild(pages: PageIndex[], injectedRecords?: InjectedSearchRecord[]): Promise<void>;
  /**
   * Apply a content change to the index without rebuilding it. Optional: the
   * search manager calls it, instead of `rebuild()`, on an engine that has
   * indexed before and whose last operation succeeded. An engine without it, or
   * one that is failing, gets a full `rebuild()`; so does one whose `update()`
   * throws, on the manager's usual retry.
   *
   * `upsert` includes pages that stopped being published: drop them from the
   * index (a page counts only while `published` and routable). Do not remove a
   * document that a page in `changes.pages` still needs, such as one that shares
   * its route.
   */
  update?(changes: SearchChanges): Promise<void>;
  /**
   * Return autocomplete suggestions for a given prefix string.
   *
   * Async to allow external search backends to serve suggestions from
   * a network call. The built-in engine resolves immediately.
   *
   * @param prefix - The text the user has typed so far
   * @param limit  - Maximum number of suggestions (default: 10)
   */
  suggest(prefix: string, limit?: number): Promise<string[]>;
}

/**
 * Payload for the `onSearchRecordsCollect` hook.
 *
 * Plugins push entries onto `records` to add them to the search index
 * (e.g. extracted PDF text). Fired once during bootstrap before the search
 * engine is created.
 */
export interface SearchRecordsCollectContext {
  records: InjectedSearchRecord[];
}

/**
 * Payload for the `onSearchEngineCreate` hook.
 *
 * A plugin may assign `engine` to replace the built-in search engine (e.g.
 * a Meilisearch backend). If no handler sets it, Dune falls back to the
 * built-in in-memory engine. The context also carries the indexable inputs
 * (pages, injected records) so a plugin engine can index them itself.
 */
export interface SearchEngineCreateContext {
  /**
   * Register a named engine with the SearchManager.
   * Call `register("meilisearch", engine)` to add the engine to the registry
   * without immediately making it active. Optionally call `setActiveEngine` to
   * switch — otherwise the built-in engine remains active.
   */
  register: (name: string, engine: SearchEngine) => void;
  /**
   * Switch the active engine. Must have been registered via `register` first.
   * To activate at startup, call this after `register` inside the hook handler.
   */
  setActiveEngine: (name: string) => void;
  /** Content pages available to index. */
  pages: PageIndex[];
  /** Records collected from the `onSearchRecordsCollect` hook. */
  injectedRecords: InjectedSearchRecord[];
  /** Storage adapter for the site. */
  storage: StorageAdapter;
  /** Content directory (relative to storage root). */
  contentDir: string;
  /** Merged site configuration (read-only). */
  config: DuneConfig;
  /** Format handlers for extracting body text. */
  formats: FormatRegistry;
  /**
   * Load a page's plain-text body. Provided so an alternative engine can
   * index the same body text the built-in engine does, without reading files
   * itself. Equivalent to {@link loadPageBodyText} bound to this context.
   */
  loadText: (page: PageIndex) => Promise<string>;
}

/** Internal document representation for the index */
interface IndexedDocument {
  sourcePath: string;
  /** Concatenated searchable text (lowercased) */
  text: string;
  /** Title text (lowercased, for weighted scoring) */
  titleText: string;
  /** Summary/description text (lowercased, for weighted scoring) */
  summaryText: string;
  /** Body text (lowercased, for weighted scoring) */
  bodyText: string;
  /** Per-custom-field text (lowercased) keyed by field name */
  customFieldTexts: Record<string, string>;
  /** Original (non-lowercased) text for excerpt generation */
  rawText: string;
  /** The PageIndex entry */
  page: PageIndex;
  /** Raw frontmatter for facet extraction */
  frontmatter: Record<string, unknown>;
}

/**
 * Strip markdown and HTML markup from a string for plain-text indexing.
 */
export function stripSearchMarkup(body: string): string {
  return stripTags(
    body
      .replace(/```[\s\S]*?```/g, "") // Remove code blocks
      .replace(/`[^`]+`/g, "") // Remove inline code
      .replace(/!\[[^\]]*\]\([^)]+\)/g, "") // Remove images
      .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1"), // Links → text
  )
    .replace(/^#{1,6}\s+/gm, "") // Remove headers syntax
    .replace(/\*\*([^*]+)\*\*/g, "$1") // Bold → text
    .replace(/\*([^*]+)\*/g, "$1") // Italic → text
    .replace(/^[-*+]\s+/gm, "") // List markers
    .replace(/^>\s+/gm, "") // Blockquotes
    .replace(/---+/g, "") // Horizontal rules
    .replace(/\n{2,}/g, "\n");
}

/**
 * Load and plain-text-strip a page's body from storage.
 *
 * Exposed so an alternative search engine (e.g. a Meilisearch backend
 * provided via `onSearchEngineCreate`) can obtain the same body text the
 * built-in engine indexes, without re-implementing file reading. Returns an
 * empty string if the file is missing or has no extractable body.
 */
export async function loadPageBodyText(
  page: PageIndex,
  ctx: { storage: StorageAdapter; contentDir: string; formats: FormatRegistry },
): Promise<string> {
  try {
    const filePath = `${ctx.contentDir}/${page.sourcePath}`;
    const raw = await ctx.storage.readText(filePath);
    const handler = ctx.formats.getForFile(page.sourcePath);
    if (!handler) return "";
    const body = handler.extractBody(raw, filePath);
    return body ? stripSearchMarkup(body) : "";
  } catch {
    return "";
  }
}

/**
 * Create a search engine.
 */
export function createSearchEngine(
  options: SearchEngineOptions,
): SearchEngine {
  let { pages, storage, contentDir, formats } = options;
  const fieldWeights = options.fieldWeights ?? {};
  const highlightMatches = options.highlightMatches ?? true;
  const excerptLength = options.excerptLength ?? 160;
  const flexRecords = options.flexRecords ?? [];
  const injectedRecords = options.injectedRecords ?? [];

  // Inverted index: term → Set<sourcePath>
  const invertedIndex = new Map<string, Set<string>>();
  // Document store: sourcePath → IndexedDocument
  const documents = new Map<string, IndexedDocument>();

  /**
   * Tokenize text into searchable terms.
   */
  function tokenize(text: string): string[] {
    return text
      .toLowerCase()
      .replace(/[^\w\s-]/g, " ")
      .split(/\s+/)
      .filter((t) => t.length >= 2);
  }

  /**
   * Index a single document.
   */
  function indexDocument(doc: IndexedDocument): void {
    documents.set(doc.sourcePath, doc);

    const terms = tokenize(doc.text);
    const titleTerms = tokenize(doc.titleText);

    // Index body terms
    for (const term of terms) {
      if (!invertedIndex.has(term)) {
        invertedIndex.set(term, new Set());
      }
      invertedIndex.get(term)!.add(doc.sourcePath);
    }

    // Index title terms (they're already in the text, but this ensures coverage)
    for (const term of titleTerms) {
      if (!invertedIndex.has(term)) {
        invertedIndex.set(term, new Set());
      }
      invertedIndex.get(term)!.add(doc.sourcePath);
    }
  }

  /**
   * Strip markdown and HTML markup from a string for plain-text indexing.
   */
  const stripMarkup = stripSearchMarkup;

  /**
   * Extract searchable text from a page's content.
   * Returns structured per-field text for weighted scoring.
   */
  async function extractTextFields(page: PageIndex): Promise<{
    titleText: string;
    summaryText: string;
    bodyText: string;
    customFieldTexts: Record<string, string>;
    rawBodyText: string;
    frontmatter: Record<string, unknown>;
  }> {
    let bodyText = "";
    let rawBodyText = "";
    let summaryText = "";
    const customFieldTexts: Record<string, string> = {};
    let frontmatter: Record<string, unknown> = {};

    // Try to read the content file for body text and custom frontmatter fields.
    try {
      const filePath = `${contentDir}/${page.sourcePath}`;
      const raw = await storage.readText(filePath);
      const handler = formats.getForFile(page.sourcePath);

      if (handler) {
        const body = handler.extractBody(raw, filePath);
        if (body) {
          const plain = stripMarkup(body);
          rawBodyText = plain;
          bodyText = plain.toLowerCase();
        }

        // Extract custom frontmatter fields (same raw file, no extra I/O)
        const customFields = options.customFields;
        const fm = await handler.extractFrontmatter(raw, filePath);
        frontmatter = fm as Record<string, unknown>;

        // Extract summary/description text from frontmatter if present.
        // PageFrontmatter.summary is an object (config), not a string — check
        // the raw frontmatter cast for a user-supplied "description" field.
        const fmAny = fm as Record<string, unknown>;
        if (typeof fmAny["description"] === "string") {
          summaryText = (fmAny["description"] as string).toLowerCase();
        } else if (typeof fmAny["excerpt"] === "string") {
          summaryText = (fmAny["excerpt"] as string).toLowerCase();
        }

        if (customFields?.length) {
          for (const field of customFields) {
            const val = fm[field];
            const parts: string[] = [];
            if (typeof val === "string") {
              parts.push(val);
            } else if (Array.isArray(val)) {
              for (const item of val) {
                if (typeof item === "string") parts.push(item);
              }
            }
            if (parts.length > 0) {
              customFieldTexts[field] = parts.join(" ").toLowerCase();
            }
          }
        }
      }
    } catch {
      // Content file not readable — index only metadata
    }

    return {
      titleText: page.title.toLowerCase(),
      summaryText,
      bodyText,
      customFieldTexts,
      rawBodyText,
      frontmatter,
    };
  }

  /** Build a synthetic PageIndex for a plugin-injected search record. */
  function injectedRecordToPageIndex(rec: InjectedSearchRecord): PageIndex {
    return {
      sourcePath: `injected:${rec.route}`,
      route: rec.route,
      language: "en",
      format: "md",
      template: rec.template ?? "page",
      title: rec.title,
      navTitle: rec.title,
      date: null,
      published: true,
      status: "published",
      visible: true,
      routable: true,
      isModule: false,
      order: 0,
      depth: 1,
      parentPath: null,
      taxonomy: {},
      mtime: 0,
      hash: "",
    };
  }

  /**
   * Score a search query against a document.
   *
   * @param termRegexps  Pre-compiled regexps parallel to queryTerms — one
   *   per term, compiled once per query in search() so they are not
   *   reconstructed for every candidate document.  String.match() with a
   *   /g regex resets lastIndex after each call, so the same RegExp objects
   *   are safe to reuse across multiple documents.
   */
  function scoreDocument(
    doc: IndexedDocument,
    queryTerms: string[],
    termRegexps: RegExp[],
  ): { score: number; excerpt: string; highlights: string[] } {
    let score = 0;
    const titleWeight = fieldWeights["title"] ?? 1;
    const bodyWeight = fieldWeights["body"] ?? 1;
    const summaryWeight = fieldWeights["summary"] ?? 1;
    const matchedTerms: string[] = [];

    for (let i = 0; i < queryTerms.length; i++) {
      const term = queryTerms[i];
      let termMatched = false;

      // Title match (boosted 3x × weight)
      if (doc.titleText.includes(term)) {
        score += 3 * titleWeight;
        termMatched = true;
        // Exact title match (boosted extra)
        if (doc.titleText === term) score += 5 * titleWeight;
      }

      // Summary match (2x × weight)
      if (doc.summaryText && doc.summaryText.includes(term)) {
        score += 2 * summaryWeight;
        termMatched = true;
      }

      // Body match — use pre-compiled regexp (no per-document construction)
      if (doc.bodyText) {
        const bodyMatches = (doc.bodyText.match(termRegexps[i]) || []).length;
        score += Math.min(bodyMatches, 5) * bodyWeight; // Cap at 5 per term
        if (bodyMatches > 0) termMatched = true;
      }

      // Custom field matches
      for (
        const [fieldName, fieldText] of Object.entries(doc.customFieldTexts)
      ) {
        if (fieldText.includes(term)) {
          const w = fieldWeights[fieldName] ?? 1;
          score += 1 * w;
          termMatched = true;
        }
      }

      // Taxonomy match (boosted 2x)
      for (const values of Object.values(doc.page.taxonomy)) {
        for (const val of values) {
          if (val.toLowerCase().includes(term)) {
            score += 2;
            termMatched = true;
          }
        }
      }

      if (termMatched) matchedTerms.push(term);
    }

    // Multi-term bonus: if all terms match, boost score
    const allMatch = queryTerms.every(
      (term) =>
        doc.titleText.includes(term) ||
        doc.bodyText.includes(term) ||
        doc.summaryText.includes(term) ||
        Object.values(doc.customFieldTexts).some((t) => t.includes(term)),
    );
    if (allMatch && queryTerms.length > 1) score *= 1.5;

    // Extract best excerpt from raw body text
    const excerpt = extractBestExcerpt(doc, queryTerms, excerptLength);

    return { score, excerpt, highlights: matchedTerms };
  }

  /**
   * Find the highest-density window of `length` chars in the body that
   * contains the most query terms. Falls back to the page title area.
   */
  function extractBestExcerpt(
    doc: IndexedDocument,
    queryTerms: string[],
    length: number,
  ): string {
    const text = doc.rawText || doc.titleText;
    if (!text) return "";

    const textLower = text.toLowerCase();
    let bestStart = -1;
    let bestCount = -1;

    // Slide a window of `length` characters and count matching terms per window
    const step = Math.max(1, Math.floor(length / 4));
    for (let start = 0; start < textLower.length; start += step) {
      const windowLower = textLower.slice(start, start + length);
      let count = 0;
      for (const term of queryTerms) {
        if (windowLower.includes(term)) count++;
      }
      if (count > bestCount) {
        bestCount = count;
        bestStart = start;
      }
    }

    if (bestStart < 0 || bestCount === 0) {
      // No match in body; try to find in full combined text as fallback
      const combined = doc.text;
      for (const term of queryTerms) {
        const idx = combined.indexOf(term);
        if (idx >= 0) {
          const start = Math.max(0, idx - 60);
          const end = Math.min(combined.length, start + length);
          return (start > 0 ? "..." : "") +
            text.slice(start, end).trim() +
            (end < combined.length ? "..." : "");
        }
      }
      // Absolute fallback: first N chars of text
      return text.slice(0, length).trim() + (text.length > length ? "..." : "");
    }

    const start = bestStart;
    const end = Math.min(text.length, start + length);
    return (start > 0 ? "..." : "") +
      text.slice(start, end).trim() +
      (end < text.length ? "..." : "");
  }

  /**
   * Score every indexed document against `query`, returning all matches
   * (score > 0) unsorted and unfiltered. Shared by `search()` and
   * `facetCounts()` so counts reflect the full candidate set, not just the
   * page of results returned to the caller.
   */
  function scoreAllCandidates(query: string): SearchResult[] {
    const queryTerms = tokenize(query);
    if (queryTerms.length === 0) return [];

    // Pre-compile one RegExp per term.  These are reused across all
    // candidate documents — avoids constructing N_terms × N_docs regexp
    // objects on every search call.
    const termRegexps = queryTerms.map(
      (t) => new RegExp(escapeRegex(t), "g"),
    );

    // Find candidate documents (any term matches)
    const candidates = new Set<string>();
    for (const term of queryTerms) {
      // Prefix matching for partial terms
      for (const [indexedTerm, docs] of invertedIndex.entries()) {
        if (indexedTerm.startsWith(term) || term.startsWith(indexedTerm)) {
          for (const sp of docs) candidates.add(sp);
        }
      }
    }

    const results: SearchResult[] = [];
    for (const sp of candidates) {
      const doc = documents.get(sp);
      if (!doc) continue;

      const { score, excerpt, highlights } = scoreDocument(
        doc,
        queryTerms,
        termRegexps,
      );
      if (score > 0) {
        const result: SearchResult = { page: doc.page, score, excerpt };
        if (highlightMatches) {
          result.highlights = highlights;
        }
        results.push(result);
      }
    }

    return results;
  }

  /**
   * Resolve a facet `field` name against a page: `template`/`language` read
   * the corresponding {@link PageIndex} property directly, anything else is
   * looked up in {@link PageIndex.extra} (populated from `system.search.facets`
   * in `site.yaml`).
   */
  function resolveFieldValue(
    page: PageIndex,
    field: string,
  ): string | string[] | undefined {
    if (field === "template") return page.template;
    if (field === "language") return page.language;
    return page.extra?.[field];
  }

  function matchesFilter(page: PageIndex, filter: SearchFilter): boolean {
    const val = resolveFieldValue(page, filter.field);
    if (Array.isArray(val)) return val.includes(filter.value);
    return val === filter.value;
  }

  function dateValue(page: PageIndex): number {
    return page.date ? new Date(page.date).getTime() : 0;
  }

  /** Remove a document and its terms from the index. */
  function unindex(sourcePath: string): void {
    const doc = documents.get(sourcePath);
    if (!doc) return;
    documents.delete(sourcePath);
    for (const term of new Set([...tokenize(doc.text), ...tokenize(doc.titleText)])) {
      const paths = invertedIndex.get(term);
      if (!paths) continue;
      paths.delete(sourcePath);
      if (paths.size === 0) invertedIndex.delete(term);
    }
  }

  /** Index a content page (nothing for an unpublished or unroutable one). */
  async function indexPage(page: PageIndex): Promise<void> {
    if (!page.published) return;
    if (!page.routable) return;

    const {
      titleText,
      summaryText,
      bodyText,
      customFieldTexts,
      rawBodyText,
      frontmatter,
    } = await extractTextFields(page);

    // Full combined text for inverted index
    const textParts = [
      titleText,
      page.template,
      summaryText,
      bodyText,
      ...Object.values(customFieldTexts),
    ];
    for (const values of Object.values(page.taxonomy)) {
      textParts.push(...values.map((v) => v.toLowerCase()));
    }
    const text = textParts.join(" ");

    indexDocument({
      sourcePath: page.sourcePath,
      text,
      titleText,
      summaryText,
      bodyText,
      customFieldTexts,
      rawText: rawBodyText,
      page,
      frontmatter,
    });
  }

  /** Index a plugin-injected record. */
  function indexInjected(rec: InjectedSearchRecord): void {
    const page = injectedRecordToPageIndex(rec);
    const titleText = rec.title.toLowerCase();
    const bodyText = rec.body.toLowerCase();
    const customFieldTexts: Record<string, string> = {};
    const textParts: string[] = [titleText, bodyText];

    for (const [k, v] of Object.entries(rec.fields ?? {})) {
      const lowered = v.toLowerCase();
      textParts.push(lowered);
      customFieldTexts[k] = lowered;
    }

    indexDocument({
      sourcePath: page.sourcePath,
      text: textParts.join(" "),
      titleText,
      summaryText: "",
      bodyText,
      customFieldTexts,
      rawText: rec.body,
      page,
      frontmatter: rec.fields ?? {},
    });
  }

  return {
    async build(): Promise<void> {
      invertedIndex.clear();
      documents.clear();

      for (const page of pages) await indexPage(page);

      // Index flex records
      for (const rec of flexRecords) {
        const page = flexRecordToPageIndex({
          id: rec.id,
          type: rec.type,
          fields: rec.fields,
        });
        const textParts: string[] = [];
        const customFieldTexts: Record<string, string> = {};

        for (const [k, v] of Object.entries(rec.fields)) {
          if (k.startsWith("_")) continue;
          if (typeof v === "string") {
            textParts.push(v.toLowerCase());
            customFieldTexts[k] = v.toLowerCase();
          } else if (Array.isArray(v)) {
            const joined = v.filter((x) => typeof x === "string").join(" ");
            if (joined) {
              textParts.push(joined.toLowerCase());
              customFieldTexts[k] = joined.toLowerCase();
            }
          }
        }

        const titleText = page.title.toLowerCase();
        const text = [titleText, ...textParts].join(" ");

        indexDocument({
          sourcePath: page.sourcePath,
          text,
          titleText,
          summaryText: "",
          bodyText: textParts.join(" "),
          customFieldTexts,
          rawText: textParts.map((_, i) =>
            Object.values(rec.fields).filter((v) => typeof v === "string")[i] ??
              ""
          ).join(" "),
          page,
          frontmatter: rec.fields,
        });
      }

      // Index plugin-injected records (e.g. extracted PDF text)
      for (const rec of injectedRecords) indexInjected(rec);
    },

    search(
      query: string,
      limit: number = 20,
      options?: SearchOptions,
    ): Promise<SearchResult[]> {
      const results = scoreAllCandidates(query);
      const filtered = options?.filter
        ? results.filter((r) => matchesFilter(r.page, options.filter!))
        : results;

      if (options?.sort === "date") {
        filtered.sort((a, b) => dateValue(b.page) - dateValue(a.page));
      } else {
        filtered.sort((a, b) => b.score - a.score);
      }

      const offset = options?.offset ?? 0;
      return Promise.resolve(filtered.slice(offset, offset + limit));
    },

    facetCounts(query: string, field: string): Promise<FacetCounts> {
      const counts: FacetCounts = {};
      for (const { page } of scoreAllCandidates(query)) {
        const val = resolveFieldValue(page, field);
        if (Array.isArray(val)) {
          for (const v of val) counts[v] = (counts[v] ?? 0) + 1;
        } else if (val) {
          counts[val] = (counts[val] ?? 0) + 1;
        }
      }
      return Promise.resolve(counts);
    },

    async rebuild(newPages: PageIndex[], records?: InjectedSearchRecord[]): Promise<void> {
      pages = newPages;
      if (records && records !== injectedRecords) {
        injectedRecords.length = 0;
        injectedRecords.push(...records);
      }
      await this.build();
    },

    async update(changes: SearchChanges): Promise<void> {
      pages = changes.pages;
      for (const page of changes.remove) unindex(page.sourcePath);
      for (const page of changes.upsert) {
        unindex(page.sourcePath);
        await indexPage(page);
      }
      // Records are keyed by route; the shared `injectedRecords` array already holds the new ones.
      for (const rec of changes.injected.remove) unindex(`injected:${rec.route}`);
      for (const rec of changes.injected.upsert) {
        unindex(`injected:${rec.route}`);
        indexInjected(rec);
      }
    },

    suggest(prefix: string, limit: number = 10): Promise<string[]> {
      if (!prefix) return Promise.resolve([]);
      const normalized = prefix.toLowerCase().trim();
      if (normalized.length < 2) return Promise.resolve([]);

      const seen = new Set<string>();

      // Scan inverted index terms for prefix matches (fast path)
      for (const term of invertedIndex.keys()) {
        if (term.startsWith(normalized)) {
          seen.add(term);
          if (seen.size >= limit) return Promise.resolve([...seen]);
        }
      }

      // Scan page titles — add the full title and also individual words
      for (const doc of documents.values()) {
        if (seen.size >= limit) break;

        const titleLower = doc.titleText;
        if (titleLower.startsWith(normalized)) {
          seen.add(doc.page.title);
          if (seen.size >= limit) break;
        }

        // Individual words within the title (e.g. prefix="dun" matches "Dune CMS")
        if (seen.size < limit) {
          for (const word of tokenize(doc.page.title)) {
            if (word.startsWith(normalized)) {
              seen.add(word);
              if (seen.size >= limit) break;
            }
          }
        }
      }

      return Promise.resolve([...seen].slice(0, limit));
    },
  };
}

/** Escape special regex characters in a string */
function escapeRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Resolve a dot-path into an object for facet extraction.
 * e.g. "taxonomy.category" → obj.taxonomy?.category
 */
export function resolveFacetValue(
  obj: Record<string, unknown>,
  path: string,
): string | string[] | undefined {
  const parts = path.split(".");
  let cur: unknown = obj;
  for (const p of parts) {
    if (cur === null || cur === undefined || typeof cur !== "object") {
      return undefined;
    }
    cur = (cur as Record<string, unknown>)[p];
  }
  if (typeof cur === "string") return cur;
  if (Array.isArray(cur)) {
    return cur.filter((x): x is string => typeof x === "string");
  }
  if (typeof cur === "number" || typeof cur === "boolean") return String(cur);
  return undefined;
}
