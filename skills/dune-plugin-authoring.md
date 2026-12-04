# Skill: Dune Plugin Authoring

Plugins extend Dune via hooks that fire at defined points in the content and request lifecycle. A plugin is a TypeScript module that exports a `DunePlugin` object. Agents frequently place plugin files in the wrong location or omit security guards on admin routes — both are addressed here.

---

## File location

```
plugins/
  my-plugin/
    mod.ts        ← entry point for multi-file plugins
    admin.ts      ← admin route handlers (optional, import from mod.ts)
    types.ts      ← shared types (optional)
  simple-plugin.ts  ← single-file plugins can live here directly
```

Dune does not scan `plugins/` automatically by default — plugins must be registered (see below). `plugins/` is the convention; keep local plugins there.

There *is* an opt-in auto-discovery mode (`src/plugins/loader.ts`): set `auto_discover_plugins: true` at the top level of `site.yaml` and every file directly under `plugins/` loads without a `plugins:` entry. It's off by default deliberately — the loader's own comment notes that loading an arbitrary `.ts` file out of that directory executes its module code at startup, so this is a real code-execution surface once enabled, which is why background jobs have no auto-discovery at all (see `dune-jobs`). Explicitly-declared plugins in `plugins:` always take priority over auto-discovered ones with the same effect.

---

## Registration

```yaml
# site.yaml
plugins:
  - src: ./plugins/my-plugin/mod.ts    # local plugin — relative to site root
  - src: jsr:@dune/blog@^1.2.0         # JSR plugin — pin the version
  - src: npm:dune-comments@^2.0.0      # npm plugin — pin the version
  # https: plugins additionally need integrity: "sha256-…"
```

Everything uses `src:` — there is no separate `spec:` key. `PluginEntry` (`src/config/dune-config.ts`) has one required field; whether it's local or remote is inferred entirely from the value's prefix (`jsr:`, `npm:`, `https:`, or a bare/`./`-relative path). A plugin entry written with `spec:` instead of `src:` won't load — the loader only ever reads `entry.src`, so it resolves to `undefined` and fails. `dune validate` requires remote (`jsr:`/`npm:`/`https:`) specs to include a version pin.

A plugin entry also accepts an optional sibling `config:` block for static, per-plugin settings:

```yaml
plugins:
  - src: "jsr:@dune/plugin-seo"
    config:
      defaultDescription: "My site"
```

Read it back inside any hook via `ctx.config.plugins["my-plugin"]` (keyed by the plugin's own `name`, not the `src:` specifier) — it's merged into `DuneConfig.plugins` at load time. There's no `ctx.config.plugins` shortcut scoped to just "your own" plugin; you look yourself up by name like anyone else would.

---

## Minimal plugin shape

```json
// deno.json — an exact version, no ^
{ "imports": { "@dune/plugin-api": "jsr:@dune/plugin-api@2.0.0" } }
```

```ts
// plugins/my-plugin/mod.ts
import { type DunePlugin, MIN_CORE_VERSION } from "@dune/plugin-api";

export default {
  name: "my-plugin",
  version: "1.0.0",
  requiresCore: MIN_CORE_VERSION,
  hooks: {},
} satisfies DunePlugin;
```

`satisfies DunePlugin` catches shape errors at compile time. Always use it.

A plugin in the site's own `plugins/` folder resolves the bare name through the site's `deno.json`; `dune plugin:create` and `dune generate:plugin` write the full specifier `jsr:@dune/plugin-api@2.0.0` instead. The snippets below use the bare name.

### Pin the contract exactly and declare `requiresCore`

- **Pin `@dune/plugin-api` to one exact version** (`2.0.0`), never `^2` or `^1.x`.
- **Set `requiresCore: MIN_CORE_VERSION`** from that package; do not write your own number. It is the oldest `@dune/core` implementing that contract version (`"0.37.2"` for 2.0.0). With a range, the constant would come from whichever version got installed, and core could refuse the plugin for something it never uses.
- On an older core the loader skips the plugin and logs `plugins.load.core_too_old`. A missing or unreadable value never blocks a plugin; cores before 0.37.1 ignore the field.
- Core 0.37.1 and older do not satisfy a plugin pinning 2.0.0.
- `PLUGIN_API_VERSION` from `@dune/core/plugins` is deprecated (removal in 1.0); use `requiresCore`.

Take contract types from `@dune/plugin-api`. The `@dune/core/hooks`, `/config`, `/auth/types`, `/i18n`, `/inline-edit` and `/content/*` helper subpaths were removed in 0.37 (`@dune/core/content/types` and `@dune/core/content` remain); a plugin importing a removed path does not load.

---

## Hook context

Every hook handler takes **one** argument — a `HookContext<T>` — not `(ctx, page)`:

```ts
interface HookContext<T> {
  event: HookEvent;
  data: T;                    // event-specific payload — shape depends on which hook fired
  config: DuneConfig;
  storage: StorageAdapter;
  stopPropagation: () => void; // stop later hooks for this event from running
  setData: (data: T) => void;  // replace the payload the next hook in the chain sees
  jobs?: { run(name: string): Promise<void> }; // only set while the job scheduler is running
  content?: ContentApi;        // only set once bootstrap() has built it — see below
}
```

There is **no** `email` or `db` field on this context — nothing is injected for you beyond `config`/`storage`/`content`/`jobs`. If your hook needs one of those:

- **Logging** — import the shared logger directly: `import { logger } from "@dune/core/logger";` then `logger.info("my_plugin.event", { ... })`. It isn't handed to you via `ctx`.
- **Email** — construct your own client in `setup()` and close over it in your hooks: `createEmailClient()`/`createEmailProvider()` from `@dune/core/email`.
- **`db`** — there is no `ctx.db`, period, regardless of configuration. A plugin that needs the data layer imports `@dune/core/db` directly and builds its own repos from `schemas/*.yaml`, same as any other module.

**`ctx.content` is the same `ContentApi` — `.pages()`, `.page()`, `.search()`, `.taxonomy()` — that `bootstrap.contentApi` exposes**, injected via `hooks.setContentApi()`. It's `undefined`, not a query-capable stub, for the handful of hooks that fire before `bootstrap()` finishes building it: `onConfigLoaded`, `onStorageReady`, `onContentIndexReady`, `onSearchRecordsCollect`, `onSearchEngineCreate`. Present for every other live hook (`onPageCreate`/`onPageUpdate`/`onPageDelete`/`onWorkflowChange`, `onRequest`, `onCacheInvalidate`, `onRebuild`, `onThemeSwitch`). **Also `undefined` on the lightweight, standalone `HookRegistry` instances `content:create` and `migrate:*` (with `--fire-hooks`) build outside a full `bootstrap()`** — those never call `setContentApi()` at all. `content:delete` is not in that group; it runs through a real `bootstrap()`, so its `onPageDelete` gets a working `ctx.content`. Always guard with `ctx.content?.` unless you've confirmed your specific hook only ever fires post-bootstrap. `onContentIndexReady`'s `data` (the raw `PageIndex[]`) is still the only thing available during the earliest bootstrap hooks — filter/map that array directly there instead.

`data`'s shape is different per event — some examples: `onConfigLoaded` → `DuneConfig`; `onContentIndexReady` → `PageIndex[]`; `onRequest` → `Request` directly (not wrapped); `onPageCreate` → `{ sourcePath, title, actor? }`; `onPageUpdate`/`onPageDelete` → `{ sourcePath, actor? }`; `onPageMove` → `{ moves: [{ from, to }], actor? }`; `onWorkflowChange` → `{ sourcePath, from, to }` (`WorkflowStatus`). `actor` is the name of the person who made the write, when a person did (an admin, the inline-edit bar); it is absent for CLI and automated writes. Check the `HookEvent` union in `@dune/plugin-api` and the actual `hooks.fire()` call site for a given event (not just the docs) for its real shape.

---

## Common hook patterns

### React to the content index

```ts
import { logger } from "@dune/core/logger";

// ...

hooks: {
  onContentIndexReady: async (ctx) => {
    // ctx.data is the raw PageIndex[] — no query API, just filter/map it
    const posts = ctx.data.filter((p) => p.sourcePath.startsWith("02.blog/"));
    logger.info("my_plugin.content_indexed", { postCount: posts.length });
  },
}
```

### React when a page is deleted

```ts
hooks: {
  onPageDelete: async (ctx) => {
    // ctx.data is { sourcePath: string } — not a full Page object
    const { sourcePath } = ctx.data;
    await myDb.comments.delete({ where: { pageSourcePath: sourcePath } });
  },
}
```

### Query the content index from a hook

```ts
hooks: {
  onPageCreate: async (ctx) => {
    // ctx.content is undefined on content:create's standalone registry —
    // this pattern only works for hooks that fire through a full
    // bootstrap() (see the note above ctx.content's field, and the
    // dune-content skill for the full per-context breakdown).
    const related = await ctx.content?.search(ctx.data.title, { limit: 5 });
    // search() resolves the results array directly, not { results: [...] }
    logger.info("my_plugin.related_found", { count: related?.length ?? 0 });
  },
}
```

### Send email on a content event

```ts
// plugins/my-plugin/mod.ts
import type { DunePlugin, PluginApi } from "@dune/plugin-api";
import { createEmailClient, createEmailProvider } from "@dune/core/email";

let email: ReturnType<typeof createEmailClient>;

export default {
  name: "my-plugin",
  version: "1.0.0",
  setup(api: PluginApi) {
    // Deliberately synchronous — see the gotcha below on why setup()
    // must not be the thing your hooks are waiting on to finish.
    const provider = createEmailProvider({
      provider: "resend",
      from: "hello@example.com",
      resend: { apiKey: Deno.env.get("RESEND_API_KEY")! },
    });
    email = createEmailClient({ provider, from: "hello@example.com" });
  },
  hooks: {
    onPageCreate: async (ctx) => {
      await email.send({
        to: "list@example.com",
        subject: `New page: ${ctx.data.title}`,
        html: `<p>${ctx.data.sourcePath} was just created.</p>`,
      });
    },
  },
} satisfies DunePlugin;
```

### Intercept a request before routing

```ts
hooks: {
  onRequest: ({ data: req, setData, stopPropagation }) => {
    // data is the raw Request itself — not wrapped in { req }
    const url = new URL(req.url);
    if (url.pathname === "/api/status") {
      setData(Response.json({ ok: true, ts: Date.now() }));
      stopPropagation(); // short-circuits Dune's normal routing
    }
  },
}
```

### Register hooks conditionally from `setup()`

The static `hooks: {}` object on `DunePlugin` isn't the only way to register a handler. `PluginApi.hooks` (the registry passed into `setup()`) has real `on(event, handler)`/`off(event, handler)` methods for registering — or later removing — a handler dynamically, e.g. only when a plugin's own config enables a feature:

```ts
export default {
  name: "edge-cache",
  version: "1.0.0",
  hooks: {}, // still required, even when everything is registered dynamically
  setup({ hooks, config }) {
    const purgeUrl = (config.plugins["edge-cache"]?.purgeUrl) as string | undefined;
    if (!purgeUrl) return; // feature not configured — register nothing

    hooks.on("onCacheInvalidate", async () => {
      // Real payload is {} — no per-key data. Core only listens for this
      // event; whoever changes something that affects rendering fires it (the
      // admin does on a theme-config save). It means "the whole page cache is
      // stale", not one key. Content rebuilds fire onRebuild instead.
      await fetch(purgeUrl, { method: "POST" });
    });
  },
} satisfies DunePlugin;
```

`hooks: {}` on the plugin object is still required (`DunePlugin.hooks` isn't optional) even if you register everything dynamically through `setup()` instead.

**No hook is declared but dead.** `onRouteResolved`, `onPageLoaded`, `onAfterRender` and `onResponse` used to be declared and never fired; they were removed in 0.36, so registering one is a type error. For the rendered page use `transformResponse` (it sees the finished `Response`); for the template props use `onBeforeRender`. Page-mutation events (`onPageCreate`/`onPageUpdate`/`onPageDelete`/`onPageMove`/`onWorkflowChange`) are fired by whoever writes the page, so a plugin that writes pages must fire them itself, naming the person in `actor` when there is one.

---

## Admin routes

There is no `onAdminRoutes` hook, and `@dune/core` itself does not export `requirePermission`/`csrfCheck`. You do not need them: a plugin **contributes** its admin routes in `setup()`, and the admin package mounts them behind its own authentication, CSRF check and permission check. Your handler only runs for a request that passed all three. (Contributions are read by the admin package; with none installed, nothing is mounted.) The admin is not loaded by default: a site runs it only if `jsr:@dune/plugin-admin` is listed under `plugins:`.

A plugin owns its extension points as **typed keys** (`CapabilityKey<T>`, made with `capabilityKey(name)`), exported next to its types. The admin's are `ADMIN_PAGES`, `ADMIN_ROUTES` and `ADMIN_EDITOR`, imported from `@dune/plugin-admin`; the inline-edit bar's is `BAR_ACTIONS`, from `@dune/plugin-inline-edit`. There is no module augmentation (`declare module`): JSR refuses it in a published package. Key names are prefixed with the plugin that reads them (`admin.*`, `bar.*`); a plugin that does not want the dependency may recreate a key from its name, `capabilityKey<…>("bar.actions")`, since one name is one capability.

There are two supported ways to add admin routes, both through `api.capabilities.contribute` with the admin's keys:

### `ADMIN_PAGES` (`admin.pages`) — authenticated GET pages with a sidebar entry (the normal case)

Each entry adds a route under the admin prefix that's rendered inside the admin shell (sidebar, header) automatically. Auth and the `permission` check are both enforced by the mount code — the handler itself does not need to check anything.

```ts
// plugins/my-plugin/mod.ts
import type { DunePlugin } from "@dune/plugin-api";
import { ADMIN_PAGES } from "@dune/plugin-admin";

export default {
  name: "my-plugin",
  version: "1.0.0",
  hooks: {},
  setup(api) {
    api.capabilities.contribute(ADMIN_PAGES, {
      path: "/my-plugin",              // relative to the admin prefix → /admin/my-plugin
      label: "My Plugin",
      icon: "🧩",
      permission: "pages.read",        // required — who may view this page
      handler: async (ctx) => {
        return ctx.render(
          <div>
            <h1>My Plugin</h1>
          </div>,
        );
      },
    });
  },
} satisfies DunePlugin;
```

`path` is relative to the admin prefix — do not include `/admin` yourself, or you'll register `/admin/admin/my-plugin`. GET only; for anything else use `admin.routes`.

### `ADMIN_ROUTES` (`admin.routes`) — guarded API routes (`POST`/`PUT`/`PATCH`/`DELETE`, or a GET API)

For a mutation endpoint, or a GET route that is not a sidebar page:

```ts
// plugins/my-plugin/mod.ts
import type { DunePlugin } from "@dune/plugin-api";
import { ADMIN_ROUTES } from "@dune/plugin-admin";

export default {
  name: "my-plugin",
  version: "1.0.0",
  hooks: {},
  setup(api) {
    api.capabilities.contribute(ADMIN_ROUTES, {
      method: "POST",
      path: "/api/my-plugin/action",   // relative to the admin prefix → /admin/api/my-plugin/action
      permission: "config.update",     // required — who may call this route
      handler: async (_fc) => {
        // The request is already an authenticated admin, passed the CSRF
        // check (every non-GET method) and holds `permission`.
        return Response.json({ ok: true });
      },
    });
  },
} satisfies DunePlugin;
```

`permission` is required: the route is only reachable by an authenticated admin who holds it (any string works; it maps to an action in the authz schema, including ones your plugin declares with `authzActions`). There is no "any authenticated admin" default, so a mutation endpoint cannot be left open by omission. There is no way to turn the CSRF check off, on purpose.

### Routes registered directly in `mount()` are not behind the admin

A route you register with `app.get()`/`app.post()` in your own `mount()` runs outside the admin's guards, so it has **no** admin authentication, CSRF check or permission check, and the admin's `withGuards()` helper cannot work there (it needs the admin's per-request state). Never put an admin-only operation there; contribute it as `admin.routes`. If your route needs to know who is editing, use `runtime.resolveEditor(req)` (see "Who is editing" below). Headless-mode developers who call `mountDuneAdmin(app, ctx)` themselves and register routes *after* it may wrap those with `withGuards()` from `@dune/plugin-admin/admin/guards`.

### `publicRoutes` — declarative public-facing routes

For routes on the *public* site (not under the admin prefix), `publicRoutes` is a simpler declarative alternative to registering them yourself via `mount()`:

```ts
import type { FreshContext } from "fresh";

export default {
  name: "my-plugin",
  version: "1.0.0",
  hooks: {},
  publicRoutes: [
    {
      path: "/newsletter/confirm",
      method: "GET",              // "GET" | "POST" | "PUT" | "DELETE" | "ALL" — default "GET"
      // annotate as FreshContext to get ctx.render(); the contract type has none
      handler: async (ctx: FreshContext) => {
        const token = ctx.url.searchParams.get("token");
        return ctx.render(<ConfirmPage token={token} />);
      },
      island: new URL("./islands/ConfirmPage.tsx", import.meta.url).pathname, // optional
    },
  ],
} satisfies DunePlugin;
```

Registered before Dune's content catch-all, so a `publicRoutes` entry takes priority over a content page at the same path. Core passes a full Fresh context (`ctx.render()`, islands) — unlike `mount()`, you don't need the `app` reference. The site-login middleware runs after these routes are registered, so `ctx.state.siteUser` is not set here; to recognise an editor use `runtime.resolveEditor()`. These routes are **not** admin-guarded (no permission check, no auth) — that's the tradeoff for being public in the first place; add your own check inside the handler if the route needs one.

**`publicRoutes` and the `admin.*` contributions are wired up differently — `publicRoutes` is `@dune/core`-owned, `admin.pages` and `admin.routes` are read by the admin package.** `bootstrap()` collects every plugin's `publicRoutes` onto `BootstrapResult.pluginPublicRoutes`, and `createDuneApp()` itself registers them as live Fresh routes (`registerPluginPublicRoutes()`, `src/runtime/register-plugin-routes.ts`) — this works in every `createDuneApp()` app, with or without `@dune/plugin-admin`. The admin contributions are different: only the admin package reads them (`capabilities.list(ADMIN_PAGES)` / `(ADMIN_ROUTES)`), because mounting them means enforcing each route's authentication, CSRF and declared `permission` through the admin's own auth system — something `@dune/core` has no reason to depend on. So they need `jsr:@dune/plugin-admin` listed under `plugins:` in the normal `dune serve`/`dune dev` path, or an explicit `mountDuneAdmin(app, ctx)` call in headless mode — skip both and they go dark with no error, while `publicRoutes` keeps working regardless.

`registerPluginPublicRoutes()` is not exported: build the app with `createDuneApp()`, which registers `publicRoutes` (and the form and webhook endpoints) itself.

### Permission reference

Real values of the `AdminPermission` union (`plugin-admin/src/admin/types.ts`) — `permission` on `admin.pages` / `admin.routes` accepts any string but only these map to actions in `@dune/core`'s canonical `actionToRelations` schema (`authz.check()` is the sole authority; unknown names deny):

| Permission string | Grants |
|--------------------|--------|
| `"pages.create"` / `"pages.read"` / `"pages.update"` / `"pages.delete"` | Content page CRUD |
| `"media.upload"` / `"media.read"` / `"media.delete"` | Media library |
| `"users.create"` / `"users.read"` / `"users.update"` / `"users.delete"` | User management |
| `"config.read"` / `"config.update"` | Site config |
| `"submissions.read"` / `"submissions.delete"` | Form submissions |

Panel access itself is `authz.check({ canThey: "access", onWhat: { type: "app", id: "site" } })` (the site resource; it was `app:admin` before 0.36), not a permission string. There is no `"admin.access"` — that name existed only on the removed `ROLE_PERMISSIONS` table and is now rejected as unknown.

There is no `"pages.view"`, `"users.manage"`, or `"plugins.manage"` — use the split create/read/update/delete permissions above.

Use the most restrictive permission that still allows the action.

---

## Writing content from a plugin, and serving the inline editor

### Who is editing

Core decides: a signed-in site user, or the user of the `editor.session` provider (the admin's accounts), who holds `pages.update` by `authz.check()`. A plugin does not re-derive it. For a route of your own, call `runtime.resolveEditor(req)` (since 0.37.2); take `runtime` from `mount()`:

```ts
// plugins/my-plugin/mod.ts
import { type DunePlugin, MIN_CORE_VERSION } from "@dune/plugin-api";

export default {
  name: "my-plugin",
  version: "1.0.0",
  requiresCore: MIN_CORE_VERSION,
  hooks: {},
  mount({ app, runtime }) {
    app.post("/my-plugin/save", async (ctx) => {
      const result = await runtime.resolveEditor(ctx.req);
      if (!result.ok) return new Response(null, { status: result.status });
      // pages.update is already checked; ask for anything beyond it
      if (!await result.can("pages.create")) return new Response(null, { status: 403 });
      // result.editor: { id, username, roles, relation, source }
      return Response.json({ by: result.editor.username });
    });
  },
} satisfies DunePlugin;
```

- `{ ok: false, status: 401 }`: nobody signed in. `403`: not an editor, or a mutating request that is not same-origin.
- **GET, HEAD and OPTIONS are not origin-checked.** A WebSocket upgrade is a GET, so such a route must compare the `Origin` header with its own host itself.
- It answers 401 during `mount()` and wherever the site is not served by `createDuneApp()` (a headless entrypoint calling `mountPlugins()`, for instance).
- `editor.relation` is `admin`, `editor` or `author`. An `author` may only edit pages it created (`createdBy` in frontmatter); your handler must apply that.

### Adding pages and files: `runtime.authoring`

Don't write content files yourself. `runtime.authoring` (core 0.37.5+, plugin-api 2.2) is the one write path: it checks permissions, stamps `createdBy`, keeps the write queue, rebuilds the index before it returns and fires the page hooks with the actor.

```ts
const page = await runtime.authoring.createPage(editor, {
  parent: "stories/default.md",   // sourcePath of the page it goes under, or null for the root
  title: "New story",
  template: "story",
  published: false,               // drafts by default
});
await runtime.authoring.addMedia(editor, { page: page.sourcePath, file });   // file: a File
await runtime.authoring.setPublished(editor, page.sourcePath, true);
```

- `editor` is `result.editor` from `resolveEditor`. In an `editor.inline` provider use `ctx.authoring`, which has the editor already applied (no `editor` argument).
- Authors may create pages and add files only on pages they created; removing files (`removeMedia(editor, { page, name })`) needs `media.delete` (editor and up). Failures throw `AuthoringError` with an HTTP `status`; test with `isAuthoringError(err)` and answer with that status.
- `runtime.authoring.run(editor, "pages.update", fn)` checks the permission, serializes your own multi-step write with the others and rebuilds afterwards (announcing the change with the page hooks is up to `fn`); use it for site-specific content shapes instead of rolling a queue.
- For the common cases, configure `add:` entries on the inline-edit plugin and write no code.

For authz checks on other users use `runtime.authz?.check(...)` on `{ type: "app", id: "site" }`; `services.authz.seedAdminTuples()` seeds tuples for your own accounts.

**Serving the editor.** The `editor.inline` slot is how `@dune/plugin-inline-edit` plugs in. Core owns `/api/inline-edit/*`: it resolves the editor, checks `pages.update` and (for writes) that the request is same-origin, then calls your `InlineEditManager`: `handleUpgrade(req, user)` for the WebSocket and `handleRequest(req, { editor, path, pageFrontmatter })` for every other request below `/api/inline-edit/`. You choose the routes and apply page-specific rules (which file types, whose pages: `editor.roles`, `pageFrontmatter(sourcePath)`); return 404 for a path you do not serve. Fire `onPageUpdate` with `actor: editor.username` after a write.

**Reacting to writes.** Webhooks, search indexing and audit are listeners on the page events, not calls inside a particular route: the admin's content webhooks are a hook handler, so a write from the bar, MCP or the CLI reaches them too. Register yours with `hooks.on("onPageUpdate", ...)` from `mount()` (`runtime.hooks`) and read `actor` from the payload.

---

## Testing a plugin

Use the plugin integration harness. It boots a real in-memory Dune instance and gives you `fetch()`/`render()` against the read-only content API (`/api/*`) — not arbitrary page routes or the admin API:

```ts
import { createTestHarness } from "@dune/testing";
import { assertEquals } from "@std/assert";
import myPlugin from "./plugins/my-plugin/mod.ts";

Deno.test("my plugin", async () => {
  const h = await createTestHarness({
    content: {
      "01.home/default.md": "---\ntitle: Home\n---\nHello",
    },
    plugins: [myPlugin],
  });

  try {
    const res = await h.fetch("/api/pages");
    assertEquals(res.status, 200);
  } finally {
    await h.dispose();
  }
});
```

`h.render(path)` is shorthand for `(await h.fetch(path)).text()` — both only reach the content API, since the harness loads only the plugins you pass, and the admin is not one unless you list it. For a full page route (`/home`) or an admin/mount()-registered route, use the Playwright E2E suite against a real server instead — the harness can't reach either.

---

## Gotchas

**A file in `plugins/` is not loaded by itself.** It needs a `plugins:` entry in `site.yaml` (or the opt-in `auto_discover_plugins`).

**A route you register in `mount()` is not behind the admin — contribute admin-only routes as `admin.routes`.** `app.post("/admin/...")` in `mount()` has no authentication, CSRF check or permission check, and `withGuards()` cannot work there. `admin.pages` (GET) and `admin.routes` (any method) get all three from the admin, with no extra code.

**`admin.pages` / `admin.routes` paths are relative to the admin prefix.** `path: "/my-plugin"` → `/admin/my-plugin`. Writing `path: "/admin/my-plugin"` double-prefixes to `/admin/admin/my-plugin`.

**There is no `ctx.db` on any hook, ever.** `HookContext` only has `event`, `data`, `config`, `storage`, `stopPropagation`, `setData`, and optional `jobs` and `content`. If your plugin needs the data layer, import `@dune/core/db` directly — it's never injected, regardless of config.

**`mount()` runs once at startup, after the Fresh `App` is ready.** Register routes and middleware there; don't rely on it for per-request async work — that belongs in the route handlers themselves.

**Hook error handling is not uniform — check the caller before assuming.** `HookRegistry.fire()` itself (`src/hooks/registry.ts`) has no try/catch around handler calls. Whether a throwing hook is contained depends entirely on who calls `fire()`. The startup hooks (`onConfigLoaded`, `onStorageReady`, `onContentIndexReady`) are awaited with no catch, so a throwing handler fails bootstrap. `onRebuild` and `onThemeSwitch` failures are logged (`hooks.lifecycle_handler_failed`) and the rebuild stands. Writers of page events (the admin, MCP, `content:create`) contain failures in their own way. Don't assume either behavior; if a hook has a side effect that must succeed or must not silently vanish, handle its own errors explicitly and log them yourself.

**Pin JSR/npm plugin versions.** `src: jsr:@dune/blog` without a version pinned fails validation. Use `^major.minor.patch` at minimum.

**`setup()`'s returned Promise is fire-and-forget — the registry does not await it before hooks can fire.** `registerPlugin()` (`src/hooks/registry.ts`) calls `plugin.setup(api)` synchronously and, if it returns a Promise, only attaches a `.catch()` for error logging — it does not block registration or hook dispatch on it resolving. If your `setup()` needs to `await` something (a network call, a file read) before your plugin is actually ready, a hook can fire in that window and see whatever state `setup()` hadn't gotten around to initializing yet. Keep `setup()` synchronous when you can (as in the email example above — `createEmailClient`/`createEmailProvider` are both sync); if you genuinely need async initialization, the registry's own doc comment says to subscribe to `onContentIndexReady` instead of relying on `setup()` completing first.
