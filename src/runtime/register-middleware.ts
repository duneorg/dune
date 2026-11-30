import { outputSecurityHeaders } from "../themes/output.ts";
import type { App } from "fresh";
import type { BootstrapResult } from "./bootstrap.ts";
import type { HttpCacheRule } from "../config/types.ts";
import type { PageCache } from "../cache/mod.ts";
import { isMediaFile } from "../content/path-utils.ts";
import { resolveMediaTypes } from "../content/media-types.ts";
import { mediaBodyResponse, privateResponse } from "../routing/media-response.ts";
import { stripLangPrefix, unprefixedAuthPath } from "../routing/link-rewriter.ts";
import {
  injectBasePath,
  injectFeedLinks,
  injectLiveReload,
  injectRtlDir,
  maybeCompress,
  renderErrorPage,
  withSecurityHeaders,
} from "../cli/serve-utils.ts";
import { scrubMarkersFromResponse } from "../cli/marker-scrub.ts";
import { isBareResponse } from "../routing/bare-response.ts";
import { hasSessionCookie } from "../cli/admin-bar-inject.ts";
import type { EditorResolver } from "../auth/editor.ts";
import { createDraftPreview, type DraftPreview } from "../routing/draft-preview.ts";
import type { PageIndex } from "../content/types.ts";
import { getUser } from "../auth/types.ts";
import { runPluginResponseTransforms } from "../cli/response-transforms.ts";
import { buildCacheControl, computeEtag, etagMatches, resolvePolicy } from "../cache/mod.ts";
import { isRtl } from "../i18n/rtl.ts";
import { checkMediaAccess } from "../auth/media-access.ts";

type RenderJsx = (jsx: unknown, status?: number) => Promise<Response>;

interface DuneRoutes {
  contentHandler(req: Request, render: RenderJsx, preview?: DraftPreview): Promise<Response>;
}

export interface ContentMiddlewareOptions {
  dev: boolean;
  debug: boolean;
  pageCache: PageCache | null;
  transformFingerprint: string;
  cacheRules: HttpCacheRule[];
  cacheDefaults: { maxAge: number; swr: number };
  feedEnabled: boolean;
  siteName: string;
  /** Where the admin is mounted, or null when there is no admin. Read per request. */
  adminPrefix: () => string | null;
  routes: DuneRoutes;
  /** Who is editing a request (see `createEditorResolver()`); drives the bar and marker scrubbing. */
  resolveEditor: EditorResolver;
}

function makeRenderJsx(
  render: (vnode: unknown) => Response | Promise<Response>,
): RenderJsx {
  return async (jsx: unknown, statusCode = 200): Promise<Response> => {
    const res = await render(jsx);
    if (statusCode === 200) return res;
    return new Response(res.body, { status: statusCode, headers: res.headers });
  };
}

/** Keep a draft out of search indexes, whoever ends up holding the response. */
function noIndex(response: Response): Response {
  const headers = new Headers(response.headers);
  headers.set("X-Robots-Tag", "noindex");
  return new Response(response.body, { status: response.status, headers });
}

/** Truncate and strip control characters before writing to a log. Prevents CRLF injection (LOW-4). */
function sanitizeForLog(s: string): string {
  if (typeof s !== "string") return String(s);
  // deno-lint-ignore no-control-regex -- stripping control chars is the intent
  let cleaned = s.replace(/[\x00-\x1f\x7f]/g, "?");
  if (cleaned.length > 256) cleaned = cleaned.slice(0, 256) + "…";
  return cleaned;
}

/**
 * Register the content catch-all (app.all("/*")) with ETag revalidation, in-process
 * page cache, compression, RTL injection, admin bar, and plugin response transforms.
 */
export function registerContentCatchAll(
  // deno-lint-ignore no-explicit-any
  app: App<any>,
  ctx: BootstrapResult,
  opts: ContentMiddlewareOptions,
): void {
  const {
    dev,
    debug,
    pageCache,
    transformFingerprint,
    cacheRules,
    cacheDefaults,
    feedEnabled,
    siteName,
    adminPrefix,
    routes,
    resolveEditor,
  } = opts;
  const { engine, imageHandler, hooks, config, metrics, authzSchema } = ctx;
  // Who the admin is on this request comes from whichever plugin provides the
  // `editor.session` capability; with none, every visitor is anonymous here.
  const getAdminAuth = () => ctx.capabilities.get("editor.session") ?? null;
  const { types: mediaTypes } = resolveMediaTypes(config.system.content.extra_media_types);

  const loadFrontmatter = async (sourcePath: string) =>
    (await engine.loadPage(sourcePath)).frontmatter as Record<string, unknown>;

  // The request's editor preview, when it carries a session and that session may
  // edit. `resolve` is the (memoised) editor decision for this request.
  const draftPreview = async (
    req: Request,
    resolve: EditorResolver,
  ): Promise<DraftPreview | undefined> => {
    const resolved = await resolve(req);
    if (!resolved.ok) return undefined;
    return createDraftPreview(resolved.editor, loadFrontmatter);
  };

  // Plugin response transforms (admin bar and friends) for a content response.
  // A bare response (template `output` mode) is not an HTML document, so only
  // editing markers are scrubbed — never the plugin pass, which assumes a page.
  const transformContentResponse = (
    req: Request,
    response: Response,
    bare: boolean,
    editor: EditorResolver,
    draft: PageIndex | null | undefined,
  ): Promise<Response> =>
    bare ? scrubMarkersFromResponse(response) : runPluginResponseTransforms({
      req,
      response,
      plugins: hooks.plugins(),
      resolveEditor: editor,
      actionToRelations: authzSchema.actionToRelations as Record<string, readonly string[]>,
      // A draft is not in the public router: transforms get the page that was rendered.
      resolve: draft ? () => ({ type: "page", page: draft, draft: true }) : engine.router.resolve,
      config,
      adminPrefix: adminPrefix(),
      capabilities: ctx.capabilities,
    });

  app.all("/*", async (fc) => {
    const startMs = performance.now();
    const { url, req } = fc;
    let response: Response;

    try {
      // The auth routes exist only unprefixed; a language-prefixed link or
      // typed URL (/de/auth/login) goes to the real one.
      if (req.method === "GET" || req.method === "HEAD") {
        const authPath = unprefixedAuthPath(
          url.pathname,
          config.system.languages?.supported ?? [],
        );
        if (authPath) {
          return new Response(null, { status: 302, headers: { Location: authPath + url.search } });
        }
      }

      // Serve co-located media before routing to the content handler.
      const lastSegment = url.pathname.split("/").pop() ?? "";
      if (lastSegment && isMediaFile(lastSegment, mediaTypes)) {
        // Co-located media lives at its unprefixed route path; accept a
        // language-prefixed URL (/de/blog/doc.pdf) too. Gate on the real owner.
        const mediaPathname = stripLangPrefix(
          url.pathname,
          config.system.languages?.supported ?? [],
        );
        const mediaPath = mediaPathname.slice(1);
        const file = await engine.resolveMedia(mediaPath);
        const access = file
          ? await checkMediaAccess(req, file, {
            pages: engine.pages,
            defaultRoles: config.site.auth?.default_roles,
            resolveEditor,
            loadFrontmatter,
          })
          : null;
        if (access && access.kind !== "ok") {
          response = new Response("Not found", { status: 404 });
          metrics?.recordRequest(
            url.pathname,
            performance.now() - startMs,
            false,
          );
          return response;
        }
        const media = access ? await engine.serveMedia(mediaPath) : null;
        if (access && media) {
          // The image handler reads the path from the URL: give it the one
          // that was just authorized, without any language prefix.
          const mediaUrl = new URL(url);
          mediaUrl.pathname = mediaPathname;
          const imageResult = await imageHandler(new Request(mediaUrl, req));
          if (imageResult) {
            response = access.restricted ? privateResponse(imageResult) : imageResult;
          } else {
            const headers: Record<string, string> = {
              "Content-Type": media.contentType,
              "Cache-Control": access.restricted ? "private, no-store" : "public, max-age=3600",
              "X-Content-Type-Options": "nosniff",
            };
            // Sandbox HTML/SVG media so user-uploaded content can't read
            // admin cookies or hit same-origin endpoints. See HIGH-12, HIGH-13.
            if (
              media.contentType.includes("text/html") ||
              media.contentType.includes("image/svg+xml")
            ) {
              headers["Content-Security-Policy"] = "sandbox allow-scripts allow-popups";
              headers["X-Frame-Options"] = "SAMEORIGIN";
            }
            response = mediaBodyResponse(req, media, headers);
          }
          metrics?.recordRequest(
            url.pathname,
            performance.now() - startMs,
            response.status >= 500,
          );
          return response;
        }
      }

      const renderJsx = makeRenderJsx((vnode) =>
        fc.render(vnode as Parameters<typeof fc.render>[0])
      );

      // Signed-in requests bypass the shared page cache: an editor's response
      // includes the injected bar and drafts, and must never be stored
      // anonymously. That covers the `editor.session` provider's cookies and
      // anyone signed in through the site login.
      const adminAuth = getAdminAuth();
      const bypassPageCache = getUser(req) !== null ||
        (adminAuth ? hasSessionCookie(req, adminAuth.sessionCookies) : false);

      // One editor decision per request, shared by draft preview and transforms.
      // Only a signed-in request can get a preview, so anonymous traffic pays nothing.
      let decision: ReturnType<EditorResolver> | undefined;
      const editorOnce: EditorResolver = (r) => decision ??= resolveEditor(r);
      const preview = bypassPageCache ? await draftPreview(req, editorOnce) : undefined;

      if (!dev) {
        const pageIndex = engine.pages.find((p) => p.route === url.pathname);
        const etag = pageIndex ? await computeEtag(pageIndex, transformFingerprint) : null;
        const policy = resolvePolicy(url.pathname, cacheRules, cacheDefaults);
        const ccValue = buildCacheControl(policy);

        // Role-gated pages must never enter the shared page cache. The cache is
        // keyed by pathname only and is not partitioned by authorization, so a
        // body rendered for an authorized member could otherwise be served to an
        // anonymous visitor. `gated` is derived at index time (parseRolesSpec),
        // so this holds regardless of how the member authenticated (cookie,
        // bearer token, etc.) — a cookie-presence check would miss header auth.
        const skipSharedCache = bypassPageCache || pageIndex?.gated === true;

        // Page cache hit
        if (pageCache && etag && !skipSharedCache) {
          const cached = pageCache.get(url.pathname);
          if (cached?.etag === etag) {
            await hooks.fire("onCacheHit", {
              key: url.pathname,
              value: cached,
            });
            if (etagMatches(req.headers.get("If-None-Match"), etag)) {
              response = new Response(null, {
                status: 304,
                headers: { "ETag": etag, "Cache-Control": ccValue },
              });
            } else {
              response = await maybeCompress(
                req,
                withSecurityHeaders(
                  new Response(cached.body as BodyInit, {
                    status: 200,
                    headers: {
                      "Content-Type": cached.contentType,
                      "ETag": etag,
                      "Cache-Control": ccValue,
                      // The cache keeps only the body and type, so re-derive
                      // the sandbox an SVG output was first served with.
                      ...outputSecurityHeaders(cached.contentType),
                    },
                  }),
                ),
              );
            }
            metrics?.recordRequest(
              url.pathname,
              performance.now() - startMs,
              false,
            );
            return response;
          }
          await hooks.fire("onCacheMiss", { key: url.pathname });
        }

        // Browser ETag revalidation (skipped for admin-session requests).
        if (
          etag && !skipSharedCache &&
          etagMatches(req.headers.get("If-None-Match"), etag)
        ) {
          response = new Response(null, {
            status: 304,
            headers: { "ETag": etag, "Cache-Control": ccValue },
          });
          metrics?.recordRequest(
            url.pathname,
            performance.now() - startMs,
            false,
          );
          return response;
        }

        response = await routes.contentHandler(req, renderJsx, preview);
        // A template with an `output` mode (fragment/json/xml/text) is not an HTML
        // document: skip the document-oriented steps (feed links, plugin transforms
        // such as the admin bar, RTL `dir`). Editing markers are still scrubbed.
        const bare = isBareResponse(response);
        if (feedEnabled && !bare) response = injectFeedLinks(siteName, response);

        // Plugin response transforms (e.g. admin bar injection) — must run before caching.
        response = await transformContentResponse(req, response, bare, editorOnce, preview?.served);
        if (preview?.served) response = noIndex(response);

        // RTL direction injection
        const rtlSupportedLangs = config.system.languages?.supported ?? [];
        const rtlUrlSegments = url.pathname.split("/");
        const pageLang = rtlSupportedLangs.length > 1 &&
            rtlSupportedLangs.includes(rtlUrlSegments[1])
          ? rtlUrlSegments[1]
          : (config.system.languages?.default ?? "en");
        if (!bare) {
          response = injectRtlDir(
            response,
            isRtl(pageLang, config.system.languages?.rtl_override),
          );
        }
        response = injectBasePath(response, config.site.basePath);

        // Cache headers. Admin responses get private/no-store so CDNs/browsers
        // never revalidate a bar-injected body against the anonymous variant;
        // role-gated pages get the same treatment so member-only bodies are
        // never cached by any shared downstream cache either.
        if (skipSharedCache && response.status === 200) {
          const h = new Headers(response.headers);
          h.set("Cache-Control", "private, no-store");
          response = new Response(response.body, { status: 200, headers: h });
        } else if (etag && response.status === 200) {
          const h = new Headers(response.headers);
          h.set("ETag", etag);
          h.set("Cache-Control", ccValue);
          response = new Response(response.body, { status: 200, headers: h });
        } else if (response.status === 200) {
          const h = new Headers(response.headers);
          h.set("Cache-Control", ccValue);
          response = new Response(response.body, { status: 200, headers: h });
        }

        // Store in page cache (never for admin-session or role-gated responses).
        if (pageCache && etag && !skipSharedCache && response.status === 200) {
          const body = await response.arrayBuffer();
          pageCache.set(url.pathname, {
            body: new Uint8Array(body),
            contentType: response.headers.get("Content-Type") ?? "text/html; charset=utf-8",
            etag,
            cacheControl: ccValue,
          });
          response = new Response(body, {
            status: 200,
            headers: response.headers,
          });
        }

        response = await maybeCompress(req, withSecurityHeaders(response));
      } else {
        // Dev mode: no cache, inject live reload + feed links
        response = await routes.contentHandler(req, renderJsx, preview);
        const bare = isBareResponse(response);
        if (response.status === 200) {
          const h = new Headers(response.headers);
          h.set("Cache-Control", "no-store");
          response = new Response(response.body, { status: 200, headers: h });
        }
        if (feedEnabled && !bare) response = injectFeedLinks(siteName, response);

        response = await transformContentResponse(req, response, bare, editorOnce, preview?.served);
        if (preview?.served) response = noIndex(response);

        const devSupportedLangs = config.system.languages?.supported ?? [];
        const devUrlSegments = url.pathname.split("/");
        const devLang = devSupportedLangs.length > 1 &&
            devSupportedLangs.includes(devUrlSegments[1])
          ? devUrlSegments[1]
          : (config.system.languages?.default ?? "en");
        if (!bare) {
          response = injectRtlDir(
            response,
            isRtl(devLang, config.system.languages?.rtl_override),
          );
        }
        response = injectBasePath(response, config.site.basePath);
        if (!bare) response = injectLiveReload(response);
      }
    } catch (err) {
      const safePath = sanitizeForLog(url.pathname);
      if (debug) {
        console.error(`✗ Error serving ${safePath}:`, err);
      } else {
        console.error(
          `✗ Error serving ${safePath}: ${(err as Error).message ?? err}`,
        );
      }
      response = withSecurityHeaders(
        renderErrorPage(
          500,
          "Server Error",
          "Something went wrong. Please try again later.",
          siteName,
        ),
      );
    }

    metrics?.recordRequest(
      url.pathname,
      performance.now() - startMs,
      response.status >= 500,
    );
    return response;
  });
}
