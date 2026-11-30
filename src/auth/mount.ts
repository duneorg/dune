/**
 * Public auth mount — wires the auth subsystem into a Fresh app.
 *
 * Usage pattern mirrors src/admin/mount.ts. Call mountDuneAuth(app, ctx)
 * after mountDuneAdmin(), which registers:
 *   - A middleware that sets ctx.state.siteUser on every request
 *   - Auth routes under /auth/
 *
 * The middleware runs unconditionally — individual routes decide what to do
 * with a null siteUser.
 *
 * @module
 */

// deno-lint-ignore no-explicit-any
import { createEmailProvider } from "../email/providers/mod.ts";
import { resolveDataDir, resolveRuntimeDir } from "../forms/config.ts";
import type { App } from "fresh";
import type { BootstrapResult } from "../runtime/bootstrap.ts";
import { createLocalUserStore } from "./user-store.ts";
import { createSiteAuthMiddleware } from "./middleware.ts";
import { createSessionManager, createSessionStore } from "../session/mod.ts";
import { createAuthRoutes, type RenderJsx } from "./routes.ts";
import { createProviders } from "./providers/mod.ts";
import { isWebSocketUpgrade, setUpgradeUser, type User, USER_HEADER } from "./types.ts";
import { copySocketAddr } from "../security/rate-limit.ts";
import { LocalRateLimitStore } from "../security/rate-limit-store.ts";
import { renderLoginPage } from "../routing/login-page.ts";
import { InMemoryMagicTokenStore } from "./magic-link.ts";
import { bootstrapRoleGrants, bootstrapRoleTuples, createDuneAuthSystem } from "./authz.ts";
import { resolveRoleGrants } from "./role-grants.ts";
import { withRoleSync } from "./sync-roles.ts";
import type { DuneAuthSystem } from "./authz.ts";
import type { AuthzLocalAdapter } from "./authz-adapter-local.ts";
import { DEFAULT_LOGIN_PATH, setGatingAuthz, setGatingLoginPath } from "./gating.ts";
import { loadHmacKeyFromEnv } from "./authz-hmac.ts";
import { handleWebhook } from "./webhook.ts";
import { logger } from "../core/logger.ts";
import { assertExternalJwtBound, externalJwtOptionsFromConfig } from "./jwt.ts";
import type { SiteConfig } from "../config/site-config.ts";

// deno-lint-ignore no-explicit-any
type FreshApp = App<any>;

/** Handles returned by {@link mountDuneAuth} for use by other mounted routes. */
export interface PublicAuthContext {
  /** Resolve the current site user from a request (null if not authenticated) */
  resolveUser: (req: Request) => Promise<User | null>;
  /**
   * The configured authz system, or null in external-jwt mode.
   * Pass to `mountPaymentRoutes()` so the payment manager can call
   * `authz.addMember()` when a role is granted after a successful payment.
   */
  authz: DuneAuthSystem | null;
}

/**
 * Fresh-state accessors for the resolved site user.
 *
 * Centralizes the `(fc.state as ...)` casts previously repeated at every
 * route registration: one typed write path, one typed read path.
 */
function setSiteUser(fc: { state: Record<string, unknown> }, user: User | null): void {
  fc.state.siteUser = user;
}

function getSiteUser(fc: { state: Record<string, unknown> }): User | null {
  return (fc.state.siteUser as User | undefined) ?? null;
}

/**
 * Mount the public auth subsystem onto a Fresh app.
 *
 * Reads `site.auth` from the bootstrapped config. If auth is not configured
 * this is a safe no-op — `ctx.state.siteUser` will always be null.
 */
export async function mountDuneAuth(
  app: FreshApp,
  ctx: BootstrapResult,
): Promise<PublicAuthContext> {
  const { config, storage } = ctx;
  const authConfig: SiteConfig["auth"] = config.site.auth;

  const dataDir = resolveDataDir(config);
  const runtimeDir = resolveRuntimeDir(config);

  const mode = authConfig?.mode ?? "dune";
  if (mode === "external-jwt") {
    if (!authConfig?.jwt) {
      throw new Error(
        "external-jwt mode requires auth.jwt with issuer and audience",
      );
    }
    assertExternalJwtBound(authConfig.jwt);
  }
  const sessionLifetimeSec = authConfig?.session_lifetime ?? 30 * 24 * 60 * 60;
  const userStoreType: "local" | "session" | "db" = (authConfig?.user_store ?? "local") as
    | "local"
    | "session"
    | "db";
  const trustForwardedFor = config.system?.trusted_proxies === true;
  const secureCookies = Deno.env.get("DUNE_ENV") !== "dev";
  const siteUrl = config.site.url.replace(/\/$/, "");
  // Derive the canonical origin for per-origin authz registration (M5).
  let siteOrigin: string | undefined;
  try {
    siteOrigin = new URL(config.site.url).origin;
  } catch { /* ignore */ }
  // Gating redirects (pages, media) go to the site's own login page when set.
  // Always register, the default included: with no entry, a site in a multisite
  // process would fall back to another site's path.
  setGatingLoginPath(authConfig?.login_path ?? DEFAULT_LOGIN_PATH, siteOrigin);

  // ── User store ──────────────────────────────────────────────────────────────
  // data/users/ — shared with @dune/plugin-admin's admin accounts since
  // dec-identity-unification Phase 5b; the old data/site-users/ location
  // never accumulated real-world data (pre-1.0, unreleased), so there's no
  // migration for it, just a direct cutover to the unified directory.
  const usersDir = `${dataDir}/users`;
  let userStore: import("./user-store.ts").UserStore;
  if (userStoreType === "db") {
    const { createDbAdapter } = await import("../db/adapters/mod.ts");
    const { createDbUserStore } = await import("./user-store-db.ts");
    const dbAdapter = await createDbAdapter();
    userStore = await createDbUserStore({ adapter: dbAdapter });
  } else {
    userStore = createLocalUserStore({ storage, usersDir });
  }
  // Roles granted or revoked while the app runs (payments, an admin, a
  // signup flow) reach the authz store at once. The target is read per write:
  // the authz system below is created after the store. external-jwt reconciles
  // per request instead, and its user store is read-only.
  if (mode === "dune") {
    const plain = userStore;
    userStore = withRoleSync(
      plain,
      () => mountAuthz && mountAdapter ? { authz: mountAuthz, adapter: mountAdapter } : undefined,
    );
  }

  // ── Session manager ─────────────────────────────────────────────────────────
  // Same SessionStore/SessionManager mechanism admin sessions use
  // (dec-identity-unification Phase 5c) — local/KV/Redis, chosen the same
  // way via system.session_store. Local site sessions live in a separate
  // directory from admin sessions; on Redis/KV both kinds share the key space
  // on purpose (one user store, so a revoke-all reaches both), scoped per site
  // by session_store.prefix.
  const sessionStoreCfg = config.system?.session_store;
  const siteSessionStore = await createSessionStore({
    type: sessionStoreCfg?.type ?? "local",
    redisUrl: sessionStoreCfg?.url
      ? (sessionStoreCfg.url.startsWith("$")
        ? Deno.env.get(sessionStoreCfg.url.slice(1))
        : sessionStoreCfg.url)
      : undefined,
    storage,
    sessionsDir: `${runtimeDir}/site-sessions`,
    lifetimeMs: sessionLifetimeSec * 1000,
    prefix: sessionStoreCfg?.prefix,
  });
  const sessionMgr = createSessionManager(
    siteSessionStore,
    sessionLifetimeSec * 1000,
  );

  // ── Auth middleware ─────────────────────────────────────────────────────────
  const jwtOpts = mode === "external-jwt" && authConfig?.jwt
    ? externalJwtOptionsFromConfig(authConfig.jwt)
    : undefined;

  const authMiddleware = createSiteAuthMiddleware({
    userStore,
    sessions: sessionMgr,
    mode,
    jwt: jwtOpts,
    secure: secureCookies,
    sessionLifetime: sessionLifetimeSec,
    trustForwardedFor,
  });

  // ── Authorization (polizy) ─────────────────────────────────────────────────
  // Local polizy authz is the default in "dune" mode and an explicit opt-in in
  // "external-jwt" mode (set authz_store: local in site.yaml to enable).
  //
  // external-jwt + authzStore:local — JWT claims seed initial group-membership
  // tuples on first user appearance; polizy is the authority from that point.
  // Role changes in the external IdP are NOT auto-synced — wire a webhook to
  // authz.addMember() / authz.disallowAllMatching() to keep them in sync.
  // Stale tuples for deleted users are bounded by the JWT TTL (tokens expire,
  // so deleted users cannot present a valid JWT to reach gated content).
  //
  // When bootstrap() already created the authz bundle (the normal full-stack path),
  // reuse it so admin-user and site-user tuples share the same in-memory index.
  // For headless setups that call mountDuneAuth() without a prior bootstrap()
  // (e.g. testing or custom servers), a fresh bundle is created here.
  let mountAuthz: DuneAuthSystem | null = null;
  let mountAdapter:
    | import("./authz-adapter-local.ts").AuthzLocalAdapter
    | import("./authz-adapter-db.ts").AuthzDbAdapter
    | null = null;

  const authzStoreCfg = mode === "dune"
    ? (authConfig?.authz_store ?? "local") // default local in dune mode
    : authConfig?.authz_store; // must be explicit in external-jwt mode

  if (authzStoreCfg === "db") {
    const { createDbAdapter } = await import("../db/adapters/mod.ts");
    const dbAdapter = await createDbAdapter();
    const bundle = createDuneAuthSystem(
      { authzStore: "db", dbAdapter },
      storage,
    );
    setGatingAuthz(bundle.authz, siteOrigin);
    mountAuthz = bundle.authz;
    mountAdapter = bundle.adapter;
    await bootstrapRoleGrants(bundle.authz, bundle.adapter, resolveRoleGrants(config)).catch((
      err,
    ) =>
      logger.error("auth.role_grants_failed", {
        error: err instanceof Error ? err.message : String(err),
        effect:
          "users with an admin-tier role are denied site-wide permissions until the next start succeeds",
      })
    );
  } else if (authzStoreCfg === "local") {
    const existingAuthz = ctx.authz as DuneAuthSystem | undefined;
    const existingAdapter = ctx.authzAdapter as AuthzLocalAdapter | undefined;
    // When bootstrap already created the bundle, reuse it — the adapter was created
    // with the HMAC key already configured. For headless setups, load the key now.
    // Reuse the HMAC key from bootstrap if present (avoids re-reading the env var
    // and emitting the "not set" warning a second time in normal full-stack setups).
    const hmacKey = (ctx as { hmacKey?: CryptoKey | null }).hmacKey ??
      await loadHmacKeyFromEnv().catch(() => null);

    const bundle = (existingAuthz && existingAdapter)
      ? { authz: existingAuthz, adapter: existingAdapter }
      : createDuneAuthSystem(
        { authzStore: "local", dataDir, hmacKey },
        storage,
      );

    setGatingAuthz(bundle.authz, siteOrigin);
    mountAuthz = bundle.authz;
    mountAdapter = bundle.adapter;
    // Idempotent; bootstrap() already did this for its own bundle, a headless
    // caller's fresh one has not been seeded yet.
    await bootstrapRoleGrants(bundle.authz, bundle.adapter, resolveRoleGrants(config)).catch((
      err,
    ) =>
      logger.error("auth.role_grants_failed", {
        error: err instanceof Error ? err.message : String(err),
        effect:
          "users with an admin-tier role are denied site-wide permissions until the next start succeeds",
      })
    );

    if (mode === "dune" && userStoreType !== "session") {
      // Bulk-bootstrap from existing site users' roles[] — idempotent.
      // Skipped in "session" mode (no persistent user records to bootstrap from)
      // and in external-jwt mode (users are lazily provisioned per-request instead).
      try {
        const allUsers = await userStore.list();
        await bootstrapRoleTuples(bundle.authz, bundle.adapter, allUsers);
      } catch {
        // Bootstrap failure must not prevent startup — gating falls back to array check
      }
    }
  }

  // ── OAuth providers ─────────────────────────────────────────────────────────
  const providersCfg = authConfig?.providers ?? {};
  const providers = createProviders({
    github: providersCfg.github,
    google: providersCfg.google,
    discord: providersCfg.discord,
  });

  // ── Magic link ─────────────────────────────────────────────────────────────
  const magicEnabled = authConfig?.providers?.magic_link?.enabled === true &&
    mode === "dune";
  const envSecret = Deno.env.get("DUNE_AUTH_SECRET");

  if (magicEnabled && !envSecret) {
    // Magic links are HMAC-signed with this secret. An insecure default allows
    // anyone who knows the default to forge magic link tokens.
    throw new Error(
      "[dune/auth] Magic links are enabled but DUNE_AUTH_SECRET is not set. " +
        "Set DUNE_AUTH_SECRET to a cryptographically random secret of at least " +
        "32 bytes before enabling magic links in production.",
    );
  }

  // Fall back to an empty string only in code paths where magicEnabled is false
  // (the token store and sign function will not be called).
  const magicSecret = envSecret ?? "";

  // ── Email sender ────────────────────────────────────────────────────────────
  // Magic links go out through the same `site.email` provider as every other
  // email the site sends (forms notifications, jobs).
  let sendEmail:
    | ((
      to: string,
      subject: string,
      text: string,
      html: string,
    ) => Promise<void>)
    | undefined;
  if (magicEnabled && config.site.email?.provider) {
    const siteEmail = config.site.email;
    const provider = createEmailProvider(siteEmail);
    const from = siteEmail.from ?? `noreply@${new URL(siteUrl).hostname}`;
    sendEmail = async (to, subject, text, html) => {
      await provider.send({ from, to, subject, text, html });
    };
  }

  // ── Magic token store (single-use enforcement) ─────────────────────────────
  // Use an in-memory store by default. Multi-process deployments should inject
  // a shared store (KV, Redis) via the authConfig extension points.
  const magicTokenStore = magicEnabled ? new InMemoryMagicTokenStore() : undefined;

  // ── Startup warning: session userStore + payments is a lossy combination ──────
  // Payments grant roles by calling userStore.update() + authz.addMember().
  // In session mode there is no persistent record to update — the role is stored
  // in the authz tuple (survives restarts) but NOT reflected in the user's
  // session-embedded roles[] until they log out and back in.
  // Note: site.payments has no `enabled` flag — a configured secret_key is the
  // activation signal (this check previously read a non-existent
  // `payments.enabled` through an `as any` cast and never fired).
  if (userStoreType === "session" && config.site.payments?.secret_key) {
    logger.warn("auth.userstore.session_payments_lossy", {
      reason: "user_store: session + payments: enabled — role grants after payment " +
        "will NOT be reflected in the user's session until they log out and log in again. " +
        "Consider user_store: local to persist role assignments across sessions.",
    });
  }

  // ── Password login ──────────────────────────────────────────────────────────
  const passwordRequested = authConfig?.providers?.password?.enabled === true;
  const passwordEnabled = passwordRequested && mode === "dune" && userStoreType !== "session";
  if (passwordRequested && !passwordEnabled) {
    logger.warn("auth.password.not_available", {
      reason: mode !== "dune"
        ? "password login needs auth.mode: dune"
        : "password login needs persistent user records; user_store: session cannot hold passwords",
    });
  }

  // ── Routes ─────────────────────────────────────────────────────────────────
  const routes = createAuthRoutes({
    userStore,
    middleware: authMiddleware,
    providers,
    magicLinkEnabled: magicEnabled,
    magicLinkSecret: magicSecret,
    siteUrl,
    mode,
    userStoreType,
    sendEmail,
    trustForwardedFor,
    magicTokenStore,
    passwordLoginEnabled: passwordEnabled,
    loginPath: authConfig?.login_path,
    rateLimitStore: passwordEnabled ? new LocalRateLimitStore() : undefined,
    loginPage: (req, view, renderJsx, status) =>
      renderLoginPage(ctx.engine, req, view, renderJsx, status, ctx.contentApi),
  });

  // ── Register global middleware — populates ctx.state.siteUser ───────────────
  //
  // Strip any externally-supplied x-dune-user header before resolving the
  // user from the session/JWT. createDuneApp() also strips this header
  // unconditionally earlier in the pipeline (see stripUserHeader() in
  // src/runtime/server.ts), so this is a second, independent layer for any
  // caller of mountDuneAuth() outside that pipeline.
  //
  // After resolving the real user, inject the header back so that downstream
  // plain-Request handlers (content gating, API guards, payment routes) can
  // read the verified user without access to Fresh's ctx.state.

  // Track the last-seen role fingerprint for each external-jwt user.
  // Key: userId  Value: sorted+joined roles string (e.g. "editor,member")
  //
  // On every request we compare the fingerprint derived from the current JWT
  // against the stored value. When they differ (first appearance, role grant,
  // or role revocation in the external IdP), we fully reconcile the user's
  // polizy tuples:
  //   1. disallowAllMatching — wipes stale tuples that the IdP has revoked
  //   2. bootstrapRoleTuples — re-seeds from the fresh JWT role claims
  //
  // This ensures revoked IdP roles are reflected in authz within one request
  // of the user presenting a new token, bounded by the JWT TTL.
  const externalUserRoleFingerprints = new Map<string, string>();

  // Resolve the real user from the session cookie / JWT only. Shared by the
  // middleware below and by `resolveUser` in the return value, so both see the
  // same reconciled permissions.
  const resolveSiteUser = async (req: Request) => {
    const user = await authMiddleware.resolveUser(req);

    // Reconcile polizy tuples for external-jwt users when their role set changes.
    // We compare a deterministic fingerprint of the JWT's roles claim against the
    // last-seen fingerprint. A mismatch means roles were granted or revoked in the
    // IdP — wipe and re-seed so authz reflects the authoritative JWT state.
    if (user && mountAuthz && mountAdapter && mode === "external-jwt") {
      const roleFingerprint = [...user.roles].sort().join(",");
      if (externalUserRoleFingerprints.get(user.id) !== roleFingerprint) {
        externalUserRoleFingerprints.set(user.id, roleFingerprint);
        // Revoke all existing group-membership tuples for this user, then
        // re-seed from the current JWT claims. Awaited so the user has the
        // correct permissions on this very request.
        await mountAuthz.disallowAllMatching({
          who: { type: "user", id: user.id },
        }).catch(() => {});
        await bootstrapRoleTuples(mountAuthz, mountAdapter, [user]).catch(
          () => {},
        );
      }
    }
    return user;
  };

  app.use(async (fc) => {
    // A WebSocket upgrade must keep its original Request: Deno.upgradeWebSocket()
    // on a rebuilt one answers 101 but never takes over the connection. With no
    // way to strip a header from it, one that brings its own is refused.
    if (isWebSocketUpgrade(fc.req)) {
      if (fc.req.headers.has(USER_HEADER)) return new Response("Bad Request", { status: 400 });
      const user = await resolveSiteUser(fc.req);
      setUpgradeUser(fc.req, user);
      setSiteUser(fc, user);
      return fc.next();
    }

    // Build a clean header set with any externally-supplied header removed.
    const cleanHeaders = new Headers(fc.req.headers);
    cleanHeaders.delete(USER_HEADER);
    const cleanReq = new Request(fc.req, { headers: cleanHeaders });
    copySocketAddr(fc.req, cleanReq);

    const user = await resolveSiteUser(cleanReq);

    // Re-inject the resolved user so downstream handlers can call getUser(req).
    if (user) {
      cleanHeaders.set(USER_HEADER, JSON.stringify(user));
    }
    // Replace the request on the context so all downstream handlers see the
    // sanitised + enriched version. Built from `cleanReq`, not `fc.req` again —
    // a Request's body can only be used as the source for a `new Request()`
    // once; reconstructing a second time from the original `fc.req` (which
    // `cleanReq` above already consumed as its source) throws "Input
    // request's body is unusable" for any request with a body, breaking
    // every POST route under /auth/* (including /auth/magic/send).
    const nextReq = new Request(cleanReq, { headers: cleanHeaders });
    copySocketAddr(fc.req, nextReq);
    (fc as any).req = nextReq;

    setSiteUser(fc, user);
    return fc.next();
  });

  // ── Register auth routes ────────────────────────────────────────────────────

  // GET /auth/login
  // Fresh's ctx.render takes no status; wrap it so a themed page can answer 429.
  const renderJsxFor =
    (fc: { render: (vnode: never) => Response | Promise<Response> }): RenderJsx =>
    async (jsx: unknown, status = 200) => {
      const res = await fc.render(jsx as never);
      return status === 200 ? res : new Response(res.body, { status, headers: res.headers });
    };

  app.get("/auth/login", (fc) => {
    const siteUser = getSiteUser(fc);
    return routes.login(fc.req, siteUser, renderJsxFor(fc));
  });

  // POST /auth/login — password login (404 unless site.auth.providers.password.enabled)
  app.post("/auth/login", (fc) => routes.passwordLogin(fc.req, renderJsxFor(fc)));

  // GET /auth/logout
  app.get("/auth/logout", (fc) => routes.logout(fc.req));

  // GET /auth/me
  app.get("/auth/me", (fc) => {
    const siteUser = getSiteUser(fc);
    return routes.me(fc.req, siteUser);
  });

  // POST /auth/magic/send
  app.post("/auth/magic/send", (fc) => routes.magicSend(fc.req));

  // GET /auth/magic (token validation)
  app.get("/auth/magic", (fc) => routes.magicVerify(fc.req));

  // GET /auth/{provider} — initiate OAuth
  // GET /auth/{provider}/link — initiate OAuth to link this provider to the
  //   current session's account (authenticated only)
  // GET /auth/{provider}/callback — OAuth callback (shared by both flows above)
  // POST /auth/{provider}/unlink — remove a previously-linked (non-primary) provider
  // Fresh doesn't have wildcard sub-path matching cleanly, so register each configured provider
  for (const [providerName] of providers) {
    const pName = providerName; // capture for closure
    app.get(`/auth/${pName}`, (fc) => routes.oauthStart(fc.req, pName));
    app.get(`/auth/${pName}/link`, (fc) => {
      const siteUser = getSiteUser(fc);
      return routes.oauthLinkStart(fc.req, pName, siteUser);
    });
    app.get(
      `/auth/${pName}/callback`,
      (fc) => {
        const siteUser = getSiteUser(fc);
        return routes.oauthCallback(fc.req, pName, siteUser);
      },
    );
    app.post(`/auth/${pName}/unlink`, (fc) => {
      const siteUser = getSiteUser(fc);
      return routes.unlinkProvider(fc.req, pName, siteUser);
    });
  }

  // ── POST /auth/webhook — IdP user-lifecycle events ─────────────────────────
  // Only active in external-jwt + authzStore:local mode when webhook is configured.
  // Handles user.deleted → revoke authz tuples. Role changes are handled per-request
  // by fingerprint reconciliation and do not require a webhook.
  const webhookCfg = authConfig?.webhook;
  if (webhookCfg && mountAuthz && mode === "external-jwt") {
    const whSecret = expandEnv(webhookCfg.secret);
    if (whSecret.trim().length < 16) {
      // The webhook HMAC is the only thing protecting user.deleted events (which
      // revoke authz tuples). expandEnv() returns "" for an unset $ENV_VAR, so an
      // empty/short secret would let anyone forge events. Fail fast rather than
      // silently verifying against an empty secret.
      throw new Error(
        "[dune/auth] Webhook is configured but its secret is empty or too short " +
          `(resolved from "${webhookCfg.secret}"). Set a cryptographically random ` +
          "secret of at least 16 characters (e.g. via an environment variable) " +
          "before enabling the auth webhook.",
      );
    }
    const whConfig = {
      provider: webhookCfg.provider,
      secret: whSecret,
      signatureHeader: webhookCfg.signature_header,
    };
    const whAuthz = mountAuthz;

    app.post("/auth/webhook", (fc) =>
      handleWebhook(fc.req, {
        config: whConfig,
        authz: whAuthz,
      }));

    logger.info("auth.webhook.mounted", {
      route: "POST /auth/webhook",
      provider: webhookCfg.provider,
    });
  }

  return {
    resolveUser: resolveSiteUser,
    authz: mountAuthz,
  };
}

function expandEnv(value: string): string {
  if (typeof value === "string" && value.startsWith("$")) {
    return Deno.env.get(value.slice(1)) ?? "";
  }
  return value;
}

// ── Config types ────────────────────────────────────────────────────────────
//
// Previously duplicated SiteConfig["auth"]'s shape here by hand ("avoid
// circular import with config/types.ts") — but importing the real type
// directly (not through the config/types.ts barrel, which is what actually
// had the cycle) works fine, per `deno check`, and removes a copy that had
// already drifted once: this file's authzStore was correctly typed while
// the canonical SiteConfig.auth didn't have the field at all until
// decisions/dec-identity-unification.md's Phase 2. One type, not two.
