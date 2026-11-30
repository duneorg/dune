import type { App } from "fresh";
import type { BootstrapResult } from "./bootstrap.ts";
import { servePluginAsset, serveStaticFile, withSecurityHeaders } from "../cli/serve-utils.ts";
import type { buildPluginClientBundles } from "../cli/client-bundles.ts";
import { serveClientBundle } from "../cli/client-bundles.ts";
import { mediaDenialResponse } from "../auth/gating.ts";
import { checkMediaAccess } from "../auth/media-access.ts";
import type { EditorResolver } from "../auth/editor.ts";
import { privateResponse } from "../routing/media-response.ts";

type ClientBundles = Awaited<ReturnType<typeof buildPluginClientBundles>>;

type RenderJsx = (jsx: unknown, status?: number) => Promise<Response>;

interface DuneRoutes {
  contentHandler(req: Request, render: RenderJsx): Promise<Response>;
  mediaHandler(req: Request): Promise<Response>;
}

export interface StaticRouteOptions {
  root: string;
  dev: boolean;
  clientBundles: ClientBundles;
  routes: DuneRoutes;
  /** Who is editing a request; editors may fetch media of unpublished pages. */
  resolveEditor: EditorResolver;
}

function makeRenderJsx(render: (vnode: unknown) => Response | Promise<Response>): RenderJsx {
  return async (jsx: unknown, statusCode = 200): Promise<Response> => {
    const res = await render(jsx);
    if (statusCode === 200) return res;
    return new Response(res.body, { status: statusCode, headers: res.headers });
  };
}

/**
 * Register static file routes: favicon, robots.txt, /static/*, /themes/*, /plugins/*,
 * and /content-media/*. Falls through to contentHandler when no static asset matches.
 */
export function registerStaticRoutes(
  // deno-lint-ignore no-explicit-any
  app: App<any>,
  ctx: BootstrapResult,
  opts: StaticRouteOptions,
): void {
  const { root, dev, clientBundles, routes, resolveEditor } = opts;
  const { imageHandler, pluginAssetDirs, sharedThemesDir } = ctx;

  app.get("/favicon.ico", async () => {
    const result = await serveStaticFile(root, "/favicon.ico", dev);
    return withSecurityHeaders(result ?? new Response(null, { status: 404 }));
  });

  app.get("/favicon.svg", async () => {
    const result = await serveStaticFile(root, "/favicon.svg", dev);
    return withSecurityHeaders(result ?? new Response(null, { status: 404 }));
  });

  app.get("/robots.txt", async () => {
    const result = await serveStaticFile(root, "/robots.txt", dev);
    return withSecurityHeaders(result ?? new Response(null, { status: 404 }));
  });

  // /static/* and /themes/* fall through to content resolution when no file matches.
  // This handles the case where a content page has the same name as a static prefix.
  const staticThemeOptions = () => ({
    sharedThemesDir,
    packageThemeStatic: ctx.engine.themePackageStaticDirs,
  });

  app.get("/static/*", async (fc) => {
    const result = await serveStaticFile(root, fc.url.pathname, dev, staticThemeOptions());
    if (result) return withSecurityHeaders(result);
    const renderJsx = makeRenderJsx((vnode) => fc.render(vnode as Parameters<typeof fc.render>[0]));
    return withSecurityHeaders(await routes.contentHandler(fc.req, renderJsx));
  });

  app.get("/themes/*", async (fc) => {
    const result = await serveStaticFile(root, fc.url.pathname, dev, staticThemeOptions());
    if (result) return withSecurityHeaders(result);
    const renderJsx = makeRenderJsx((vnode) => fc.render(vnode as Parameters<typeof fc.render>[0]));
    return withSecurityHeaders(await routes.contentHandler(fc.req, renderJsx));
  });

  // Plugin assets: bundled client entries first, then static assetDir files.
  // Falls through to content when nothing matches.
  app.get("/plugins/*", async (fc) => {
    const bundleResult = serveClientBundle(clientBundles, fc.url.pathname, fc.req, dev);
    if (bundleResult) return withSecurityHeaders(bundleResult);
    const result = await servePluginAsset(pluginAssetDirs, fc.url.pathname, dev);
    if (result) return withSecurityHeaders(result);
    const renderJsx = makeRenderJsx((vnode) => fc.render(vnode as Parameters<typeof fc.render>[0]));
    return withSecurityHeaders(await routes.contentHandler(fc.req, renderJsx));
  });

  // Legacy co-located content media path. Same file rules and access check as
  // the route-based media path (register-middleware.ts).
  app.get("/content-media/*", async (fc) => {
    const notFound = () => new Response("Not found", { status: 404 });
    const file = await ctx.engine.resolveMedia(
      fc.url.pathname.replace(/^\/content-media\//, ""),
    );
    if (!file) return notFound();
    const access = await checkMediaAccess(fc.req, file, {
      pages: ctx.engine.pages,
      defaultRoles: ctx.engine.site.auth?.default_roles,
      resolveEditor,
      loadFrontmatter: async (sourcePath) =>
        (await ctx.engine.loadPage(sourcePath)).frontmatter as Record<string, unknown>,
    });
    if (access.kind === "hidden") return notFound();
    if (access.kind === "denied") return mediaDenialResponse(fc.req, access.response);
    const res = (await imageHandler(fc.req)) ??
      await routes.mediaHandler(fc.req);
    return access.restricted ? privateResponse(res) : res;
  });
}
