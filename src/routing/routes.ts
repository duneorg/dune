/**
 * Fresh route registration — hooks the DuneEngine into Fresh 2.
 *
 * Registers:
 *   - /content-media/* → co-located media serving
 *   - /api/* → REST API endpoints (basic for v0.1)
 *   - /* → catch-all content route (must be last)
 *
 * Per PRD §7.1, template resolution is format-aware:
 *   - .md pages → rendered HTML injected into theme template
 *   - .tsx pages → component renders itself, optionally wrapped in layout
 */

/** @jsxImportSource preact */
import type { ComponentType } from "preact";
import type { DuneEngine } from "../core/engine.ts";
import { directionOf } from "../i18n/rtl.ts";
import type { CollectionEngine } from "../collections/engine.ts";
import type { FlexEngine } from "../flex/engine.ts";
import type { SearchEngine } from "../search/engine.ts";
import type { ContentApi } from "../content/api.ts";
import type { HookRegistry } from "../hooks/types.ts";
import { generateSearchPage } from "../search/page.ts";
import { mediaBodyResponse } from "./media-response.ts";
import { clientIp, RateLimiter } from "../security/rate-limit.ts";
import {
  canAccessIndexEntry,
  enforceRolesFromRequest,
  navigationForRequest,
  parseRolesSpec,
} from "../auth/gating.ts";
import { generateRequestId, logger } from "../core/logger.ts";
import { tracer } from "../tracing/mod.ts";
import { createTranslator } from "../i18n/translate.ts";
import { handleFlexRoute } from "./flex-handler.ts";
import { renderErrorPage } from "./error-page.ts";
import { handleTsxPage } from "./tsx-handler.ts";
import { handleMarkdownPage } from "./content-handler.ts";
import type { DraftPreview } from "./draft-preview.ts";
import { resolveTemplateVNode } from "../themes/resolve-template.ts";
import { splitLanguagePrefix } from "./resolver.ts";

export type { FlexDetailTemplateProps, FlexListTemplateProps } from "./flex-handler.ts";

// Per-IP rate limit for public read endpoints (120 req/min).
const publicRateLimiter = new RateLimiter(120, 60 * 1000);

/**
 * Register all Dune routes on a Fresh App.
 * Returns a function that takes the app and returns it with routes added.
 */
export interface DuneRoutes {
  mediaHandler(req: Request): Promise<Response>;
  /** Handles /_dune/* system introspection endpoints. */
  systemHandler(req: Request): Promise<Response>;
  contentHandler(
    req: Request,
    renderJsx: (jsx: unknown, status?: number) => Response | Promise<Response>,
    preview?: DraftPreview,
  ): Promise<Response>;
}

/**
 * Build the Fresh route handler array for a Dune site.
 *
 * Returns routes for: content pages, media files, image processing,
 * search, sitemaps, and optional analytics tracking.
 * Pass the returned array to Fresh's `defineConfig({ plugins: [freshPluginDune(routes)] })`
 * or register each route directly with your Fresh app.
 */
export function duneRoutes(
  engine: DuneEngine,
  collections?: CollectionEngine,
  flex?: FlexEngine,
  search?: SearchEngine,
  contentApi?: ContentApi,
  hooks?: HookRegistry,
): DuneRoutes {
  return {
    /**
     * Register media serving route.
     */
    mediaHandler: async (req: Request): Promise<Response> => {
      const url = new URL(req.url);
      // Strip /content-media/ prefix
      const mediaPath = url.pathname.replace(/^\/content-media\//, "");

      const media = await engine.serveMedia(mediaPath);
      if (!media) {
        return new Response("Not found", { status: 404 });
      }

      // Uint8Array<ArrayBufferLike> is a valid BodyInit at runtime, but
      // TypeScript 5.7's generic typed-array signature requires an explicit
      // cast here.  A single cast (not double `as unknown as BodyInit`) is
      // sufficient and documents the intent clearly.
      const headers: Record<string, string> = {
        "Content-Type": media.contentType,
        "Cache-Control": "public, max-age=3600",
        "X-Content-Type-Options": "nosniff",
      };
      // .html and .svg media are user-uploadable and execute as documents
      // when navigated to directly. Serve them under a sandbox CSP so any
      // embedded JS runs in an opaque origin — it can't read admin cookies
      // or hit same-origin endpoints. allow-scripts keeps the auto-height
      // postMessage feature working for legitimate co-located iframes.
      if (
        media.contentType.includes("text/html") ||
        media.contentType.includes("image/svg+xml")
      ) {
        headers["Content-Security-Policy"] = "sandbox allow-scripts allow-popups";
        headers["X-Frame-Options"] = "SAMEORIGIN";
      }
      return mediaBodyResponse(req, media, headers);
    },

    /**
     * System introspection endpoints — /_dune/*.
     * All responses are JSON. No authentication required (read-only metadata).
     */
    systemHandler: async (req: Request): Promise<Response> => {
      const url = new URL(req.url);
      const path = url.pathname;

      // GET /_dune/schema/config — JSON Schema for site.yaml
      if (path === "/_dune/schema/config") {
        const { CONFIG_SCHEMA, SCHEMA_VERSION } = await import("../schema/config-schema.ts");
        return Response.json(
          { schemaVersion: SCHEMA_VERSION, schema: CONFIG_SCHEMA },
          { headers: { "Cache-Control": "public, max-age=86400" } },
        );
      }

      return Response.json({ error: "Not found" }, { status: 404 });
    },

    /**
     * Catch-all content handler — thin dispatcher.
     * Resolves URL → page type → delegates to the appropriate sub-handler.
     */
    contentHandler: async (
      req: Request,
      renderJsx: (jsx: unknown, status?: number) => Response | Promise<Response>,
      preview?: DraftPreview,
    ): Promise<Response> => {
      const url = new URL(req.url);
      const reqLog = logger.child({ requestId: generateRequestId(), pathname: url.pathname });
      reqLog.debug("request.start", { method: req.method });

      const span = tracer.startSpan("http.request", { pathname: url.pathname });

      const respond = async (r: Response | Promise<Response>): Promise<Response> => {
        const res = await r;
        span.setAttribute("status", res.status);
        span.end();
        return res;
      };

      // Request language from the URL prefix (/{lang}/... on multilingual sites)
      const { lang, path: langPath } = splitLanguagePrefix(
        url.pathname,
        engine.config?.system?.languages,
      );

      // ── Search route ──────────────────────────────────────────────────────
      if (langPath === "/search") {
        const ip = clientIp(req);
        if (!publicRateLimiter.check(ip)) {
          return respond(
            new Response("Too many requests", {
              status: 429,
              headers: { "Retry-After": String(publicRateLimiter.retryAfter(ip)) },
            }),
          );
        }
        const q = url.searchParams.get("q") ?? "";
        const sort = url.searchParams.get("sort") === "date" ? "date" : "relevance";
        // "type" mirrors the `subtype` facet field declared via
        // `system.search.facets` in site.yaml; "facet[subtype]" is kept for
        // back-compat with existing theme templates. "all"/absent = no filter.
        const type = url.searchParams.get("type") ??
          url.searchParams.get("facet[subtype]");
        const filter = type && type !== "all" ? { field: "subtype", value: type } : undefined;
        const rawOffset = parseInt(url.searchParams.get("offset") ?? "0", 10);
        const offset = Number.isFinite(rawOffset) ? Math.max(rawOffset, 0) : 0;
        // Per-site default (system.search.page_size), falling back to 50 —
        // the SSR page's original default, kept distinct from /api/search's
        // 20 since a rendered results page has room for more per screen.
        const searchLimit = engine.config?.system?.search?.page_size ?? 50;
        // Fetch one extra beyond the page size to know if there's a next
        // page, without a separate total-count query (see /api/search for
        // the same trick).
        const fetched = search ? await search.search(q, 500, { sort, filter, offset: 0 }) : [];
        const visible = [];
        for (const r of fetched) {
          if (await canAccessIndexEntry(req, r.page)) visible.push(r);
        }
        const hasMore = visible.length > offset + searchLimit;
        const rawResults = visible.slice(offset, offset + searchLimit);
        const results = rawResults.map((r) => ({
          route: r.page.route,
          title: r.page.title,
          excerpt: r.excerpt,
          score: r.score,
          template: r.page.template,
        }));
        const facetCounts = q && search?.facetCounts ? await search.facetCounts(q, "subtype") : {};

        const searchTemplate = await engine.themes.loadTemplate("search");
        if (searchTemplate) {
          const layout = await engine.themes.loadLayout("layout");
          const strings = await engine.themes.loadLocale(lang);
          const t = createTranslator(strings);
          return respond(renderJsx(
            await resolveTemplateVNode(searchTemplate.component as ComponentType<any>, {
              page: null,
              pageTitle: `Search${q ? `: ${q}` : ""} | ${engine.site.title}`,
              site: engine.site,
              config: engine.config,
              ...(await navigationForRequest(
                req,
                engine.router.getNavigation(lang),
              )),
              translations: engine.router.getTranslations(url.pathname),
              pathname: url.pathname,
              search: url.search,
              Layout: layout ?? undefined,
              themeConfig: engine.themeConfig,
              t,
              searchQuery: q,
              searchResults: results,
              searchFacetCounts: facetCounts,
              searchSort: sort,
              searchType: type ?? "",
              searchHasMore: hasMore,
              searchOffset: offset,
              searchLimit,
              dir: directionOf(lang, engine.config?.system?.languages?.rtl_override),
              content: contentApi,
            }),
          ));
        }

        const html = generateSearchPage({
          query: q,
          results,
          site: engine.site,
          siteUrl: engine.site.url || "",
        });
        return respond(
          new Response(html, {
            headers: { "Content-Type": "text/html; charset=utf-8" },
          }),
        );
      }
      // ─────────────────────────────────────────────────────────────────────

      // ── Flex object public routes ─────────────────────────────────────────
      if (flex && langPath.startsWith("/flex/")) {
        return respond(handleFlexRoute(engine, url, flex, renderJsx, contentApi, req));
      }
      // ─────────────────────────────────────────────────────────────────────

      // ── Paginated collection page (/page:N) ─────────────────────────────────
      // Templates render pagination links as `${page.route}page:${n}` — the
      // trailing segment isn't a real page, it's an instruction to resolve the
      // owning page's declarative `collection:` at a different page number.
      // Strip it before route resolution and thread the number through to the
      // markdown handler, which passes it to the collection engine so it
      // actually slices a different page of items (see collections/engine.ts).
      const pageSegmentMatch = url.pathname.match(/^(.*\/)page:(\d+)\/?$/i);
      const requestedPage = pageSegmentMatch
        ? Math.max(1, parseInt(pageSegmentMatch[2], 10) || 1)
        : 1;
      const resolvePathname = pageSegmentMatch ? pageSegmentMatch[1] : url.pathname;
      // ─────────────────────────────────────────────────────────────────────

      let result = await engine.resolve(resolvePathname);

      // An editor's request that finds nothing public, or only the default
      // language standing in for the requested one, may be asking for a draft.
      // Reading only: a draft's TSX handlers are not run for POST and friends.
      const languages = engine.config.system.languages;
      const isFallback = result.type === "page" && (languages?.supported?.length ?? 0) > 1 &&
        result.page?.language !== splitLanguagePrefix(resolvePathname, languages).lang;
      if (
        preview && (result.type === "not-found" || isFallback) &&
        (req.method === "GET" || req.method === "HEAD")
      ) {
        const draft = engine.router.resolveDraft(resolvePathname);
        if (draft?.page && await preview.canView(draft.page)) {
          preview.served = draft.page;
          result = { type: "page", page: await engine.loadPage(draft.page.sourcePath) };
        } else if (result.type === "not-found" && draft?.type === "redirect" && draft.redirectTo) {
          const slash = engine.router.resolveDraft(draft.redirectTo);
          if (slash?.page && await preview.canView(slash.page)) {
            result = { type: "redirect", redirectTo: draft.redirectTo };
          }
        }
      }

      // Redirects
      // redirectTo is always site-relative (from resolver.ts / site.yaml
      // redirects); prepend basePath so the browser re-requests the correct
      // path-prefixed route rather than the bare site-relative one.
      if (result.type === "redirect" && result.redirectTo) {
        let target = (engine.site.basePath ?? "") + result.redirectTo;
        // Carry the incoming query string across the redirect. Canonical
        // (trailing-slash) and legacy-URL redirects hand back a bare path, so a
        // request like /join?success=true would otherwise land on /join/ with
        // ?success=true silently dropped. Skip this when the redirect target
        // already carries its own query (e.g. a site.yaml redirect entry).
        if (url.search && !target.includes("?")) {
          target += url.search;
        }
        // Relative Location (RFC 9110 §10.2.2): an absolute one built from
        // url.origin carries the scheme of the request as this process saw it,
        // which is http:// whenever a reverse proxy terminates TLS, so every
        // redirect would bounce through http:// before upgrading back.
        return respond(
          new Response(null, { status: 301, headers: { Location: target } }),
        );
      }

      // Not found — render 404 through theme (error template → layout → bare)
      if (result.type === "not-found" || !result.page) {
        return respond(
          renderErrorPage(engine, url, renderJsx, 404, "Page not found", contentApi, req),
        );
      }

      const page = result.page;

      // ── Role-based content gating ───────────────────────────────────────────
      {
        const rolesSpec = parseRolesSpec(page.frontmatter.roles);
        if (rolesSpec !== null) {
          const gateResponse = await enforceRolesFromRequest(req, rolesSpec);
          if (gateResponse !== null) return respond(gateResponse);
        }
      }
      // ───────────────────────────────────────────────────────────────────────

      if (page.format === "tsx") {
        return respond(handleTsxPage(engine, req, url, page, renderJsx, contentApi));
      }

      return respond(
        handleMarkdownPage(
          engine,
          url,
          page,
          collections,
          renderJsx,
          requestedPage,
          contentApi,
          req,
          hooks,
          preview,
        ),
      );
    },
  };
}
