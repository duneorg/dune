/**
 * Site-level configuration types.
 */

import type { WorkflowStage, WorkflowTransition } from "../workflow/types.ts";
import type { FormsConfig } from "./forms-config.ts";

/**
 * A per-route HTTP cache rule.
 * See src/cache/policy.ts for resolution logic.
 */
export interface HttpCacheRule {
  pattern: string;
  max_age?: number;
  stale_while_revalidate?: number;
  no_store?: boolean;
}

/** Site-level configuration (content, identity, metadata) */
export interface SiteConfig {
  title: string;
  description: string;
  url: string;
  /**
   * Path prefix this site is served under (e.g. "/papermod"), when running
   * behind `MultisiteManager`'s `path_prefix` routing mode. Injected at
   * bootstrap time from `sites.yaml`'s `path_prefix` — never authored in
   * `site.yaml` directly. Empty/undefined for hostname-routed or single-site
   * setups. Server-generated redirects and the built-in search page prepend
   * this; templates should prepend `site.url` (which already includes it)
   * rather than reading this field directly.
   */
  basePath?: string;
  author: {
    name: string;
    email?: string;
  };
  /** Folder slug or route that serves as homepage. Autodetected if omitted.
   * When omitted, the first ordered top-level folder (lowest numeric prefix) is used.
   * @example "home" | "efficiency" | "landing"
   */
  home?: string;
  metadata: Record<string, string>;
  /** Taxonomy types enabled for this site */
  taxonomies: string[];
  /** Route aliases: { "/old": "/new" } */
  routes: Record<string, string>;
  /** Redirects: { "/old": "/new" } (301 by default) */
  redirects: Record<string, string>;
  /**
   * Additional origins allowed to make cross-origin API requests.
   * The origin derived from `site.url` is always allowed.
   * Add extra origins here for headless/decoupled frontends on different domains.
   * @example ["https://app.example.com", "https://staging.example.com"]
   */
  cors_origins?: string[];
  /**
   * RSS / Atom feed generation settings.
   * Feeds are served at /feed.xml (RSS 2.0) and /atom.xml (Atom 1.0).
   */
  feed?: {
    /** Whether to generate feeds (default: true) */
    enabled?: boolean;
    /** Number of items per feed, newest-first (default: 20) */
    items?: number;
    /**
     * Item body content mode:
     *   "summary" — auto-generated excerpt (default, faster, smaller payload)
     *   "full"    — fully rendered HTML content
     */
    content?: "summary" | "full";
  };
  /**
   * HTTP response caching settings for served content.
   * Controls Cache-Control headers on rendered HTML pages.
   */
  http_cache?: {
    /**
     * Default max-age for rendered HTML pages in seconds.
     * 0 = browsers must revalidate; CDNs may still serve stale with SWR.
     * Default: 0
     */
    default_max_age?: number;
    /**
     * Default stale-while-revalidate in seconds (CDN / shared-cache only).
     * Default: 60
     */
    default_swr?: number;
    /**
     * Per-route overrides — first matching rule wins (longest prefix).
     * @example
     * rules:
     *   - pattern: "/blog"
     *     max_age: 300
     *     stale_while_revalidate: 3600
     *   - pattern: "/admin"
     *     no_store: true
     */
    rules?: HttpCacheRule[];
  };
  /**
   * Content workflow configuration.
   * Define custom stages and transitions for your editorial process.
   * If omitted, the default 4-stage workflow (draft → in_review → published → archived) is used.
   *
   * @example
   * ```yaml
   * workflow:
   *   stages:
   *     - id: draft
   *       label: Draft
   *       color: amber
   *     - id: legal_review
   *       label: Legal Review
   *       color: orange
   *     - id: published
   *       label: Published
   *       color: green
   *       publish: true
   *   transitions:
   *     - from: draft
   *       to: legal_review
   *       label: Submit for Legal Review
   *       roles: [author, editor]
   *     - from: legal_review
   *       to: published
   *       label: Approve & Publish
   *       roles: [admin]
   *     - from: published
   *       to: draft
   *       label: Unpublish
   *       roles: [admin]
   * ```
   */
  workflow?: {
    stages: WorkflowStage[];
    transitions: WorkflowTransition[];
  };
  /**
   * XML sitemap generation settings.
   * The sitemap is served at /sitemap.xml.
   */
  sitemap?: {
    /**
     * Route prefixes or exact paths to exclude from the sitemap.
     * Prefix match — any route that equals or starts with a pattern is excluded.
     * @example ["/private", "/members"]
     */
    exclude?: string[];
    /**
     * Per-route changefreq overrides. Longest matching prefix wins.
     * Overrides the depth-based default (depth 0 → daily, 1 → weekly, 2+ → monthly).
     * @example { "/": "hourly", "/blog": "daily" }
     */
    changefreq?: Record<
      string,
      "always" | "hourly" | "daily" | "weekly" | "monthly" | "yearly" | "never"
    >;
  };
  /**
   * CDN cache invalidation configuration.
   * After each content rebuild, Dune purges affected routes from the CDN edge
   * cache so visitors see updated content without waiting for TTL expiry.
   *
   * Provider IDs and keys (not `base_url` or `purge_url`) may be `"$VAR"`
   * environment references.
   *
   * @example Cloudflare (`config/site.yaml`)
   * ```yaml
   * cdn:
   *   provider: cloudflare
   *   base_url: https://example.com
   *   cloudflare:
   *     zoneId: "$CF_ZONE_ID"
   *     apiToken: "$CF_API_TOKEN"
   * ```
   *
   * @example BunnyCDN
   * ```yaml
   * cdn:
   *   provider: bunny
   *   base_url: https://example.com
   *   bunny:
   *     apiKey: "$BUNNY_API_KEY"
   * ```
   */
  cdn?: {
    /** CDN provider to use for cache invalidation. */
    provider?: "cloudflare" | "fastly" | "bunny" | "custom";
    /**
     * Which addresses to purge after a rebuild. `all` (default) purges every
     * public address, which is a lot of provider calls on a large site.
     * `changed` purges only what shows a page whose text changed (the page,
     * the pages above it in its folder tree, the home page) when nothing else
     * did; any other change (a page added, removed or moved, new frontmatter)
     * still purges everything. A page elsewhere that lists or embeds that
     * text, such as a "latest posts" block in a layout, stays cached until its
     * own cache lifetime ends.
     */
    purge?: "all" | "changed";
    /**
     * Base URL of the site as seen by the CDN.
     * Used to build absolute purge URLs from site-relative routes.
     * @example "https://example.com"
     */
    base_url?: string;
    cloudflare?: { zoneId: string; apiToken: string };
    fastly?: { serviceId: string; apiKey: string };
    bunny?: { apiKey: string; pullZoneId?: string };
    /**
     * Custom provider: receives POST with body { urls: string[] }.
     * api_token is sent as Authorization: Bearer {api_token} when present.
     */
    custom?: { purge_url: string; api_token?: string };
  };
  /**
   * Trust raw HTML in authored content.
   *
   * When `false` (default), HTML inside markdown bodies and page-builder
   * richtext fields is sanitized — script tags, event handlers, and
   * `javascript:` URLs are stripped. This prevents stored XSS from
   * lower-privilege editors (or migrated third-party content).
   *
   * Set to `true` only when every author is fully trusted AND the site does
   * not import content from external sources (WordPress WXR, Grav, etc.).
   */
  trusted_html?: boolean;
  /**
   * Public site authentication configuration.
   * Enables visitor logins via OAuth, magic links, or external JWT.
   * Completely separate from the admin auth subsystem.
   *
   * @example GitHub OAuth
   * ```yaml
   * site:
   *   auth:
   *     providers:
   *       github:
   *         client_id: "$GITHUB_CLIENT_ID"
   *         client_secret: "$GITHUB_CLIENT_SECRET"
   * ```
   *
   * @example External JWT (Clerk, Auth0, etc.)
   * ```yaml
   * site:
   *   auth:
   *     mode: external-jwt
   *     jwt:
   *       jwksUrl: "https://your-tenant.clerk.accounts.dev/.well-known/jwks.json"
   * ```
   */
  auth?: {
    /**
     * Authentication mode.
     * "dune" — built-in OAuth and/or magic link (default).
     * "external-jwt" — validate Bearer JWT tokens from an external provider.
     */
    mode?: "dune" | "external-jwt";
    /**
     * Site-wide default for page gating: the `roles:` value applied to every
     * page that neither declares `roles:` nor inherits one from an ancestor.
     * Same values as page frontmatter (`any` = any logged-in user, a role
     * name, a list). A page or section opts out with `roles: public`.
     * `/auth/*` and theme assets are never gated. Unset = pages are public
     * unless they say otherwise.
     *
     * @example Whole site behind login, one public page
     * ```yaml
     * site:
     *   auth:
     *     default_roles: any
     * ```
     */
    default_roles?: unknown;
    /**
     * Where visitors who must sign in are sent (page gate, gated media,
     * `GET /auth/login`), for a site that serves its own login or join page.
     * A local absolute path such as `/join`; default `/auth/login`. The site
     * provides the page; it posts to `/auth/login` (password), `/auth/magic/*`
     * and the OAuth routes, which stay mounted. Failures redirect back here
     * with `?error=`. The page at this path is never gated by `default_roles`.
     */
    login_path?: string;
    /** OAuth provider credentials. `client_id` and `client_secret` support "$ENV_VAR" expansion. */
    providers?: {
      github?: { client_id: string; client_secret: string };
      google?: { client_id: string; client_secret: string };
      discord?: { client_id: string; client_secret: string };
      magic_link?: { enabled: boolean };
      /**
       * Password login for `provider: "local"` accounts (`POST /auth/login`
       * with `identifier`, `password`, optional `next`). Off by default.
       * Needs persistent user records (`user_store` is not `session`).
       * Accounts come from `dune users:create` or an admin; there is no
       * self-service sign-up or password reset through this.
       */
      password?: { enabled?: boolean };
    };
    /** JWT verification options — used when mode is "external-jwt". */
    jwt?: {
      /** HMAC-SHA256 shared secret for HS256 tokens. */
      secret?: string;
      /** JWKS endpoint URL for RS256 tokens (Clerk, Auth0, etc.). */
      jwks_url?: string;
      /** JWT claim containing the user ID. Default: "sub". */
      user_id_claim?: string;
      /** JWT claim containing the user email. Default: "email". */
      email_claim?: string;
      /** JWT claim containing role(s) (string or string[]). Default: "roles". */
      roles_claim?: string;
      /**
       * Expected `iss` claim. Required in external-jwt mode: without it,
       * any token signed by the same IdP (e.g. another tenant on a shared
       * JWKS endpoint) is accepted. Startup fails if this is missing.
       */
      issuer?: string;
      /**
       * Expected `aud` claim. Required in external-jwt mode. The token's
       * audience (string or string[]) must contain this value, preventing
       * tokens minted for a different app that shares the IdP's signing
       * keys from being accepted. Startup fails if this is missing.
       */
      audience?: string;
      /**
       * Pin the accepted signing algorithm ("HS256" or "RS256"). When set, a
       * token whose header alg differs is rejected — defense-in-depth against
       * algorithm-substitution attacks.
       */
      algorithm?: "HS256" | "RS256";
    };
    /**
     * Session lifetime in seconds. Default: 2592000 (30 days).
     * Not used in external-jwt mode (sessions are stateless).
     */
    session_lifetime?: number;
    /**
     * User store backend.
     *   "local"   — flat-file records in data/users/ (default)
     *   "session" — no server-side records; identity synthesised from OAuth/magic-link
     *               claims and embedded in the session cookie. Roles assigned after
     *               login (e.g. via payment) are not reflected until the user logs
     *               out and back in. A database-backed store is planned.
     */
    user_store?: "local" | "session" | "db";
    /**
     * Polizy authz tuple store for *public*-auth permission checks (content
     * gating via `roles:` frontmatter, `authz.check()` calls against
     * site users). Independent of `admin.authzStore`, which gates the
     * admin panel's own permission checks.
     *
     *   "local" — flat-file tuples in `data/permissions/` (default in
     *             `mode: "dune"`; must be set explicitly in
     *             `mode: "external-jwt"` — see below)
     *   "db"    — tuples in a database table
     *
     * In `mode: "dune"`, defaults to `"local"` — a site gets working authz
     * with zero extra config. In `mode: "external-jwt"`, there is no
     * default: an external JWT provider owns roles in that topology, and
     * Dune must not silently create a local tuple store that would never
     * be consulted unless a site explicitly opts in.
     *
     * This setting only ever affected public/site-user authz — it never
     * gated whether the *admin panel's* own authz instance gets created,
     * even though an earlier version of the runtime accidentally read it
     * for that too. See `admin.authzStore`.
     */
    authz_store?: "local" | "db";
    /**
     * IdP webhook configuration — enables POST /auth/webhook for receiving
     * user lifecycle events from the external identity provider.
     *
     * Only active in external-jwt + authzStore:local mode.
     * Handles user.deleted events: revokes all authz tuples for the deleted user.
     * Role-change events are handled automatically by per-request fingerprint
     * reconciliation and do not require a webhook.
     *
     * @example
     * ```yaml
     * auth:
     *   mode: external-jwt
     *   authz_store: local
     *   webhook:
     *     provider: clerk
     *     secret: "$DUNE_CLERK_WEBHOOK_SECRET"
     * ```
     */
    webhook?: {
      /** Provider type — determines signature verification format. */
      provider: "clerk" | "auth0" | "generic";
      /** Shared HMAC secret. Use "$ENV_VAR" to read from an environment variable. */
      secret: string;
      /**
       * Custom signature header name for "generic" provider.
       * Default: "x-dune-signature".
       */
      signature_header?: string;
    };
  };
  /**
   * Transactional email configuration.
   * Enables the `email.send()` API for plugins, route handlers, and TSX pages.
   * Distinct from `admin.notifications.email` which is used for form submission
   * notifications only.
   *
   * When omitted, the console provider is used (emails are logged to stdout).
   *
   * @example Resend
   * ```yaml
   * site:
   *   email:
   *     provider: resend
   *     from: hello@example.com
   *     resend:
   *       apiKey: "$RESEND_API_KEY"
   * ```
   *
   * @example SMTP
   * ```yaml
   * site:
   *   email:
   *     provider: smtp
   *     from: hello@example.com
   *     smtp:
   *       host: smtp.example.com
   *       port: 587
   *       secure: false
   *       user: "$SMTP_USER"
   *       pass: "$SMTP_PASS"
   * ```
   */
  email?: {
    /**
     * Email delivery provider.
     * Defaults to "console" (logs to stdout — suitable for local development).
     */
    provider?: "smtp" | "resend" | "postmark" | "sendgrid" | "console";
    /**
     * Default from address for all outgoing emails.
     * @example "hello@example.com"
     */
    from?: string;
    smtp?: {
      host: string;
      port: number;
      /** true = implicit TLS on port 465; false = STARTTLS on port 587 */
      secure: boolean;
      user: string;
      /** Supports "$ENV_VAR" expansion */
      pass: string;
    };
    /** `apiKey` supports "$ENV_VAR" expansion (all three providers). */
    resend?: { apiKey: string };
    postmark?: { apiKey: string };
    sendgrid?: { apiKey: string };
  };
  /**
   * Public form behaviour: spam trap and what happens after a submission.
   * The forms themselves are defined in `forms/*.yaml`. Needs no admin plugin.
   *
   * @example
   * ```yaml
   * forms:
   *   honeypot: _hp
   *   notifications:
   *     email:
   *       to: hello@example.com
   *     webhook:
   *       url: https://hooks.example.com/dune
   *       secret: "$FORM_WEBHOOK_SECRET"
   * ```
   */
  forms?: FormsConfig;
  /**
   * Public file upload configuration.
   * Controls the `POST /api/upload` endpoint available to anonymous (or
   * authenticated) site visitors, separate from the admin media upload.
   *
   * @example
   * ```yaml
   * uploads:
   *   max_size_mb: 5
   *   allowed_types: ["image/jpeg", "image/png", "image/webp", "application/pdf"]
   *   require_auth: false
   * ```
   */
  uploads?: {
    /**
     * Maximum upload size in megabytes.
     * Requests with a declared Content-Length above this limit are rejected
     * with HTTP 413 before the body is buffered. Default: 10.
     */
    max_size_mb?: number;
    /**
     * MIME types permitted for upload.
     * Defaults to common images (JPEG, PNG, WebP, GIF, AVIF) plus PDF.
     * The server derives the MIME type from the file extension — the
     * client-supplied type is never trusted.
     */
    allowed_types?: string[];
    /**
     * Require a logged-in site user to upload.
     * When `true`, requests without a valid session token are rejected
     * with HTTP 401. Default: false (anonymous upload permitted).
     */
    require_auth?: boolean;
  };
  /**
   * Background jobs — explicit list of job files to load.
   *
   * Each entry is a path relative to the project root, e.g.:
   *   - ./jobs/weekly-digest.ts
   *   - ./jobs/sitemap-rebuild.ts
   *
   * Only the files listed here are imported and scheduled. Unlisted files in
   * the `jobs/` directory are ignored, preventing arbitrary code execution if
   * an attacker can write files into that directory.
   *
   * When this key is absent no job runs (a startup warning is logged if
   * `jobs/` holds .ts files, which are not discovered automatically).
   * Set `jobs: []` to disable all background jobs with no warning.
   *
   * @example
   * ```yaml
   * site:
   *   jobs:
   *     - ./jobs/weekly-digest.ts
   *     - ./jobs/sitemap-rebuild.ts
   * ```
   */
  jobs?: string[];

  /**
   * Payment provider configuration.
   * When present, Dune registers three payment routes:
   *   POST /payments/checkout/:productId
   *   POST /payments/webhook
   *   GET  /payments/portal
   *
   * Only "stripe" is supported as a provider in this release.
   * Secret values support "$ENV_VAR" expansion.
   *
   * @example
   * ```yaml
   * site:
   *   payments:
   *     provider: stripe
   *     secret_key: "$STRIPE_SECRET_KEY"
   *     webhook_secret: "$STRIPE_WEBHOOK_SECRET"
   *     products:
   *       - id: membership
   *         name: Monthly Membership
   *         price_id: price_xxx
   *         role: member
   *         mode: subscription
   * ```
   */
  payments?: {
    /**
     * Payment provider name.
     * Only "stripe" is supported in this release.
     */
    provider?: "stripe";
    /**
     * Provider secret key. Supports "$ENV_VAR" expansion.
     * For Stripe: sk_live_xxx or sk_test_xxx.
     */
    secret_key?: string;
    /**
     * Webhook signing secret. Supports "$ENV_VAR" expansion.
     * For Stripe: whsec_xxx from the Stripe dashboard.
     */
    webhook_secret?: string;
    /**
     * Products available for purchase.
     * Each product maps to a provider-side price and an optional Dune role.
     */
    products?: Array<{
      /** Site-defined product identifier, used in the checkout URL. */
      id: string;
      /** Human-readable product name. */
      name: string;
      /** Provider price ID (e.g. Stripe price_xxx). */
      price_id: string;
      /**
       * Role to assign to the user upon successful payment.
       * Must match a role string used in content gating rules.
       */
      role?: string;
      /**
       * Checkout mode: "subscription" (recurring) or "payment" (one-time).
       * Defaults to "subscription".
       */
      mode?: "subscription" | "payment";
    }>;
  };
}
