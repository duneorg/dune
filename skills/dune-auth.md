# Skill: Dune Auth

Public (non-admin) user authentication. Two modes — pick one in `site.yaml`. Both populate `ctx.state.siteUser` (**not** `ctx.state.user`) with the same shape; middleware works identically regardless of mode.

**Just writing `auth:` in `site.yaml` is enough — no manual wiring needed** in the normal `dune serve`/`dune dev` path (the `createDuneApp()` code both go through). `createDuneApp()` calls `mountDuneAuth(app, ctx)` automatically whenever `config.site.auth` is present at all — gated on presence alone, so a site that never writes an `auth:` block gets zero behavior change (no new directories, no `/auth/*` routes, no added per-request middleware).

**Headless-mode sites still call it themselves** — headless mode doesn't go through `createDuneApp()`, so the auto-wiring above doesn't apply there. Call `mountDuneAuth(app, ctx)` explicitly from `main.ts`, the same way headless sites already call `mountDuneAdmin()`:

```ts
// main.ts — headless mode only; full/default mode wires this automatically
import { App } from "fresh";
import { bootstrap } from "@dune/core/bootstrap";
import { mountDuneAuth } from "@dune/core/auth/mount";

const ctx = await bootstrap("./");
const app = new App();
await mountDuneAuth(app, ctx); // populates ctx.state.siteUser on every request from here on
```

**The SSG builder (`dune build --static`) explicitly opts out** (`mountAuth: false` on its own `createDuneApp()` call) — a static build has no live request flow for `/auth/*` to serve, and shouldn't create session/user-store directories or risk failing on auth misconfiguration as a side effect of generating HTML.

---

## Mode 1: `dune` — built-in session stack

Dune owns the session lifecycle. Three ways to sign in, each switched on in `providers:`: OAuth (`github`, `google`, `discord`), magic link, and password (since 0.36, off by default).

### Minimal config (OAuth only, no server-side user store)

```yaml
# site.yaml
auth:
  mode: dune               # default — can be omitted
  user_store: session       # identity embedded in the session record — no data/users/ files
  session_lifetime: 604800  # seconds (7 days) — flat field, default 2592000 (30 days)
  providers:
    github:
      client_id: "your-client-id"
      client_secret: "your-client-secret"
```

**OAuth credentials are used literally:** neither `$VAR` nor `${VAR}` is expanded in `providers.*`. To keep the secret out of the repository, set it from `dune.config.ts` in the site root, which is merged over the YAML:

```ts
// dune.config.ts
export default {
  site: {
    auth: {
      providers: {
        github: {
          client_id: Deno.env.get("GITHUB_CLIENT_ID") ?? "",
          client_secret: Deno.env.get("GITHUB_CLIENT_SECRET") ?? "",
        },
      },
    },
  },
};
```

**There is no `session.secret`/`SESSION_SECRET` config anywhere in the real auth system.** Sessions are opaque server-tracked IDs, not signed/encrypted cookies — nothing reads a signing secret. By default they're stored under `{runtime_dir}/site-sessions/` (`system.runtime_dir`, default `.dune/admin`), using the same `SessionStore` mechanism (local/KV/Redis) admin sessions use — set `system.session_store` to switch backends; see `src/session/mod.ts`. See Gotchas.

### With persistent user records, magic link and password

```yaml
auth:
  mode: dune
  user_store: local         # JSON files at data/users/ + by-email/ index — the same store @dune/plugin-admin's admin accounts live in
  providers:
    magic_link:
      enabled: true          # requires the DUNE_AUTH_SECRET env var, or startup fails
    password:
      enabled: true          # POST /auth/login for local-password accounts
```

**Magic link** needs `DUNE_AUTH_SECRET` (at least 32 random bytes) to sign the links. Mail goes through `site.email` (see dune-email skill); with no `email.provider` the link is only logged, truncated. `POST /auth/magic/send` takes JSON `{ "email", "next" }` or a same-origin HTML form post with the same fields (the form post works since 0.37.2), and answers success whether or not the address exists.

### Password login

`POST /auth/login` with `identifier` (email, or username if it has no `@`), `password` and optionally `next`, as a form post or JSON. (`src/auth/password-login.ts`.)

- Only enabled accounts with `provider: "local"` and a password hash can use it. Create one with `dune users:create you@example.com --password-prompt` (or `--stdin` / `--generate`; `--username` defaults to the email's local part). Add `--role` for roles. Change a password with `dune users:passwd <email|username>`, which also ends that user's sessions. Passwords need at least 12 characters.
- **There is no self-service sign-up and no password reset by email.** An operator or an admin creates accounts and sets passwords.
- Needs persistent records: with `user_store: session` or `mode: external-jwt` it is off, `auth.password.not_available` is logged and the route answers 404.
- A form post gets `303` to `next` on success, or to the login page with `?error=invalid`; a rate-limited form post gets a `429` page. JSON gets `{ ok, next }`, `401` or `429`.
- Requests must be same-origin. Limits per 15 minutes: 10 attempts per IP, and an identifier is locked after 10 failures. The counters are in memory, per process.

### Pre-provisioned accounts

Without a password flag, `dune users:create <email> [--role x[,y]] [--name "..."]` creates a record with `provider: "invited"`. The person's first login by magic link matches it by email. A first login by OAuth answers 409 (no provider is linked to that record), so enable magic link for invitations. There is no `providers.localUsers` setting.

### Routes generated by mode 1

```
GET  /auth/login                 → login page (theme's templates/login.tsx if present, else a minimal built-in page)
POST /auth/login                  → password login (404 unless providers.password.enabled)
GET  /auth/logout                 → destroy session, redirect to /   (GET, not POST)
GET  /auth/me                     → current User as JSON, or 401 if not logged in
GET  /auth/{provider}              → begin OAuth flow (github, google, discord — only configured ones; others 404)
GET  /auth/{provider}/link         → begin OAuth to LINK this provider to the current session's account (401 if not logged in)
GET  /auth/{provider}/callback     → complete OAuth — either an ordinary login/signup, or completing a /link flow above
POST /auth/{provider}/unlink       → remove a previously-linked (non-primary) provider (401 if not logged in)
POST /auth/magic/send              → send magic link email          (NOT /auth/magic-link/send)
GET  /auth/magic                   → verify magic link token, create session   (NOT /auth/magic-link/verify)
```

The routes exist only without a language prefix; on a multilingual site `GET /<lang>/auth/login` (also `logout`, `me`, `magic`) redirects to them.

### Own login page

```yaml
auth:
  login_path: /join        # default /auth/login
```

Every redirect that asks a visitor to sign in goes there with `?next=` (and `?error=`), and `GET /auth/login` redirects to it. The page posts to the `/auth/*` routes above. It must be a local absolute path. It is never gated by `default_roles` or an ancestor's `roles:`.

### Linking an additional provider to an existing account

Any logged-in user can connect another OAuth provider to their account — not just for `users:create`-provisioned accounts, any account (e.g. one that originally signed up via magic link and now also wants GitHub login):

```html
<a href="/auth/github/link">Connect GitHub</a>
```

`getByProvider()` checks both the account's original `provider`/`providerId` (its signup method — never removable through this flow) and everything in `linkedProviders` (added via `/link`, removable via `POST /auth/{provider}/unlink`). `GET /auth/me` returns linked provider *names* (not IDs) as `linkedProviders: string[]`.

**If the provider identity you're linking already belongs to a *different* account**, `/callback` doesn't error — it logs you into that account instead (redirects to `/?dune_link=linked_elsewhere`), since completing that provider's OAuth consent screen is real proof you control it. Check for `dune_link` in the URL (`linked` | `already_linked` | `linked_elsewhere`) to show your own message; there's no built-in UI for this.

**Unlinking** is blocked when it would remove your only *additional* identity while magic link is disabled site-wide (your original signup provider is never at risk either way — it's not removable through this route at all).

Session cookie name is `dune_auth` (`SITE_COOKIE_NAME` in `src/auth/middleware.ts`) — HttpOnly, SameSite=Lax, Secure outside `DUNE_ENV=dev`.

---

## Mode 2: `external-jwt` — validate and trust

Dune validates a JWT on each request and populates `ctx.state.siteUser` from the claims (`provider: "external-jwt"`). No Dune sessions, no user storage.

```yaml
# site.yaml — Clerk example
auth:
  mode: external-jwt
  jwt:
    issuer: "https://your-app.clerk.accounts.dev"
    audience: "your-app"
    jwks_url: "https://your-app.clerk.accounts.dev/.well-known/jwks.json"
    user_id_claim: sub      # default "sub" — flat fields, not a nested userClaims: {} map
    email_claim: email     # default "email"
    roles_claim: roles     # default "roles"
```

Use `jwks_url` (RS256) or `secret` (HS256). There is no `userClaims: { id, email, name }` nested map — `user_id_claim`/`email_claim`/`roles_claim` are flat fields on `jwt:`, all optional with the defaults shown, and there is no name-claim option at all (name isn't extracted from the JWT in this mode). `issuer` and `audience` are required — `mountDuneAuth()` refuses to start without both. Without them, any token signed by the same JWKS endpoint is accepted, including tokens minted for a different tenant on a shared IdP.

Clients pass `Authorization: Bearer {token}`. Magic link and password login are off in this mode; `/auth/login` only says that the site uses external authentication. Optionally, `auth.webhook` (with `authz_store: local` or `db`) registers `POST /auth/webhook` to handle `user.deleted` events and revoke authz tuples — role changes don't need a webhook, they're reconciled per-request from the JWT claims automatically.

---

## `ctx.state.siteUser` shape

`ctx.state.siteUser` is a `User` — the same account record type `@dune/plugin-admin`'s admin accounts use (they share one store, `data/users/`). A site visitor is just a `User` whose `roles` happen not to include an admin-tier value:

```ts
interface User {
  id: string;                 // UUID (dune mode) or the JWT's user_id_claim value (external-jwt)
  email: string;
  name?: string;
  avatarUrl?: string;
  username?: string;          // set for local-password accounts
  passwordHash?: string;      // set for local-password accounts — never send it to a client
  provider: string;           // "github" | "google" | "discord" | "magic" | "invited" | "local" | "external-jwt"
  providerId?: string;        // the OAuth provider's own user ID
  linkedProviders?: { provider: string; providerId: string }[];
  roles: string[];            // always an array, never undefined
  createdAt: number;          // ms timestamp — a number, not a Date
  updatedAt: number;
  lastSeenAt: number;
  enabled: boolean;
  stripeCustomerId?: string;  // set after a successful Stripe checkout, if payments are used
}

// ctx.state.siteUser is null on unauthenticated requests — never undefined
```

(`src/auth/types.ts`.) In `external-jwt` mode, `roles` comes from the JWT's `roles_claim` on every request — there's no persistent record. In `dune` mode, `roles` is a field stored directly on the `User` record.

### Reading it outside a Fresh handler

- **TSX content pages** get it as `props.user` (`null` when nobody is signed in).
- **Code with only a raw `Request`** (route handlers generated by `dune codegen`, for example): the auth middleware serializes the user into the internal `x-dune-user` header (stripped from incoming requests, so a client cannot set it). Read it with `requireAuth(req, mode)` from `@dune/core/auth/api-guard`.
- **Plugin routes** that need to know the editor use `runtime.resolveEditor(req)` (see the plugin-authoring skill). Plugin `publicRoutes` are registered before the site-login middleware, so `ctx.state.siteUser` is not set in them.

---

## Site users can edit

A signed-in site user whose `roles` include `admin`, `editor` or `author` may edit pages in place (the editing bar and `/api/inline-edit/*` from `@dune/plugin-inline-edit`), with no admin plugin installed: core checks `pages.update` for them like for an admin account. Their role is also a group membership, kept in step with `roles[]` live, so changing a user's roles takes effect on their next request. Content-gating tags (`member`, `subscriber`) never grant editing. An `author` edits only the pages it created (`createdBy`); `admin` and `editor` edit any page. **Do not use `editor` or `author` as a content tier** (or set `role_grants` in `system.yaml`, a mapping of group to relation, to remap or switch off the group-level grants: `role_grants: {}`) (in `roles:` frontmatter, a payment product's `role`, a sign-up default): holding the name is what grants editing. Granting them on purpose, for example to paid contributors, is fine; core logs `auth.automatic_admin_tier_grant` at start and `dune doctor --boot` lists where the config does it. Responses for any signed-in user bypass the shared page cache.

---

## Protecting content and routes

### Content pages: `roles:` frontmatter

No code needed. A page's `roles:` also applies to everything beneath it (since 0.37.0).

```yaml
roles: member              # a role; [a, b] = either; { all: [a, b] } = both
roles: any                 # any signed-in user (same as [])
roles: public              # open, even inside a gated section or site
```

`site.auth.default_roles` (same values) gates every page that neither declares nor inherits a rule. Files next to a gated page are gated too (see the dune-content skill).

### Your own routes (headless mode)

`routes/` files are loaded by a headless site's own `main.ts` (`app.fsRoutes()`), not by the default `dune serve` path. Call `mountDuneAuth(app, ctx)` before `fsRoutes()`.

```ts
// routes/_middleware.ts (Fresh 2: handlers take the context only)
import type { FreshContext } from "fresh";

export async function handler(ctx: FreshContext<{ siteUser: unknown }>) {
  if (!ctx.state.siteUser) {
    return Response.redirect(new URL("/auth/login", ctx.req.url));
  }
  return await ctx.next();
}
```

### Require a specific role

**There is no `ctx.state.authz`.** `mountDuneAuth(app, ctx)` returns `{ resolveUser, authz }`; `createDuneApp()` keeps the `authz` for core's own checks (the inline-edit gate, the bar) but does not put it in request state. In your own code:

- **A plugin**: use `runtime.authz` (and `services.authz.seedAdminTuples()` for its own accounts; see the plugin-authoring skill).
- **A site's own code**: use the project-local `getAuthz()` pattern from the **dune-authz** skill (`dune add polizy` scaffolds `src/auth/authz.ts`). It is a separate `AuthSystem` instance, but reads/writes the same tuple files in `data/permissions/`, so checks stay consistent.
- **Headless mode** (the site calls `mountDuneAuth()` itself): keep the returned context.

```ts
import { getAuthz } from "../src/auth/authz.ts";

const allowed = await getAuthz().check({
  who: { type: "user", id: user.id },
  canThey: "access",
  onWhat: { type: "group", id: "member" },
});
```

In `external-jwt` mode, `authz` is `null` unless `authz_store` is set — check `siteUser.roles` (from the JWT) instead.

---

## `user_store` tiers (mode: dune only)

| Value | User records | When to use |
|-------|-------------|-------------|
| `session` | None — synthesized from OAuth/magic-link claims, stored in the session record itself | OAuth-only. Roles granted after login (e.g. via payment) aren't reflected until the next login. |
| `local` | JSON files at `data/users/{id}.json` + `data/users/by-email/` index (default) — the same directory admin accounts live in | No DB required. |
| `db` | `site_users` table via Dune's own `DbAdapter` (table name is a legacy internal detail, kept as-is to avoid a destructive rename of live installs) | Requires a database configured — `DUNE_DB_URL`, or `DUNE_DB_PATH` for SQLite (default `data/dune.db`). Dune manages this table's schema itself; you don't define it. Use at scale or for multi-process deployments where flat-file contention matters. **Admin accounts have no db-tier option today** — `@dune/plugin-admin`'s `UserManager` only ever uses the local (`data/users/`) store, even if public auth is on `userStore: db`. |

---

## Gotchas

**Password login is opt-in and has no self-service.** Self-service sign-up is only OAuth or magic link. Passwords exist only on `local` accounts that an operator or admin created.

**Account linking only works for `user_store: local`/`db`, not `user_store: session`.** `GET /auth/{provider}/link` 400s under `user_store: session` — there's no persistent record to attach a linked identity to (identity there is synthesized fresh from OAuth claims every login).

**`ctx.state.siteUser`, not `ctx.state.user`.** This is the single most common way to break every example in this file — the field is `siteUser`.

**`ctx.state.siteUser` is `null`, not `undefined`.**

**`auth:` config is enough by itself in the default `dune serve` path** — `createDuneApp()` calls `mountDuneAuth()` automatically when it's present. Headless-mode sites still need to call `mountDuneAuth(app, ctx)` explicitly, since they don't go through `createDuneApp()`.

**There is no session-signing secret to configure.** No `SESSION_SECRET`, no `session.secret` YAML key — sessions are opaque IDs looked up server-side, not self-contained signed cookies. `DUNE_AUTH_SECRET` signs magic links only.

**`external-jwt` eliminates user storage entirely.** `ctx.state.siteUser.roles` comes from the JWT's `roles_claim` on every request; `authz` is `null` unless `authz_store` is set.

**Magic link routes are `/auth/magic/send` and `/auth/magic`** — not `/auth/magic-link/send`/`/auth/magic-link/verify`. `POST /auth/magic/send` has a fixed-window rate limit owned by Dune (`src/auth/routes.ts`); if you build a custom magic-link flow that calls it directly (or bypasses it entirely), you own your own rate limiting.

**`/auth/logout` is `GET`, not `POST`.** A plain link/redirect works.

**In a TSX content page the user is `props.user`**, not `page.siteUser`.
