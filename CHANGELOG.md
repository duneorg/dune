# Changelog

All notable changes to Dune CMS are documented here. This project follows
[Semantic Versioning](https://semver.org). Before v1.0.0, Minor is reserved for
releases that break something (contract or an existing site) — additions, fixes,
and refactors are Patch. Stable API guarantees, and the post-1.0 Minor/Patch
split, begin at v1.0.0 — see [VERSIONING.md](VERSIONING.md) for exactly what
"breaking" means and what doesn't count.

---

## [Unreleased]

## [0.37.5] — 2026-12-05

### Upgrading from 0.37.4

Check these before upgrading an existing site.

- **Companion release:** `@dune/plugin-inline-edit` 3.3.0 adds the buttons that use `runtime.authoring` (add a page, attach a file, publish) and requires this core. Core 0.37.5 pins `@dune/plugin-api` 2.2.0, whose `MIN_CORE_VERSION` is `0.37.5`; a plugin pinned to 2.2.0 is skipped on an older core. Refresh plugin versions with `dune plugin:update`.
- **No change for existing sites.** Nothing is added to the editing bar until a plugin that uses `runtime.authoring` is installed. `system.content.max_upload_mb` (default 25) only limits files added through it.
- **Sites with their own add-page or attachment plugin** can switch to `runtime.authoring` to get the permission, ownership, naming and rebuild rules in one place; nothing forces it.

### Added

- **`PluginRuntime.authoring`: add pages and files on behalf of an editor (#228).** `createPage`, `setPublished`, `addMedia`, `removeMedia` and `run` take the result of `runtime.resolveEditor()` and apply the permission (`pages.create`, `pages.update`, `media.upload`, `media.delete`), the author rule (an author changes only pages they created), the file types the site serves, a size limit (`system.content.max_upload_mb`, default 25), unique names, the page hooks with the editor as actor, and the rebuild. New pages are drafts unless `published: true`. Writes run one after another. `@dune/plugin-api` 2.2.0 carries the types and `AuthoringError`; core pins it.
- **`dune doctor` warns when `.claude/skills` is older than the installed core.** A site that installed the agent skills once and upgraded since has agents writing against an old API. The warning lists the stale files and points to `dune update:skills`; sites that never installed skills are not flagged. The plugin-authoring skill gains a `runtime.authoring` section.

## [0.37.4] — 2026-12-03

### Upgrading from 0.37.3

Check these before upgrading an existing site.

- **Companion releases:** `@dune/plugin-admin` 5.0.2 and `@dune/plugin-inline-edit` 3.2.1 carry the new-page and image fixes. `@dune/plugin-meilisearch` 1.5.0 and `@dune/plugin-orama` 1.2.0 add incremental search updates; older engine releases keep working and are rebuilt in full. Refresh plugin versions with `dune plugin:update`.
- **Search results can lag a save by about a second.** Set `system.search.refresh_delay_ms: 0` for the old behaviour (a refresh after every change).
- **A rebuild reads only the changed content files.** Set `system.content.incremental_index: false` to read every file on every rebuild, as before.
- **`cdn.purge`** stays `all` unless you set `changed`.

### Added

- **Search engines can be updated instead of rebuilt (#226).** After a content change the search refresh compares the page index and the plugin-injected records with what the engines last got, and calls `update()` with only what differs on an engine that has it (`SearchEngine.update`, `@dune/plugin-api` 2.1.0). The built-in engine does; `@dune/plugin-meilisearch` 1.5.0 and `@dune/plugin-orama` 1.2.0 do too. An engine without `update()`, one that is failing, or one whose `update()` throws gets a full rebuild as before, and a refresh with nothing changed does nothing. Core now pins `@dune/plugin-api` 2.1.0.
- **`cdn.purge: changed` purges only what shows an edited text (#222).** After a rebuild, Dune purges every public address by default (`all`, unchanged), which is one provider call per 30 pages. With `changed`, a rebuild that only changed the text of existing pages purges those pages, the pages that stand for the folders above them and the home page (not the flat files beside them); any other change (a page added, removed or moved, or new frontmatter) still purges everything. A page elsewhere that lists or embeds that text, such as a "latest posts" block in a layout, stays cached until its own cache lifetime ends.

### Changed

- **A rebuild reads only the content files that changed (#222).** `engine.rebuild()` (after an inline or admin save, a webhook, a watched change) used to read and parse every page; it now reuses the entry of every file whose modification time is unchanged, which roughly halves a rebuild on a large site (about 490 ms to 280 ms for 4500 pages). Everything is read again when the theme's templates, the languages, the facet fields or the blueprints changed, and a file modified within two seconds of the previous build is read again too. A storage that reports no modification time (the memory adapter, some file systems) is always read in full. `system.content.incremental_index: false` goes back to reading every file each time.
- **The search index refreshes after a pause in content changes, not after every one (#222).** A refresh re-reads every page and ran alongside the next save's rebuild, which roughly doubled its time on a large site. It now waits `system.search.refresh_delay_ms` (default 1000) after the last change, and at most five times that during continuous editing, so search results can lag a save by about a second. Set it to `0` for the old behaviour.

### Fixed

- **A page saved by inline editing is served with its new content under `dune serve` (#217).** The editor wrote the file, but the engine kept the page it had already loaded until something else rebuilt, so a reload showed the old text. Core now rebuilds the index after a successful write through `/api/inline-edit/*`, before it answers; an editing plugin does not need to.
- **A burst of saves costs at most two index rebuilds.** A rebuild requested while another is already waiting its turn now shares it, instead of queuing one per request. Inline editing saves after every pause in typing, and each save now rebuilds (#217), so concurrent editors on a large site no longer pile rebuilds up.
- **`/sitemap.xml`, `/feed.xml` and `/atom.xml` follow rebuilds in production (#218).** They were built once at startup, so a newly published page was missing from them until a restart. A rebuild now discards them and the next request builds them again.
- **Themes loaded from files find `@dune/theme-api` (#220).** A theme unpacked into `themes/` or used from a local path resolves its imports through the site's `deno.json`, and new sites did not map the package, so templates importing its helpers failed to load. `dune new` now writes the entry, `dune upgrade` (on a site with a theme, or a multisite install with one themed site) and `dune theme:install` with a local path add it when missing, and the load warning, now also given for layouts, says which line to add. `dune upgrade` run by an older core does not add it.
- **`dune lockfile:sync` completes a lockfile that a running server half-wrote (#212).** A server started on a new plugin version before syncing records only the dependencies of the modules it loaded, so the plugin's browser code (`clientEntries`, e.g. the inline editor) couldn't be bundled, and `sync` refused to write because the longer dependency list looked like a changed pin. `sync` now adds the missing references to an entry whose integrity is unchanged, including rewriting a bare reference to the one version already locked, and `lockfile:check` lists them as missing. Run `dune lockfile:sync` after upgrading a plugin, then restart.
- **No more false "deno.lock may be incomplete" at startup (#213).** `dune serve`, `dev` and `doctor` reported it on a complete lockfile: unscoped `npm:` imports such as `npm:preact@^10` never matched their lock entry, and an import nothing uses could not be cleared by `lockfile:sync`.

## [0.37.3] — 2026-11-30

### Upgrading from 0.37.2

Check these before upgrading an existing site.

- **Upgrade together:** `@dune/core` 0.37.3, `@dune/plugin-admin` 5.0.1 and `@dune/plugin-inline-edit` 3.2.0. Older plugin releases don't apply the new content rules. Refresh plugin versions with `dune plugin:update`.
- **Who may edit MDX and unsanitized pages:** creating or editing an `.mdx` page, or a page with `trusted_html: true`, now needs the admin role. `system.content.allow_mdx_format` and `system.content.allow_trusted_html` widen this; list only roles you trust with server access.
- **Script frontmatter is no longer supported.** A file starting `---js` or `---javascript` no longer loads; convert its frontmatter to YAML.
- **Review existing content** if people other than admins could edit it: `.mdx` pages, and pages that set `trusted_html`.
- The admin's `dev/apply` route now needs the admin-only `config.update` permission.

### Security

- **What editors and authors can put into content is restricted.** Pages whose source runs on the server (MDX, like TSX) and pages served without HTML sanitizing are gated by role, frontmatter is read as data only, live-editing connections apply the same rules, and the staged draft preview escapes page text.

### Fixed

- **The agent skills copied into new sites match 0.37.2.** `dune-jobs`, `dune-auth`, `dune-content` and `dune-plugin-authoring` still described job auto-discovery, no password login, a `draft:` field and `^` plugin ranges, among others. Run `dune update:skills` to refresh an existing site once you are on a release that has this.
- **CDN purging after a rebuild reaches the addresses visitors use (#210).** The home page is purged at `/`, multilingual pages under their language prefix (including `/{lang}/...` addresses that show the default-language page for want of a translation), and deleted, moved or unpublished pages at their old address. Multilingual sites send more URLs per rebuild than before. A `cdn.provider` without `cdn.base_url` now logs `cdn.purge.disabled` at startup.
- **A job interrupted mid-run runs again.** If the process died during a run, the persisted `running` state blocked every later run until the state file was deleted. It now expires one minute after the run's timeout. (#202)
- **`dune jobs:run` reports failures.** It printed "Done" and exited 0 when the handler threw, timed out or was skipped as already running. It now exits 1. New: `JobScheduler.runWithResult()` resolves with the outcome (`JobRunResult`); `run()` is unchanged.
- **`$VAR` works for OAuth credentials and email API keys (#201).** `site.auth.providers.{github,google,discord}.client_id` / `client_secret` and `site.email.{resend,postmark,sendgrid}.apiKey` were used literally, although documented as environment references. They now expand like the SMTP, payment and webhook secrets. An unset variable counts as a missing credential: the OAuth provider is not mounted (`auth.provider.misconfigured` is logged), and the email provider falls back to console. An OAuth provider block with an empty `client_secret` is now left out too.
- **CDN credentials expand `$VAR` (#206).** `cdn.cloudflare.zoneId` / `apiToken`, `cdn.fastly.serviceId` / `apiKey`, `cdn.bunny.apiKey` / `pullZoneId` and `cdn.custom.api_token` were documented as environment references but sent literally. An unset or empty variable counts as missing: a required value logs `cdn.provider.misconfigured` and no purges are sent; a custom provider's optional `api_token` is left off the request.
- **WebSockets open on multisite sites routed by `pathPrefix` (#207).** Stripping the prefix rebuilt the request, so `Deno.upgradeWebSocket()` answered 101 and never took over the connection. An upgrade now reaches the site as the original request, with the prefix removed from its `url`. A site with `auth:` also needs #200 fixed.
- **WebSockets work on sites with a login (#200).** With `auth:` configured, the site-user middleware replaced every request, so `Deno.upgradeWebSocket()` answered 101 but never took over the connection ("Invalid frame header" in browsers). The inline editor's live collaboration was lost, as was any socket opened by a TSX page handler. An upgrade request is now passed on as received. It therefore does not carry the internal `x-dune-user` header: read the user with `requireAuth()` (`@dune/core/auth/api-guard`) from the same core version. An upgrade that sends its own `x-dune-user` header is answered 400.

---

## [0.37.2] — 2026-11-30

### Upgrading from 0.37.1

Check these before upgrading an existing site.

**Files next to content** (`/content-media/`, page addresses and static builds)

- Media of unpublished pages is hidden from visitors, answering 404. This covers files in a `published: false` folder used to hold shared files, and the files of a modular section whose parent is unpublished. A signed-in editor who may view the draft still gets them (authors: pages they created).
- Only [media file types](https://getdune.org/docs/content/media) are served, on every route. List further extensions in `system.content.extra_media_types`; page sources, YAML, code, configuration and key files cannot be added.
- Newly listed types, `.txt` and office documents among them, are reachable at the page's address. Check what your content folders hold.
- A file that no page owns follows `site.auth.default_roles` on page addresses too.
- A symlink that leads outside the content directory is no longer served.
- A static build leaves out role-gated media, and media of unpublished pages unless drafts are being built.

**Scheduled jobs**

- A multisite install now runs jobs and scheduled publish / unpublish / archive actions. Overdue actions run shortly after the first start.
- `*/n` in day-of-month and month now counts from 1, and a weekday range may end on Sunday. See the entries under Fixed.

**Plugins and code**

- Code that implements or mocks `DuneEngine` must add `resolveMedia()`.
- A plugin pinning `@dune/plugin-api` 2.0.0 needs this release.

### Security

- **Files next to content follow their page.** Every route that serves or copies them now uses one set of file rules and one access check, covering publication state and role gates.

### Changed

- **Core and its plugin scaffolds pin `@dune/plugin-api` to an exact version, 2.0.0 (#183).** `plugin:create` and `generate:plugin` write the same version and set `requiresCore: MIN_CORE_VERSION`, which then has the value of the version the plugin was built against, not of whichever one gets installed.
- **`PLUGIN_API_VERSION` from `@dune/core/plugins` is `"2.0"`, the version of the package core is tested against, not `"0.7"` (#183).** Deprecated, removal in 1.0: use `requiresCore`.

### Added

- **More media types next to content (#185).** `doc docx xls xlsx ppt pptx odt ods odp rtf txt epub ics vcf m4a flac mov vtt srt` are now served like images and PDFs. `system.content.extra_media_types` lists further extensions, served as downloads (`application/octet-stream`); page sources, YAML, code, configuration and key files cannot be added. Check your content folders: a file of one of these types next to a page, a `notes.txt` for instance, is now reachable at the page's address.

- **Editors see unpublished pages on the site and can edit them inline (#178).** A signed-in editor (authors: their own pages) opens a draft at its normal address, with the editing bar; a page's own `collection:` includes the drafts they may see (`published: false`, so a theme can mark them). Draft responses are `private, no-store` and `noindex`; only GET and HEAD reach a draft. Visitors still get 404, and sitemap, feeds, search, navigation, taxonomy, APIs, the page cache and static builds are unchanged. A template that memoises its own page lists in module scope should note that an editor's request can now carry drafts. Response transforms learn `page.draft`. This includes an unpublished home page at `/` and `/<lang>/`, and an unpublished translation, which an editor who may see it gets instead of the default-language page that visitors are shown.
- **A plugin's routes can identify the editor (#176).** `runtime.resolveEditor(req)` answers for a plugin route what core already answers for the editing bar and inline editing: a site-login user or the `editor.session` user who holds `pages.update`, with `can()` for further permissions. Plugin public routes are registered before the site login, so until now they could recognise admin sessions only. Mutating requests that are not same-origin are refused (403).

### Fixed

- **Jobs run on runtimes with `Deno.cron()` (#189).** On Deno Deploy, or with `--unstable-cron`, starting the job scheduler threw: the call passed its arguments in the wrong order and used names `Deno.cron()` rejects. Schedules now mean the same as under the built-in scheduler (`1` is Monday, `0` is Sunday, day-of-month and weekday must both match), and sites with same-named jobs no longer collide under multisite. `Deno.cron()` evaluates schedules in UTC.
- **Multisite `dune serve` now runs each site's schedulers (#121).** Jobs in `site.jobs` and scheduled publish / unpublish / archive actions never ran on a multisite install. Before upgrading one, check what is pending: overdue scheduled actions run within a minute or so of the first start, and declared jobs begin running on their schedule.
- **`dune mcp`: a failed plugin load no longer disables page events for the rest of the session (#120).** The next page write loads the plugins again.

- **`LoginForm`'s magic-link form works (#179).** It posted to `/auth/magic`, which has no POST route, and the send route read only JSON. The form now posts to `/auth/magic/send`, which also accepts a same-origin form post and answers it with a page. `next` (the component's `redirectTo`) is carried into the emailed link. JSON requests are answered as before.
- **`dune ps` / `dune stop` find instances under a non-English locale (#174).** `ps` localises its start time (`Fr. 20 Nov. 00:05:31 2026` under `de_CH`), which the process-table parser rejected, so every server was invisible. The three `ps` calls that read start times now run with `LC_ALL=C`.
- **`dune ps` no longer reports every healthy server as NOT RESPONDING (#172).** The health probe was handed the array index as its timeout, so the first port was probed with 0 ms and always "failed". `dune stop --idle` trusted that verdict, so it would have stopped healthy servers too.
- **Links to a site's own `/auth/<page>` content are language-prefixed again (#170).** The #168 fix skipped every `/auth/` link in the rewriter, so on a translated page a link to your own `content/auth/handbook` stayed `/auth/handbook` and landed on the default language. The rewriter now skips only the routes core registers (login, logout, me, magic, webhook and the github/google/discord OAuth paths).
- **`/<lang>/auth/login` no longer 404s on a multilingual site (#168).** The auth routes exist only unprefixed, but a link to `/auth/login` on a translated page was rewritten to `/de/auth/login`. The link rewriter now leaves links to those routes alone, and a GET/HEAD to `/<supported-lang>/auth/login`, `/logout`, `/me` or `/magic` redirects (302, query kept) to the real route, for links already emitted and typed URLs. A site's own content under `/auth/...` still routes in every language.
- **Cron steps respect ranges and lists (#191).** `1-5/2` ignored its upper bound and ran on every odd value from 1, a list containing a step (`0,30/5`, `1-5/2,10`) was read as a single step, and a named range with a step (`MON-FRI/2`) never matched. Jobs using such schedules now run only at the times written.
- **Cron weekday ranges can end on Sunday (#193).** `5-7` skipped Sunday, and `MON-SUN` never matched at all. Such jobs now run on Sunday too.
- **`*/n` in day-of-month and month counts from 1, as in standard cron (#193). Check your job schedules.** `*/2` in day-of-month now runs on the 1st, 3rd, 5th instead of the 2nd, 4th, 6th, and `*/3` in month on Jan/Apr/Jul/Oct instead of Mar/Jun/Sep/Dec. To keep the old dates, write `2-31/2` or `3-12/3`.

## [0.37.1] — 2026-11-14

### Added

- **`DunePlugin.requiresCore`: a plugin can say which core it needs.** A plugin always sets it to `MIN_CORE_VERSION` from `@dune/plugin-api` (the number belongs to the contract version, not to the plugin); on an older core the loader skips the plugin and logs `plugins.load.core_too_old` ("admin needs @dune/core 0.38.0 or later, but this is 0.37.0") instead of letting it fail at runtime on something core does not provide. Absent or unreadable values never block a plugin.
- **Startup says when the admin panel is on but no admin user exists (#165).** Dune creates no default admin, so on a fresh site the panel loaded and nobody could log in, with nothing saying why; an account made with `dune users:create ... --password-prompt` but no `--role admin` logs in and then gets 403 on every admin page. Boot now logs `bootstrap.no_admin_user` with the command to run (`dune users:create you@example.com --role admin --password-prompt`, or `DUNE_ADMIN_EMAIL` / `DUNE_ADMIN_PASSWORD` for containers). It stays quiet when no admin plugin is loaded (a site may not want one), when an enabled admin exists, and when the config hands out admin-tier roles itself (`role_grants`, OAuth role claims).

### Fixed

- **`dune new`, `dune migrate:config` and the admin-plugin helper now list `plugin-admin@^5`.** 0.37.0 wrote `^4`, which does not match the 0.37-compatible admin (4.x pins core 0.36 and imports the subpaths 0.37 removed), so a new site loaded the old admin and failed. `scripts/headless-smoke.ts` and the tests use `^5` too.

## [0.37.0] — 2026-11-13

Pairs with `@dune/plugin-api` 1.2. The first-party plugins no longer import `@dune/core`: plugin-admin 5, plugin-inline-edit 3.1, plugin-meilisearch 1.4, plugin-orama 1.1 depend on `@dune/plugin-api` only, so from here a core release does not force a plugin release (`@dune/testing`, which boots core, keeps a core pin).

### Upgrading from 0.36

1. **Imports.** A plugin or site that imports one of the removed subpaths below stops loading; swap the import to `@dune/plugin-api` (almost always a type-only change). Upgrade the first-party plugins together with core: plugin-admin 5.0.0, plugin-inline-edit 3.1.0, plugin-meilisearch 1.4.0, plugin-orama 1.1.0 and `@dune/testing` 3.0.0. The versions that pin core 0.36 (for example plugin-admin 4.1.0) are not compatible with 0.37.
2. **Section gating is now inherited (#157).** If a page carries `roles:` and pages beneath it were deliberately public, they are now gated by that rule. Put `roles: public` on those pages or on the section to keep them open. Files in a gated page's folder are no longer served on `/content-media/*` to visitors who may not see the page.
3. **`roles: any`** now means any logged-in user, as documented, instead of a role literally named `any`. A site with a role of that name must rename it.

### Removed — BREAKING

The subpaths whose content moved into `@dune/plugin-api` are gone from the package exports, with no deprecated stand-in. Import from the package instead:

| Removed | Use instead |
|---|---|
| `@dune/core/hooks` (`DunePlugin`, `PluginApi`, `MountApi`, hook payloads) | `@dune/plugin-api` |
| `@dune/core/config` (config types, `Role`) | `@dune/plugin-api` (`DuneConfig`, `SiteConfig`, `Role`, ...) |
| `@dune/core/inline-edit` (`InlineEditManager`, ...) | `@dune/plugin-api` |
| `@dune/core/content/path-utils` | `@dune/plugin-api`: `parseContentFilename`, `dirPathToRoute`, `isMediaFile` |
| `@dune/core/content/page-loader` | `@dune/plugin-api`: `getMimeType` |
| `@dune/core/i18n` | `@dune/plugin-api`: `isRtl` |
| `@dune/core/auth/types` | `@dune/plugin-api`: `User`, `Session` |
| `@dune/core/auth/user-store-db` | set `auth.user_store: db` in `site.yaml`; core builds the store itself |
| `@dune/core/auth/authz-adapter-local`, `/auth/authz-adapter-db` | `AuthzService` from `@dune/plugin-api` (the adapters are internal) |

`@dune/core/plugin-api`, `/auth/passwords` and `/auth/authz-schema` stay: they hold core's implementation side (`createPluginServices`, `createCapabilityRegistry`, password hashing, the authz schema) that embedders and test harnesses build on. Plugins take the contract types from `@dune/plugin-api`.

`dune generate plugin` and `dune plugin:new` now write `jsr:@dune/plugin-api` type imports. A plugin that still imports a removed path stops loading on 0.37; swap the import (a type-only swap for almost all of them).

### Changed

- `@dune/plugin-api` range is `^1.2.0`. A conformance test runs the package's helpers against core's on the same inputs.


### Added

- **`auth.login_path`: a site can serve its own login page (#159).** Set `auth.login_path: /join` in `site.yaml` and
  every redirect that sends a visitor to sign in (the page gate, a logged-out visitor opening a gated file, a failed
  password login, the "Try again" link after a bad magic link) goes there, with `?next=` (and `?error=`) as before.
  `GET /auth/login` redirects to it, keeping the query, so there is one login page. `POST /auth/login`, the OAuth
  callbacks, magic-link verification and logout stay mounted under `/auth/*`; the custom page posts to them. The
  value must be a local absolute path (one leading `/`, no URL, no query); anything else fails config validation.
  A trailing slash is ignored (`/join/` is `/join`). The page served at `login_path`, and its translations (the other
  language files in the same folder), are never gated by `auth.default_roles` or an ancestor's `roles:` (their own
  `roles:` still applies), so a gated site cannot loop on its own login page. A login page that is a flat file
  (`01.join.md`) is exempt for its own route only. Default `/auth/login`, unchanged.
- **Page gating is inherited, and a site can gate everything by default (#157).** A page's `roles:` now
  applies to everything beneath it, so gating a section is one line on its top page, not one per page and
  language. `site.auth.default_roles` (same values as `roles:`, e.g. `any`) gates every page that neither
  declares nor inherits a rule. The first match wins: the page's own `roles:`, then the nearest ancestor's,
  then the site default. `roles: public` opts a page or a whole section out of an inherited or default gate.
  `/auth/*` and theme assets are never gated. A translated page takes the rule of its section from the same
  language, else from another language, and where the languages disagree a gate beats `public`. A malformed
  `roles:` value now counts as "not declared" (it inherits) instead of opening the page. `PageIndex.roles`
  and `gated` hold the effective rule, and `frontmatter.roles` on a loaded page does too; the page's own
  declaration is kept in the new `PageIndex.ownRoles`.

### Fixed

- **`roles: any` did nothing of the kind.** The docs describe it as "any logged-in user", but it was read as
  a role literally named `any`, so a signed-in visitor without that role got a 403. It now means any
  logged-in user (the same as `roles: []`). Only the string form changes: a site that has a role literally named
  `any` must rename it, and `roles: [any]` still means that literal role.
- **Files in a gated page's folder were served to anyone on `/content-media/*`.** The route-based media path
  (`/<page>/file.pdf`) already checked the owning page; the legacy `/content-media/<folder>/<file>` route did
  not. It now applies the owning page's rule (404 for a visitor who may not see the page, except that a logged-out visitor who opens the file directly in the
  browser is sent to the login page; `private, no-store` for gated files), including audio and images. A file with no owning page stays public, unless the site sets `auth.default_roles`, which then gates it too. (#157)

## [0.36.1] — 2026-11-12

### Fixed

- A running server now sees permission changes made by another process. The local authz adapter built its tuple index once at startup, so a user or role granted with `dune users:create`, `users:grant-role` or `authz:sign` while `dune serve` was running could log in but was refused ("forbidden") until the server restarted, and a `users:revoke-role` did not take effect until then either. The adapter now rescans `data/permissions/` at most once a second and applies added and removed tuple files. (#153)

### Added

- `SessionManager.listForUser(userId)` and `revokeOthers(userId, keepSessionId)`, backed by a new
  `SessionStore.listByUserId(userId)` on the local, Deno KV and Redis stores. They let an account page list a user's
  live sessions and end all but the current one (plugin-admin builds "Sign out other sessions" on this). Custom
  `SessionStore` implementations must add `listByUserId`. (#155)

## [0.36.0] — 2026-11-10

Dune 0.36 moves the admin out of core and freezes the plugin and theme contracts as two small
packages. It is a breaking release for sites that configure the admin, for plugins and for
themes that import from core. Sites that never touched those keys keep working after one command.

### Upgrading a site

1. Run `dune migrate:config` (`--dry-run` first). It renames camelCase keys to snake_case, lifts
   `runtime_dir`, `max_revisions` and `data_dir` to the top level of `system.yaml`, moves the
   `admin:` block and `machine_translation:` into the admin plugin's `config:` and lists the admin
   under `plugins:`. Anything it cannot move is reported and the command exits 1.
2. The admin is a plugin you list, not something core loads: `plugins:` in `site.yaml` needs
   `jsr:@dune/plugin-admin@^4`. A site without that entry has no admin. `admin.enabled` is gone.
3. A config file that still uses an old key is refused at load, with the new name, instead of the
   key being silently ignored. This includes `dune.config.ts`.
4. Check which role names your users, payment products and identity-provider claims carry.
   `admin`, `editor` and `author` grant editing (an `author` only on pages it created), live,
   including for `user_store: db` and `external-jwt`. A site that uses `editor` or `author` as a
   content tier should rename them, or map the groups with `system.role_grants` (`{}` turns the
   group-level grants off). `dune doctor --boot` lists where the config hands these roles out.

### For plugin authors

- The plugin contract is the `@dune/plugin-api` package (1.0.0); core type-tests against it.
- Extension points belong to the plugin that reads them and are typed `CapabilityKey<T>` tokens
  (`capabilityKey(name)`), not strings and not `declare module` augmentation. `list()` and
  `contribute()` refuse the string form with a `TypeError`.
- `/api/inline-edit/*` is gated by core; an inline-edit provider implements
  `InlineEditManager.handleRequest` and applies the ownership rule for authors. Page events carry
  an optional `actor`.
- `@dune/plugin-admin` 4.0.0, `@dune/testing` 2.0.0 and a new major of
  `@dune/plugin-inline-edit` are the matching releases.

### For theme authors

- `@dune/theme-api` (1.0.0) is the theme contract: the template types and the helpers.
  `@dune/core/theme-helpers` is removed. Published themes pin `@dune/core@^0.31`, resolve their own
  copy and keep working on a 0.36 site; a theme moves to `@dune/theme-api@^1` when it next releases.

### Behaviour you may notice

- `onRebuild` and `onThemeSwitch` now fire in a production server (they used to fire only where
  tests built the engine with hooks). CDN purge on rebuild, the metrics page count and the HTTP
  page-cache invalidation depend on them and start working. A plugin handler that throws is logged
  and no longer fails the rebuild or later rebuilds.
- After `engine.rebuild()` the taxonomy, collections and search follow the new page index without a
  restart; search refreshes in the background. `onSearchRecordsCollect` runs on every search
  rebuild, so a handler must return the current set each time.
- Sites on Meilisearch: because search now refreshes after every content save, a site on
  `@dune/plugin-meilisearch` 1.2.6 or older empties and refills its index in the background on each
  save, and a search in that window returns nothing. Update to a release newer than 1.2.6, which
  upserts instead.

### Removed — BREAKING

Everything that was marked deprecated is gone, so nothing deprecated is frozen
into 1.0. A config file that still uses a removed key refuses to load and says
where the setting lives now (see `dune migrate:config`, which reports these too).

- **`@dune/core/theme-helpers` is gone.** It was used only by themes; core, `@dune/plugin-admin`
  and sites did not import it. Every helper it had (`paginate`, `formatDate`, `getCanonicalUrl`,
  `getSearchUrl`, `sortPages`, `groupByYear`, `truncate`, `buildPageTitle`) is in `@dune/theme-api`,
  which has no dependency on core. Themes already published keep working on a 0.36 site: they pin
  `@dune/core@^0.31`, which resolves their own copy. A theme moves to `@dune/theme-api@^1` when it
  next releases. The content types stay in `@dune/core/content/types`.

- **The `admin.*` form settings.** `admin.honeypot` → `forms.honeypot` (site.yaml),
  `admin.notifications` → `forms.notifications` (site.yaml),
  `admin.incoming_webhooks` → `webhooks.incoming` (system.yaml), `admin.data_dir`
  → `data_dir` at the top level of system.yaml. Every CLI command and the
  runtime now resolve the data directory from `system.data_dir` through
  `resolveDataDir()` (`@dune/core/forms`); before, several commands
  (`users:create`, `users:grant-role`, `authz:sign`, the `migrate:*` user and
  auth migrations) read only `admin.data_dir` and ignored `system.data_dir`.
- **`admin.runtime_dir` and `admin.max_revisions`.** They are core settings, not
  the admin's: core's history engine, job state, search analytics and public
  sessions all use them. They are now `runtime_dir` and `max_revisions` at the
  top level of system.yaml (`system.runtime_dir`, `system.max_revisions`;
  defaults `.dune/admin` and 50, so existing state stays where it is). The old
  keys, in either spelling, refuse to load and say where the setting went.
  `resolveRuntimeDir()` and `resolveMaxRevisions()` (`@dune/core/forms`) are the
  one place that resolves them. A plugin reads the directory from
  `services.paths.runtimeDir`. `@dune/plugin-admin` 4.0.0 does the same.
- **The admin's settings are the admin plugin's config, not core's (#123, step 5).**
  `DuneConfig.admin`, `AdminConfig`, `AuthProviderConfig`, `WebhookEndpointConfig` and
  `WebhookContentEvent` are gone, along with the `admin` defaults, the `admin` property of the
  config JSON schema, and core's validation of `admin.path` and `admin.auth_provider`. A
  system.yaml `admin:` block is refused. `path`, `session_lifetime`, `max_upload_mb`,
  `git_commit`, `webhooks`, `auth_provider` and `audit` are now `config:` under the admin's
  entry in `plugins:` (site.yaml), read by the plugin as `config.plugins.admin`, which the
  plugin validates itself. `runtime_dir`, `max_revisions` and `data_dir` go to the top level of
  system.yaml. `dune migrate:config` does the whole move for the base system.yaml (an
  `admin:` block in an environment overlay, or one that still holds `honeypot`, `notifications`
  or `incoming_webhooks`, is left for you). The MCP server no longer reports `admin` settings
  and loses its `dune://site/audit` resource: core cannot know where the admin writes its log.
  `site.machine_translation` is the admin's too: it moves into the same `config:` as
  `machine_translation:` with `api_key` and `base_url` (they were `apiKey` and `baseUrl`), a
  `site.yaml` that still has it is refused, and `migrate:config` moves and renames it.
  `Role` is now `config/role.ts`; `WebhookNotificationConfig` lives with the forms config.
- **Core no longer loads the admin: it is a plugin you list (#123, step 4).** `bootstrap()`
  used to import `jsr:@dune/plugin-admin@*` itself unless `admin.enabled` was false; now the
  admin runs only when `config/site.yaml` lists it under `plugins:`
  (`- src: jsr:@dune/plugin-admin@^4`, which `dune new` writes and `dune migrate:config` adds).
  A site that lists nothing has no admin, no `editor.session`, no authz system (unless a plugin
  declares `authzActions`), and says so once at boot (`bootstrap.no_admin`). Gone with it:
  `admin.enabled` and `admin.authz_store` (both refused with a message; the authz store was
  always local), the `authProvider` bootstrap option (build the admin plugin yourself and pass
  it in `plugins`), `AdminAuthProvider`, `ADMIN_PLUGIN_SPECIFIER` / `ADMIN_MOUNT_SPECIFIER` /
  `MIN_ADMIN_MAJOR` and the admin version guard, and the admin special case in
  `lockfile-resolve-helper` (a listed admin is found like any plugin). The authz system is
  created when some plugin provides `editor.session` or declares `authzActions`. A plugin factory
  (a default export that is a function) now receives `(config, { root, dev })`. The two-core-copies
  check now runs for every plugin that exports `resolvedCoreSentinel`. `dune doctor` calls a
  plugin that provides `admin.prefix` without a working `editor.session` half installed. Multisite
  builds one island snapshot from the island specifiers of every site's loaded plugins, instead
  of importing the admin's. `dune migrate:config` deletes `admin.enabled` and adds the admin
  entry (run it once: it adds the admin to a site that has none listed).
- **Core no longer assumes the admin lives at `/admin` (#123, step 2).** Where the admin
  is mounted is the new `admin.prefix` capability slot (`{ prefix: "/admin" }`), provided by
  the admin plugin. Core reads it lazily for the things it must keep apart from content:
  the page cache and response transforms skip admin paths, `onRequest` cannot short-circuit
  them, plugin `publicRoutes` cannot shadow them, `dune build --hybrid` forwards them to the
  Worker, and `dune dev` / `dune serve` print the admin URL. With no provider there is no
  admin: `/admin/...` is an ordinary content path, nothing is reserved, and hybrid output
  forwards only `/api/*`. `ResponseTransformContext.adminPrefix` and
  `AdminBarActionContext.adminPrefix` are `""` when no admin is installed. The MCP server
  (which loads no plugins) no longer reports `admin.path`. New: `resolveCapabilities()`
  (`@dune/core/plugins`) settles plugin setup and resolves slots, idempotently, for callers
  that read a slot before `createDuneApp()`. `@dune/plugin-admin` 4.0.0 provides the slot.
- **Machine translation and the audit trail are the admin's, not core's (#123, step 3).**
  `services.engines.mt` and `services.engines.audit` are gone from `PluginServices`
  (`EngineServices` is `workflow`, `scheduler`, `staging`), `PluginServicesOptions.root`
  with them, and the `@dune/core/mt` and `@dune/core/audit` entry points are removed:
  `@dune/plugin-admin` 4.0.0 owns `AuditLogger`, the translators and their types, builds
  them in its own `setup()`, and sends translator requests through `services.security.safeFetch`.
  `SiteConfig` no longer declares `machine_translation` (the admin reads it from the site
  config, as before, until its settings move in step 5); `admin.audit` is unchanged. A
  published `@dune/plugin-admin` older than 4.0.0 imports the removed entry points and
  cannot run on this core.
- **The legacy `smtp:` block in form notifications.** Use `site.email`.
  Magic-link login emails also go through `site.email` now (they used to need
  the legacy `admin.notifications.email.smtp`); a site without
  `site.email.provider` behaves as before (no sender, link logged in dev).
- **`POST /api/contact`.** Define `forms/contact.yaml` and post to
  `/api/forms/contact`. `/api/contact` is no longer reserved from plugin routes.
- **Job auto-discovery.** Files in `jobs/` are never loaded implicitly. Without a
  `jobs:` list in site.yaml no job runs, and a warning (`jobs.undeclared`) is
  logged if `jobs/` contains `.ts` files. `jobs: []` still disables jobs silently.
- **The single-engine search path.** `SearchEngineCreateContext.engine` is gone;
  a search plugin calls `register(name, engine)` and `setActiveEngine(name)`.
- **`StatusTransition` and `TRANSITIONS`** (use `WorkflowTransition` /
  `WorkflowConfig.transitions`), and the unused `AdminNotificationsConfig` and
  `SmtpNotificationConfig` types.
- **Config keys that were declared, documented and never read (#97, inert-key
  audit).** None of them did anything, so a site that still sets one **keeps
  booting**: the loader logs a `config.key.ignored` warning (once per file and
  key) and ignores it, and `dune migrate:config` deletes the key and its block.
  (`dune new` used to scaffold `cache:`, so most existing sites have it.)
  Removing the line loses nothing:
  - **`uploads:` (site.yaml) and the public upload endpoint.** `POST /api/upload`
    and `GET /uploads/*` were never mounted by `createDuneApp()`, `@dune/core/upload`
    was not an export, so its unit tests only ever exercised the handler in
    isolation; mounting it as written would also have served form attachments
    publicly. The module is deleted. Accept files
    from visitors with a `file` field in a form (`forms/*.yaml`): stored privately
    per submission, extension-checked and rate-limited.
  - **`cache:` (system.yaml)** (`enabled`, `driver`, `lifetime`, `check`): the
    rendered-page cache is `page_cache`.
  - **`timezone:`**, **`content.markdown`** (`extra`, `auto_links`, `auto_url_links`)
    and **`search.include_flex`**.
- **`admin.auth_provider` for LDAP and SAML (#97).** Both providers were stubs
  whose `authenticate()` threw, and the admin refused `type: ldap | saml` at
  startup anyway. `AuthProviderConfig` is now just `{ type: "local" }`, the
  config validator rejects any other type, and the LDAP/SAML keys (`base_dn`,
  `bind_dn`, `entity_id`, ...) are gone from the schema. To use another identity
  source, inject a provider through the admin plugin's `authProvider` option.
- **Four hook events that were declared and never fired.** `onRouteResolved`,
  `onPageLoaded`, `onAfterRender` and `onResponse` are gone from `HookEvent`. A
  handler registered for one never ran, with no error; now it is a type error
  (and `dune validate` flags it in skills code). Firing them as documented would
  have meant splitting `engine.resolve()` in two, or buffering every response
  body (which kills streaming), so they are removed instead of faked. Use
  `onBeforeRender` for the assembled template props, `transformResponse` for the
  rendered response, or do the work in your theme. Re-adding an event later is
  additive; removing one after 1.0 would not be.
- **`registerFormRoutes()`, `registerPluginPublicRoutes()` and
  `createSubmissionManager()` are no longer exported (#97, slice 4).** They were
  core's own wiring, exported only so `@dune/plugin-admin` could call them from
  its headless `mountDuneAdmin()` path. `createDuneApp()` registers the form and
  webhook endpoints and plugins' `publicRoutes` itself (it always did; the admin's
  second call was a no-op), and the submission store is `BootstrapResult.submissions`
  / `PluginRuntime.submissions`. The `Submission*` types stay exported from
  `@dune/core/forms`; `RegisterPluginPublicRoutesOptions` is gone with its
  function. Build the app with `createDuneApp()`.

### Changed — BREAKING

- **Core gates `/api/inline-edit/*`; the `editor.inline` provider serves it (#127).** Core resolves who
  is editing (a site user, else the `editor.session` provider's user, both holding `pages.update` by
  `authz.check()`), checks that writes are same-origin, and hands the request to the provider's new
  `InlineEditManager.handleRequest(req, { editor, path, pageFrontmatter })`. The inline-edit
  WebSocket and the bar use the same resolver (`createEditorResolver()`), so a signed-in site user who
  may edit now gets the bar too, and any signed-in request bypasses the shared page cache. The
  `source` / `commit` / `fields` routes that lived in the admin move to the provider
  (`/api/inline-edit/content/<path>/...`). `InlineEditManager` loses `commit` and `patchFields` (core
  never called them) and gains `handleRequest`; exports `EditorIdentity` and
  `InlineEditRequestContext` (`@dune/core/inline-edit`). `runPluginResponseTransforms()` takes
  `resolveEditor` instead of `auth`, `authz` and `sessionCookies`. `checkInlineEditPermission()` and
  `checkInlineEditPermissionForSiteUser()` are gone.
- **Page events carry an optional `actor`.** `onPageCreate`, `onPageUpdate`, `onPageDelete` and
  `onPageMove` payloads may include `actor?: string`, the user's name when a person did the write.

- **The contract keeps only what core consumes; each plugin declares its own extension points
  (#127).** `AdminPageRegistration`, `AdminRouteRegistration`, `ContentEditorPlugin`,
  `AdminBarAction` and `AdminBarActionContext` leave `@dune/core/plugins` and
  `@dune/plugin-api`; core never read them. The keys `admin.pages`, `admin.routes`,
  `editor.content` (now `admin.editor`) and `bar.actions` leave `Capabilities` /
  `Contributions` (which is removed) and belong to the plugin that reads them
  (`@dune/plugin-admin`, `@dune/plugin-inline-edit`), which exports them as typed keys
  (`capabilityKey<T>("admin.pages")`, from `@dune/core/plugin-api`). `provide`, `contribute`, `get` and
  `list` accept a key and are typed by it; `Capabilities` stays closed and lists only what core
  reads. There is no module augmentation: JSR refuses it in a published package. The rule is that
  a key's name is prefixed with the plugin that consumes it, and unprefixed names are core's. Two
  keys with the same name are the same capability, so a plugin can recreate another's key from its
  documented name instead of importing it. At runtime nothing changes: the registry was already
  keyed by string. `ResponseTransformContext.barActions` and `.adminPrefix` are replaced
  by `ResponseTransformContext.capabilities`, the same reader `MountApi.capabilities` offers: a
  bar-owning plugin reads `list(BAR_ACTIONS)` and `get("admin.prefix")` per request.
- **`system.role_grants` chooses which groups hold the admin-tier relations (#139).** The default is
  what the entry below describes: groups `admin`, `editor` and `author` each hold their own relation
  on the site. Set your own group onto a relation (`staff: editor`), keep a subset, or `{}` to turn
  the group-level grants off. The relations are fixed by the authz schema; this only chooses which
  group gets which. The grants are reconciled at every start: a grant no longer configured is
  revoked (every group → admin/editor/author tuple on the site belongs to this setting).
  `EditorIdentity.relation` tells an inline-edit provider the relation core decided, so an `author`
  limit follows the mapping, not role names: core reads the relation from the authz system (what the
  user actually holds), so a default-named group remapped *down* (`editor: author`) is limited too.
  `role_grants` in an environment overlay replaces the base mapping instead of merging into it. An
  admin plugin's own accounts keep their rights whatever the mapping says. `dune doctor --boot` and the start-up note follow the mapping.
- **Holding `admin`, `editor` or `author` in `roles[]` carries editing rights for any signed-in user,
  with or without the admin plugin (#130).** Before, a site user got them only after a restart and
  only on a site that ran the admin with the local user store; now the roles are granted at group
  level and kept in step with `roles[]` live, for the site login, `user_store: db` and
  `external-jwt` role claims alike. Check this on upgrade if a site uses `editor` or `author` as a
  *content* tier (in `roles:` frontmatter, a payment product's `role`, or a sign-up default): those
  users can now edit. Use another role name for a content tier. Nothing is refused: paid
  contributors are a legitimate use. `author` stays limited to the pages it created, `admin` and
  `editor` edit any page. Core logs `auth.automatic_admin_tier_grant` at start, and
  `dune doctor --boot` prints an `access` line, wherever the *config* assigns such a role by itself
  (a payment product's `role`, an `external-jwt` login). It is informational (a warning for
  `admin`) and never fails the run.
- **Site-wide permissions are checked on `app:site`, not `app:admin` (#130).** `pages.update`
  and the other admin-tier actions name what they protect (this site's content), not the panel
  that happens to administer it, so the same check works on a site with no admin, one admin
  plugin or another. Tuples are derived data and are re-seeded at every start; a store protected
  with `DUNE_AUTHZ_HMAC_SECRET` needs `dune authz:sign` once after upgrading. The old `app:admin` tuples are not removed: nothing reads them any more, and they can be
  deleted from `data/permissions/` at leisure. A plugin that
  checks the resource itself uses `SITE_RESOURCE` (`@dune/core`); `@dune/plugin-admin` 4.0.0
  and `@dune/testing` 2.0.0 already do.
- **Core no longer assumes the built-in admin's session cookie or its `admin.enabled`
  switch (#97).** The `editor.session` provider declares the cookies that carry its session
  (`RequestAuthenticator.sessionCookies`); core uses them to decide whether to call
  `authenticate()` on a public page and whether to keep the response out of the shared page
  cache (an editor's response must never be cached for anonymous visitors). Undeclared, any
  request with a `Cookie` header counts as possibly signed in. Before, both decisions were
  hard-wired to the cookie `dune_session`, so a replacement admin using another cookie name
  got no admin bar and could have its editor-rendered pages cached for everyone. The authz
  system is now also created when a plugin provides `editor.session`, even with
  `admin.enabled: false`; before, a replacement admin had no authz and every `pages.update`
  check failed closed.
- **`TemplateProps.config` is typed as `TemplateConfig`, not the whole `DuneConfig`**
  (`@dune/core/config`). It carries what the theme docs promise: `site`, `theme`
  (including `theme.custom`) and `system.languages`. The runtime value is still
  the full configuration, so nothing changes at runtime, but a template that
  reads other keys (`config.system.content`, `config.admin`, `config.plugins`, ...)
  now fails type-checking. All 61 first-party themes read only `config.theme.name`
  and `site.*` and type-check unchanged. Read anything else through a plugin or
  `data/theme-config.json`. This is the theme contract that `@dune/theme-api`
  will freeze. `ContentPageProps.config` (TSX content pages) and the format
  handler context are not narrowed.
- **Core no longer reads the admin plugin's `ctx.adminContext` bag (#97).** The
  staged-preview route uses core's own staging engine
  (`pluginServices.engines.staging`). Who the admin is on a request (the admin bar's
  response transform, the inline-edit WebSocket's admin fallback) comes from the
  `editor.session` capability. `dune serve` starts the workflow scheduler's polling loop
  only when a plugin provides `scheduler.executor`, and hands the job scheduler to
  plugins as `BootstrapResult.jobScheduler`. `ResponseTransformContext.barActions`
  carries the `bar.actions` contributions. A plugin-admin that still only fills the
  bag no longer gets a bar, admin WebSocket auth, scheduled actions or the jobs view:
  plugin-admin 4.0.0 provides the capabilities.
- **The admin-extension fields of `DunePlugin` and their types (#97).** Replaced by
  the capability registry (`PluginApi.capabilities` / `MountApi.capabilities`):
  - `DunePlugin.adminServices` and `AdminServices` / `AdminServicesContext` /
    `collectAdminServices()` / `MountApi.adminServices` / `BootstrapResult.adminServices`
    -> provide the `editor.inline` or `editor.content` slot in `setup()`.
  - `DunePlugin.adminPages` -> `capabilities.contribute("admin.pages", page)`. `permission`
    is now required on every `admin.pages` and `admin.routes` contribution (it used to be
    optional on pages, meaning any authenticated admin), so nothing is exposed to every
    admin by omission. A guarded
    `POST`/`PUT`/`PATCH`/`DELETE` admin route (previously a `mount()` route wrapped in
    `withGuards()`, which stops working once the admin no longer mounts first) is
    `capabilities.contribute("admin.routes", { method, path, permission, handler })`: the
    admin mounts it behind its authentication, CSRF check and permission check.
    `permission` is required, so a route cannot be mounted open to every admin by omission.
  - `DunePlugin.adminBarActions` -> `capabilities.contribute("bar.actions", fn)`;
    `ResponseTransformContext.plugins` is replaced by `ResponseTransformContext.barActions`.
  - `DunePlugin.mountEarly` and the admin-first mount ordering (`ADMIN_PLUGIN_NAME`).
    A plugin route that needs to know who the admin is calls
    `capabilities.get("editor.session")?.authenticate(req)`; there is no shared
    per-request state to rely on, so nothing needs admin middleware to be mounted first.
  - `BootstrapResult.adminContext`, the untyped bag core used to read from the admin.
  `/api/inline-edit/ws` now takes its manager from the `editor.inline` capability.
  `plugin-admin` 4.0.0 and `plugin-inline-edit` provide and consume these; a site-local
  plugin that used the removed fields fails type-checking until it moves to the registry.
- **Config keys are snake_case everywhere (#96).** Authored keys that were camelCase
  are renamed, with no aliases, in `site.yaml`, `system.yaml` and the `admin:`
  block: `auth.userStore` → `user_store`, `authzStore` → `authz_store`,
  `sessionLifetime` → `session_lifetime`, `providers.magicLink` → `magic_link`,
  `providers.<name>.clientId` / `clientSecret` → `client_id` / `client_secret`,
  `jwt.jwksUrl` / `userIdClaim` / `emailClaim` / `rolesClaim` → `jwks_url` /
  `user_id_claim` / `email_claim` / `roles_claim`, `webhook.signatureHeader` →
  `signature_header`, `uploads.maxSizeMb` / `allowedTypes` / `requireAuth` →
  `max_size_mb` / `allowed_types` / `require_auth`, `content.allowTsxFormat` →
  `allow_tsx_format`, `search.customFields` → `custom_fields`,
  `metrics.slowQueryThresholdMs` → `slow_query_threshold_ms`, and in `admin:`
  `sessionLifetime`, `dataDir`, `runtimeDir`, `maxRevisions`, `maxUploadMb`,
  `authzStore`, `audit.logFile` and the LDAP/SAML `auth_provider` fields
  (`baseDn`, `bindDn`, `bindPassword`, `usernameAttr`, `emailAttr`, `nameAttr`,
  `roleMap`, `defaultRole`, `entityId`, `acsUrl`, `idpMetadata`, `roleAttr`).
  The `DuneConfig` TypeScript properties follow the same names. A config that
  still carries an old key now **refuses to load** and names the new key, so a
  renamed security setting (for example `jwt.jwksUrl`) can never be silently
  ignored.
- **`dune migrate:config`** rewrites `config/site.yaml`, `config/system.yaml`
  and `config/env/*/` in place, keeping comments and order (`--dry-run` to
  preview; idempotent; keys it cannot reach, such as flow style, are reported
  and the file is left alone). At a multisite install root it needs `--site`.
- `@dune/plugin-admin` reads the `admin:` block and needs a matching release
  (the admin major in 0.36). Core's built-in admin range is now `@dune/plugin-admin@*`
  (a `jsr:` specifier cannot say "3.x or 4.x"), and bootstrap checks the version it
  resolved: an admin older than 4.0.0 together with a customised renamed admin key
  (`runtime_dir`, `authz_store`, `max_upload_mb`, `session_lifetime`, `data_dir`,
  `audit.log_file`, `auth_provider`, `content.allow_tsx_format`) **refuses to start**
  instead of silently falling back to defaults; with no such key it logs a warning
  and runs. Refresh a stale `deno.lock` with `dune lockfile:sync`.
- Programmatic config in `dune.config.ts` gets the same check as the YAML files: an old
  key in its `site:` or `system:` block is refused at load, naming the new key.
  `dune migrate:config` cannot rewrite a `.ts` file, so rename it by hand.
- **`PluginApi` and `MountApi` have a required `services` field.** Plugins receive it,
  so nothing changes for them; code that builds these objects itself (test harnesses,
  mocks) must supply it, and `createPluginServices()` from `@dune/core/plugin-api`
  builds the real one.
- **`createSearchAnalytics` changed (see Added).** It takes a snapshot path instead of a
  JSONL path, `record()` returns `void` instead of a promise, there is a new `flush()`,
  and the summary gains `since`. The old `search-analytics.jsonl` is not read.
- **A bad `admin.audit.log_file` now fails core's bootstrap**, not the admin plugin's
  `setup()`. The message is unchanged apart from the snake_case key name.
- **`MountApi.bootstrap` is replaced by `MountApi.runtime` (#97).** A plugin's
  `mount()` used to receive the whole `BootstrapResult` (about thirty fields, most
  of them core's own wiring: the format registry, the image handler, the HMAC key,
  the capability registry), so freezing the type would have frozen all of it.
  `runtime` is a curated `PluginRuntime`: `engine`, `config`, `storage`, `search`,
  `hooks`, `contentApi`, `history`, `flexEngine`, `metrics`,
  `submissions`, `sections`, `authz`, and `jobs` (a getter: the scheduler appears
  after `mount()`, so read it lazily and do not destructure it). The object is
  frozen. The image cache is not on it: nothing in a plugin used it. No alias.
  `authzAdapter` and `hmacKey` are no longer reachable
  from a plugin; `services` and `capabilities` are unchanged. Migrate
  `mount({ bootstrap })` to `mount({ runtime })` and read the field you need from
  it. The `PluginRuntime` type is exported from `@dune/core/plugin-api`.
- **The plugin contract names no Fresh type (#97).** `MountApi.app` is a
  `PluginApp` (`use`, `get`, `post`, `put`, `patch`, `delete`, `all`) and route
  handlers (`PublicRouteRegistration`, `AdminPageRegistration`,
  `AdminRouteRegistration`, `ContentEditorPlugin.pageEditorHandler`) receive a
  `PluginRouteContext` (`req`, `url`, `params`, `state`, `next()`), both exported
  from `@dune/core/plugin-api`. Fresh's `App` and `FreshContext` satisfy them, so
  nothing changes at runtime and a handler that only reads the request keeps
  working; the point is that the frozen contract no longer pins a Fresh version.
  A plugin that needs Fresh-only features (`ctx.render()`, islands,
  `app.fsRoutes()`, `app.layout()`, `app.route()`) depends on Fresh itself: the
  handler properties are declared as methods, so a handler taking a full
  `FreshContext` is still accepted, and `app` is cast to Fresh's `App`.
  Breaking, as type errors only, for a plugin that (a) called a Fresh-only method
  on `app` without a cast (fix: `app as unknown as App<any>`), or (b) relied on
  the inferred type of a handler's `ctx` to call `ctx.render()`, `ctx.redirect()`
  and the like: an unannotated `ctx` is now a `PluginRouteContext`, so write
  `handler(ctx: FreshContext)`. Passing a Fresh-annotated middleware to
  `app.use()` needs the same cast on `app`.

### Added

- **Password login for the public site (#95).** `POST /auth/login` signs a
  `provider: "local"` account in with `identifier` (email or username),
  `password` and an optional `next`, form-encoded or JSON, so a site with
  `admin.enabled: false` can have logged-in users with passwords (created with
  `dune users:create`). Opt in with `site.auth.providers.password.enabled: true`;
  off by default, and unavailable with `user_store: session` (it logs why). The
  form login answers `303` to `next` (a same-site path only, else `/`) or back to
  `/auth/login?error=invalid`; the JSON login answers `200 { ok, next }` or
  `401 { error: "Invalid credentials" }`. Same safety as the admin login: a hash
  is always verified (against `DUMMY_HASH` for unknown, disabled, non-local or
  password-less accounts) so every failure is identical in body and timing; ten
  attempts per IP and ten failures per identifier (unknown ones included) in 15
  minutes, then `429`; same-origin check; hashes below the current cost are
  upgraded. The session is the site session (`dune_auth`), separate from the
  admin's. A theme can render the page with `templates/login.tsx`: it gets a
  synthetic page whose frontmatter is `{ title, providers, magicLink,
  passwordLogin, error?, next }` (the pattern of `error.tsx`); without it the
  built-in page is served, now with the password form. Public surface this
  freezes: `GET/POST /auth/login`, the field names, `?error=invalid|rate_limited`,
  the `login` template's frontmatter, and `site.auth.providers.password`.
  Out of scope: password reset by email, self-service sign-up, 2FA.

- **`onPageMove` hook event (#97).** Fired by whoever renames, renumbers or
  reorders pages, with `PageMovePayload` (`{ moves: [{ from, to }] }`, paths
  relative to the content directory; every page at or below `from` now lives
  below `to`). Before, a reorder changed the routes of many pages and no event
  said so. The mutation-event wording is corrected too: the events are fired by
  whoever writes the page (not "via the admin panel"), and edits made outside
  Dune surface only as `onRebuild`.
- **`dune doctor --boot` says who provides what, and checks the admin (#97).**
  The booted site reports its capability slots and contribution points (and
  writes one `capabilities.resolved` log line at startup). Doctor lists them and
  errors when the admin is enabled but no plugin provides `editor.session` (the
  site boots, but nobody can sign in and there is no editing bar) or when a
  provider's factory threw, and warns when scheduled actions are queued with no
  `scheduler.executor`. Findings gain an `info` severity, which never fails a run.

- **A capability registry for what plugins provide (#97).** `PluginApi.capabilities`
  (in `setup()`: `provide(name, factory)` for slots, `contribute(point, item)` for
  contribution points) and `MountApi.capabilities` / `BootstrapResult.capabilities`
  (`get`, `list`, `providers`) replace reaching into the admin plugin's untyped
  `ctx.adminContext` bag. First-party keys: slots `editor.session`,
  `scheduler.executor`, `editor.inline`, `editor.content`; contribution points
  `admin.pages`, `admin.routes`, `bar.actions`. Core resolves the slot factories once, after every
  `setup()` has settled and before `mount()`; a later provider replaces an earlier
  one with a warning, except `editor.session` and `admin.prefix`: two different plugins providing
  either stops the boot with an error naming both (the winner must not depend on load
  order: `editor.session` decides who is treated as an editor, `admin.prefix` which paths
  core reserves; one admin per site; `dune doctor --boot` reports it too). An
  `admin.prefix` that is not a usable path (`admin/`, `/`, `/admin/`) also stops the boot
  rather than meaning "no admin". A
  throwing factory is logged and leaves its slot empty. The
  old fields it replaces are removed (see "Removed — BREAKING").
- **`--site <id>` for multisite installs (#91).** In a multisite install every site has
  its own config, `data_dir`, users and sessions, but the CLI only knew one
  `--root`. `dune users:passwd alice --site blog` now resolves `blog` from
  `config/sites.yaml` (relative roots resolve against `config/`, as the server
  does) and runs against that site. Any command accepts it. At a multisite
  install root, the per-site commands (`users:create`, `users:passwd`,
  `users:grant-role`, `users:revoke-role`, `authz:sign`, `migrate:users`,
  `migrate:auth-to-db`, `migrate:roles-to-tuples`) now refuse to run without
  `--site` and list the site ids, instead of treating the install directory as
  a site and finding nothing. `loadMultisiteConfig` moved to
  `src/multisite/config.ts` (still exported from `@dune/core/multisite`).
- **`@dune/core/plugin-api` (#64).** Core now builds what plugins used to import or
  construct themselves, and hands it over as `api.services` (and `mount.services`):
  `security`, `rateLimit`, `sessions` (scoped by `system.session_store`, multisite
  prefix included), `users`, `passwords` and `logger`; `engines` (workflow, scheduler,
  staging, machine translation and the audit trail, all under `admin.runtime_dir` so
  existing data stays where it is); `authz.seedAdminTuples()`; `blueprints`
  (`has` / `resolve` / `validate`, read at call time so reloads are picked up);
  `paths` (`dataDir`, `runtimeDir`); and `search.analytics`. Four errors carry a stable
  `code` (`body_too_large`, `ssrf_blocked`, `duplicate_email`, `weak_password`); test for
  them with `isDuneError()`. Plugins written for 0.35 keep working: the internal
  imports they use still resolve.
- **Search query analytics, opt-in.** `system.search.analytics: true` makes core count
  `GET /api/search` queries (first page only; normalised text of at most 100
  characters and the result count, no IP or user data). The documented feature lost
  its recording half when the admin panel was extracted; it works again, owned by core.
  It keeps bounded counters, not a log: at most 2000 distinct queries (the lowest count
  is evicted first), saved to `{admin.runtime_dir}/search-analytics.json` at most every
  30 s and flushed on `dune serve` shutdown. One process per site. Delete the file to
  reset it.

### Changed

- **`dune new` tells you to create the first admin.** Dune creates no default
  admin account, so the next-steps list now includes
  `dune users:create you@example.com --role admin --password-prompt` before
  `deno task dev`, and the admin panel line says so.
- **Theme authors: import from `@dune/theme-api`.** The doc comment on
  `@dune/core/content/types` now says so. The subpath is not deprecated:
  core, plugins, the CLI and sites keep using it. Themes should depend on the
  leaf package instead of on core.

### Fixed

- **A production server now refreshes the taxonomy, the collections and search after `engine.rebuild()` (#145).**
  `engine.rebuild()` gives the engine a new `pages` array, and the taxonomy, the collections and the search
  engines were built over the old one. Only `dune dev` and the multisite watcher refreshed them, so a page
  written at runtime (the admin, inline editing, a plugin) was missing from search, its taxonomy terms and
  collections until a restart. Bootstrap now does it on `onRebuild`; `dune dev` and the multisite watcher drop
  their duplicate calls. The taxonomy and collections refresh before `rebuild()` returns; search re-reads every
  page body, so it refreshes in the background and is coalesced (a burst of saves costs one extra run).
- **`onSearchRecordsCollect` fires on every search rebuild, not once at boot (#145).** A record a plugin adds
  (a PDF copied into `content/pdf/`) is indexed, and one it drops disappears. The records are refreshed in
  place in the array the engines were handed at creation and passed as an optional second argument,
  `SearchEngine.rebuild(pages, injectedRecords?)`. A handler must return the current set each time.
- **`onRebuild` and `onThemeSwitch` now fire in a real server.** The engine was created before the hook
  registry and never got it, so both events fired only where a caller built the engine with hooks (tests).
  `DuneEngine.setHooks()` attaches the registry. Handlers also see the rebuilt index: `engine.pages` and
  `engine.taxonomyMap` are updated before `onRebuild` fires, not after (the metrics page count and the CDN
  purge list were one rebuild behind).
  A throwing `onRebuild`/`onThemeSwitch` handler is logged and no longer fails the rebuild, and a failed
  `engine.rebuild()` rejects only its own caller instead of permanently breaking every later rebuild. The
  engine's own derived indexes (taxonomy, collections, search) refresh through `DuneEngine.onRebuilt()`
  listeners that run before plugin hooks, so a faulty plugin handler cannot skip them.
- **`dune migrate:config` no longer reports an empty `admin:` key in an environment overlay as a block to
  move by hand (#142).** An overlay (`config/env/<env>/system.yaml`) whose whole `admin:` block was
  `enabled: false` kept an empty `admin:` key after `enabled` was removed, and the command exited 1 with
  nothing to move. The empty key is dropped; an overlay `admin:` block that still holds settings is still
  reported.

- **`capabilities.list()` and `contribute()` refuse the string form of a point (#143).** Since typed keys
  replaced strings, a plugin still calling `list("bar.actions")` or `contribute("bar.actions", fn)` (plain
  JavaScript or `any`, which the type checker does not catch) got an empty list, or had its item registered under
  no name, with nothing in the log, and quietly lost its bar buttons or admin pages. Both now throw a `TypeError`
  that names the fix (the key the plugin that reads the point exports, or `capabilityKey("...")`). `get()` and
  `provide()` still take a core slot's string name.

- **A live editing session respects page ownership.** An `author` could join the inline-edit
  WebSocket on a page it did not create and type into the shared draft, though a commit of that page
  was refused. Core now applies the same rule at the socket: `admin` and `editor` any page, an
  `author` only the pages it created (`createdBy`).
- **A signed-in site user with an editing role can edit inline without the admin plugin
  (#130).** The authz system is now created whenever the site has a login (`site.auth`), a
  plugin provides `editor.session`, or a plugin declares `authzActions`; `mountDuneAuth` reuses
  that one instance. The `admin`, `editor` and `author` roles are granted once at group level
  (`group:editor` holds `editor` on `app:site`), so a user's membership, which site auth
  already keeps in sync, is enough. No per-user tuple and no admin plugin needed. A role that
  is only a content tag (`member`, `subscriber`, ...) still grants nothing. Also applies to an
  `external-jwt` site: a role claim of `admin`, `editor` or `author` in the identity provider's
  token now carries that permission.
- **A role granted or revoked while the app runs now takes effect without a restart.** Group
  membership (`member of group:<role>`), which page gating and the grants above read, was only
  seeded at startup, so a `roles[]` change made by an admin, a plugin or the CLI waited for the
  next restart. User stores created by core (`services.users.createLocalStore()`, and the site
  auth store) are now wrapped with `withRoleSync`: every `create`, `update` of `roles`, and
  `delete` makes membership match the record. `dune users:create`, `users:grant-role` and
  `users:revoke-role` do the same. The payments webhook no longer writes the membership twice on
  such a store.
- **`search.custom_fields`, `search.fields`, `search.highlight` and
  `search.excerpt_length` now do what the docs say (#97).** They were validated
  and documented, but bootstrap never passed them to the search engine, so setting
  them changed nothing. They now reach the built-in engine (also under
  `dune mcp:serve`).
- **`flags:` now works (#97).** `flag()` returned false for every flag unless a
  site called `initFlags()` itself; `bootstrap()` now resolves `system.flags`.
  Declare them in **system.yaml** (the docs said site.yaml, where the key was
  ignored).
- **The post-login `next` redirect could be an open redirect (#95).** The
  sanitizer behind the magic-link login accepted `/\evil.example`, which browsers
  read as `//evil.example`, and control characters. One stricter sanitizer now
  serves both logins: only a same-site path survives.
- **The "account already exists" notice on the login page showed HTML-escaped
  twice.**
- **The MCP write tools announce page writes (#97).** `write_page`,
  `update_frontmatter` and `delete_page` now fire `onPageCreate` /
  `onPageUpdate` / `onPageDelete` (plugins load once, on the first write), so
  search indexes, webhooks and audit plugins no longer miss edits made through
  MCP. Whoever writes a page fires its event; core never does it for them.
- **`content:create` reports `sourcePath` relative to the content directory.**
  `onPageCreate` from the CLI carried `content/blog/x/default.md` (relative to
  the site root) while the admin and `content:delete` report `blog/x/default.md`.
  Handlers that compared paths now see one form everywhere.

- **A form's validation-failure redirect works behind a TLS proxy (#89).**
  `POST /api/forms/:name` only sent the visitor back to the page (with
  `?form_error=1`) when the Referer's origin matched `req.url`; behind a
  TLS-terminating proxy that is the internal `http://` origin, so it always
  fell back to `/` and the error banner never showed. With
  `system.trusted_proxies` set, it now also accepts the public origin from
  `Host` + `X-Forwarded-Proto` (the same condition client-IP handling uses),
  through one shared helper. Only the path is ever returned.

- **Multisite sites no longer share Redis/KV sessions (#93).** The Redis and
  Deno KV session stores used fixed keys (`dune:session:<id>`,
  `dune:session_user:<userId>`; `["sessions", id]`), so sites pointing at the
  same Redis or running in one process on the same KV database shared one
  session namespace: revoking a user on one site revoked them on every site
  holding the same user id, and a session minted by one site was accepted by the
  others. In multisite the keys are now scoped by site id (`dune:<site id>`).
  `system.session_store.prefix` sets the namespace explicitly (1-64 characters
  from `A-Za-z0-9_.:-`). Single-site installs keep the original keys, so
  nothing changes for them. **Upgrade note:** a multisite install using Redis or
  KV sessions signs its users out once. `dune users:passwd` takes the same
  prefix (`siteId`, set by `--site`). The file-based
  session store was never affected. `@dune/plugin-admin` needs a follow-up
  release to pass the prefix for its own admin sessions.

## [0.35.3] — 2026-11-03

### Added

- **`dune users:create --password-prompt`** (also `--stdin`, `--generate`,
  `--username`) creates a local-password account instead of an invited one: the
  explicit first-admin step, e.g.
  `dune users:create admin@example.com --role admin --username admin --password-prompt`.
  The password is validated before anything is written, so a weak password or a
  taken username leaves no half-created account.
- **First admin from the environment.** If `DUNE_ADMIN_EMAIL` and
  `DUNE_ADMIN_PASSWORD` are set (optionally `DUNE_ADMIN_USERNAME`, default
  `admin`) and the site has no enabled admin, boot creates one. It never
  overrides or resets an existing account, requires both variables, fails boot
  on a weak password, and never logs the password. It lives in core, so it works
  with any admin implementation or none. Intended for container and server
  deployments; this is the groundwork for dropping the default admin (#69).
- **`DUMMY_HASH`** is exported from `@dune/core/auth/passwords`, for login paths
  that need equal-cost verification for unknown users.
- **`dune users:passwd <email|username>`** sets or resets a local user's
  password from the command line — lockout recovery, rotating a password nobody
  has the plaintext of, or setting a first admin's password without a plaintext
  file on disk. The password is prompted for with no echo (asked twice);
  `--stdin` reads it from stdin for scripts and `--generate` prints a random one
  once. It applies the same strength rules as the admin UI, revokes all of the
  user's existing admin and site sessions, and refuses accounts that have no
  local password (OAuth, magic link, invited). Works with the flat-file and DB
  user stores.
- **`@dune/core/auth/passwords`** exports `hashPassword`, `verifyPassword`,
  `needsRehash` and `changePassword` (strength check, hash, write through the
  user store). The hash format is unchanged (`pbkdf2:600000:<salt>:<key>`), so
  existing hashes keep verifying. This is the credential primitive that moves
  into core so admin implementations can share it (see #69, #64).

## [0.35.2] — 2026-11-03

### Added

- **`publish_date` and `unpublish_date` now work.** They were typed and listed in
  the frontmatter and workflow docs, but nothing read them. A page is live when
  `publish_date <= now < unpublish_date` (either bound may be left out); before
  its `publish_date` or from its `unpublish_date` it is unpublished everywhere
  `published` is honoured (routes, feeds, sitemap, search, taxonomy, static
  builds). `published: false` always wins; the dates only narrow it to a window.
  Dates are ISO 8601; a value without a zone, including a bare `2026-12-01`, is
  read as UTC. An unparseable date is ignored with a warning rather than
  failing the index. Nothing is written to the file, and no admin plugin or
  scheduler state is needed: the engine rebuilds at the next window boundary,
  so a page appears and disappears on time without a restart. `PageIndex` gains
  `publishAt` / `unpublishAt` (epoch ms). A static build (`dune build
  --static`) reflects the moment it ran.

- **Public forms and the incoming webhook no longer need the admin plugin (#78).**
  `POST /api/forms/:name`, `GET /api/forms/:name`, `POST /api/contact` and
  `POST /api/webhook/incoming` are registered by core, so a site with
  `admin.enabled: false` (or no admin plugin) serves them. The submission store
  (same on-disk format, `<data_dir>/submissions/<form>/`) is exposed as
  `BootstrapResult.submissions`, and the rate limiter is per app instead of
  shared across tenants. Their settings moved out of `admin:`:
  `forms:` in site.yaml (`honeypot`, `notifications`), `webhooks.incoming` and
  `data_dir` in system.yaml. The old `admin.honeypot`, `admin.notifications`,
  `admin.incoming_webhooks` and `admin.dataDir` still work and log a
  deprecation warning. Form notification emails now go through `site.email`, so
  they can use any provider; a notification block that still carries its own
  `smtp:` keeps working, with a warning. Two new hooks: `onFormSubmit`
  (a submission was stored) and `onSystemAction` (the webhook ran `rebuild` or
  `purge-cache`; an admin plugin can use it to write its audit log).
  `POST /api/contact` is deprecated: define `forms/contact.yaml` and post to
  `/api/forms/contact`. The headless smoke test now covers these routes.
  With an older `@dune/plugin-admin` the result is unchanged: core's routes match
  first and behave the same.

### Changed

- **A search backend that is down no longer takes the site down.** Search engines
  now build independently: one that fails at startup (a Meilisearch that is
  still booting, say) is logged once with its cause, marked failed and retried
  in the background with exponential backoff (5 s doubling to 5 min), and the
  site starts and serves content. Meanwhile queries use the next usable engine,
  normally the built-in one, and switch back when the engine recovers. If no
  engine can answer, `/api/search` returns `503` with `Retry-After` instead of
  `500`. A failed engine shows as `"degraded"` in `/health` (still HTTP 200, so
  the instance stays in rotation; engine names and errors need the health
  token), `/health/ready` carries `degraded: true`, and `dune doctor --boot`
  warns about it. `SearchManager` gains `status()`, `isDegraded()`,
  `servingEngineName()` and `close()`. Two things still stop startup: an engine
  that throws the new `SearchConfigError` (a failure retrying cannot fix, such
  as a rejected API key; recognised by name too, so a plugin built against another
  copy of core still counts), and `system.search.fail_on_startup: true` for anyone
  who prefers a failed deploy over a degraded one. Before, any engine failure
  aborted startup.
- **Startup failures now say what failed and why, without `--debug`.** The CLI
  used to print only `err.message`, so an unreachable search backend showed up
  as `✗ fetch failed`. It now prints the message plus one `caused by:` line per
  entry on the error's `cause` chain (messages only; stacks still need
  `--debug`), and the failure-prone bootstrap steps name themselves: a search
  engine that fails to build or rebuild reads `Search engine "meilisearch"
  failed to build: …`, plugin loading reads `Failed to load plugins: …`, and
  the content index reads `Failed to index content: …`.
- **A global `dune <cmd>` now runs a self-governing site the way the site runs
  itself.** In a site on the generated `main.ts` entrypoint pattern, `dune dev`
  and `deno task dev` looked interchangeable but were not: the shim re-executed
  its own core (a local checkout, or whatever was installed), with the merged
  workspace config's local plugin checkouts, and without the flags the site's
  tasks carry (`--env-file`, `--watch`). When the root holds an unedited
  template `main.ts`, `dune <cmd> [args]` now hands over to the site: `deno task
  <cmd> [args]` if the site has such a task that runs `main.ts`, otherwise
  `deno run -A main.ts <cmd> [args]`. One line on stderr says so. `dune new`,
  `ps`, `stop`, `dev:link`, `upgrade`, `lockfile:*` and `migrate:entrypoint`
  are about the install, not the site, and are never handed over. To run this
  dune against such a site anyway (working on Dune itself), set
  `DUNE_SITE_ENTRYPOINT=off`.

### Fixed

- **Hardened the incoming-webhook token check.** Token handling for
  `POST /api/webhook/incoming` is stricter; no configuration change is needed.

- **Headless apps keep the public form routes.** `mountDuneAdmin()` used to
  register `/api/forms/:name`, `/api/contact` and `/api/webhook/incoming`; now
  that core serves them, an app assembled from `bootstrap()` without
  `createDuneApp()` needs `registerFormRoutes(app, ctx)` from `@dune/core/forms`.
  Calling it more than once for the same app is a no-op, so
  `@dune/plugin-admin`'s `mountDuneAdmin()` calls it for you.
- **A form with `enabled: false` is now actually paused.** `enabled` was typed
  and checked by the public handlers (MED-20) but the form loader never read it
  from `forms/<name>.yaml`, so a paused form kept accepting submissions and
  serving its schema.
- **`admin:` in `system.yaml` was silently ignored, including `admin.enabled: false`.**
  The loader nested all of `system.yaml` under `config.system`, but the admin
  plugin and bootstrap read `config.admin`, which only ever held the defaults. A
  site that set `admin.enabled: false` to run headless still served the admin
  panel and created a default admin user. The `admin:` block (also in
  `config/env/<env>/system.yaml`) now merges into `config.admin`, so every
  documented `admin:` key takes effect. **Sites that already had an `admin:`
  block will now see it applied**; check it still says what you want. `dune dev`
  and `dune serve` also stop printing the "Admin panel" URL when admin is off.
- **`dune migrate:entrypoint` now moves every task off the versioned CLI
  specifier, not just `dev`, `build` and `serve`.** A task such as `validate` or
  `content:list` that ran `deno run -A jsr:@dune/core@X.Y.Z/cli <cmd>` was left
  as is, and because that specifier is resolved outside the import map, the core
  version still lived in two places. Such tasks are now rewritten to
  `deno run <flags> main.ts <args>` with flags and args kept, the command lists
  which tasks it moved, and leftover versioned-CLI tasks count as "not fully
  migrated" so a re-run finishes the job.

---

## [0.35.1] — 2026-10-29

### Changed

- **`dune upgrade` moves every `@dune/core` reference, not just one import.** It
  used to rewrite only the `"@dune/core"` import entry, which left
  `@dune/core/ui/editable` and the `jsr:@dune/core@X/cli` specifier in legacy
  `tasks` on the old version (the CLI one bypasses the import map, so the site
  could start a different core than its imports). All of them are now updated
  together, each keeping its own style: an exact pin stays exact, `^0.35` stays
  a caret on the minor. `dune upgrade <version>` sets an explicit version
  (rollbacks included) instead of the latest on JSR, which is useful when the
  newest release is still inside Deno's minimum-dependency-age window. After
  upgrading, sites still on the versioned-CLI tasks are pointed at
  `dune migrate:entrypoint`, and plugin pins at `dune plugin:update`.

### Fixed

- The event-loop watchdog no longer crashes the process at boot intermittently
  (`Module not found "blob:null/…"`): it revoked its worker's blob URL right
  after `new Worker()`, racing Deno's async module load. The URL is no longer
  revoked, and a worker that fails to load now disables the watchdog with a log
  line instead of exiting the process (#60).
- **Sitemap generation no longer scans every page for every ancestor of every
  page** (#62). `hasUnpublishedAncestor` called `pages.find()` for each ancestor
  of each page, which is quadratic: about 5 s of start-up on a 4,474-page site
  on a small VPS. Parents are now looked up in a map built once per generation.
  Output is unchanged (including the first-match rule when several pages share a
  directory, and per-language lookup). The new tests also cover unpublished
  ancestors, which had none.

---

## [0.35.0] — 2026-10-27

### Changed

- **`dune dev` and `dune serve` now kill a server whose event loop is stuck.**
  This is why this release is a Minor: an existing site that never changed can
  now be stopped by the new watchdog (default mode `exit`, see below) if its
  main thread goes 15 seconds without a heartbeat (2 minutes until the server
  is up). Measured on a 4,474-page production site, the longest event-loop
  block under load was about 0.6 seconds and startup took about 12 seconds, so
  the limits leave a wide margin, but a site that blocks the main thread on
  purpose for longer needs `DUNE_WATCHDOG_TIMEOUT_MS` raised, a call to
  `watchdogProgress()` / `watchdogGrace()` from `@dune/core/watchdog`, or
  `DUNE_WATCHDOG=warn` (log, never kill) / `DUNE_WATCHDOG=off`. To see what a
  site would do before enabling the kill, run it with `DUNE_WATCHDOG=warn` for
  a few days and read the log. Under a debugger (`--inspect`) the mode falls
  back to `warn` on its own.

### Added

- **Template `output` modes: serve bare fragments, JSON, XML, text or any
  media type from a content-backed page.** A template module can now export
  `output` to produce the entire response body itself instead of being wrapped
  in an HTML document:
  `export const output = "fragment" | "json" | "xml" | "text" | "<type/subtype>"`.
  `"fragment"` renders the template's JSX as HTML with no `<html>`/`<head>`/
  `<body>`; the others take a string (or, for JSON, any serializable value)
  and send it unchanged with the right `Content-Type`, so JSON and XML are
  never HTML-escaped. Pair it with a flat content file and a dotted `slug`
  (`slug: pricing.json` serves `/pricing.json`). A bare response skips the
  document-oriented steps — feed-link and dev live-reload injection, RTL `dir`,
  and plugin response transforms such as the admin bar, which previously
  would have appended its ~22 KB bar and script to a fragment for any logged-in
  editor — while keeping security headers, ETag/caching, compression,
  base-path rewriting and editing-marker scrubbing (markers are removed from
  fragments even for an editor session). The media type is declared in
  template code, never in page frontmatter, so a page author cannot choose to
  serve attacker-controlled `text/javascript` from the site's origin. An
  unrecognised value logs a warning and the template renders as a normal page;
  a data template that returns the wrong type is a 500 naming the template.
  Islands in a fragment render on the server but do not hydrate when swapped
  into a page after load.
  SVG output is served under the same sandbox as uploaded SVG (CSP sandbox,
  X-Frame-Options), including from the page cache; HTML fragments and
  JavaScript output are not sandboxed, so escaping what a template embeds stays
  the theme author's job.

- **`dune ps` now tells a hung server from a healthy one, and finds servers
  that registered themselves.** Every listening instance is sent a `GET
  /health/live` (which shows up in its access log): to the port it registered
  when it did, otherwise to every port it listens on, counting only dune's own
  answer so a debugger's inspector port can't make a hung server look healthy.
  A blocked event loop still lets the kernel accept the connection but never
  answers it, so an instance that fails three probes in a row (3 seconds each,
  about 10 seconds in all) is shown as **NOT RESPONDING** and counted
  separately — it looks perfectly healthy to `lsof`. One failed probe proves
  nothing, and a port that speaks HTTP but not like dune gives "can't tell",
  not a hung verdict. Instances that wrote an entry to the instance registry
  are also listed even if their command line doesn't look like dune, count as
  confirmed, and show their `@dune/core` version. `dune stop --idle` also takes
  confirmed instances that are listening but not responding, once they are at
  least 2 minutes old. With the watchdog in its default mode a hung server is
  killed within seconds, so this mostly matters under `DUNE_WATCHDOG=warn`/`off`;
  a server stuck in a loop can't handle SIGTERM, so `dune stop <pid> --force` is
  how to end one.

- **Running instances now register themselves.** `dune dev` and `dune serve`
  write a small record (pid, process start time, mode, site root, title, port,
  `@dune/core` version) to `~/.dune/instances/<pid>.json`
  (`DUNE_REGISTRY_DIR` overrides the directory) and remove it on a graceful
  exit. A kill or crash leaves the file behind, so readers confirm the pid is
  alive *and* has the recorded start time (pids get reused) and delete the ones
  that fail. This is groundwork for `dune ps` to list instances from what each
  one says about itself rather than guessing from command lines and `lsof`;
  nothing reads it yet, and a registry that can't be written never stops a
  server from starting. Unix only.
- **Event-loop watchdog: a server whose main thread gets stuck no longer hangs
  silently until someone restarts it.** One synchronous loop (catastrophic
  regex backtracking, a conversion that never terminates) blocks the single
  thread that serves every request, so every URL stops answering at once, with
  nothing in the logs. `dune dev` and `dune serve` now run a small watchdog
  Worker that expects a heartbeat from the main thread every second. After 15
  seconds of silence (`DUNE_WATCHDOG_TIMEOUT_MS`; 2 minutes until the server is
  up, `DUNE_WATCHDOG_STARTUP_TIMEOUT_MS`, so a large site's initial indexing
  can't put a supervised process into a kill/restart loop) it writes a report
  to `<site>/.dune/hangs/` naming the requests that were in flight (path
  segments longer than 24 characters are cut, so tokens in URLs don't land in
  it; the newest 20 reports are kept; plus a native stack sample on macOS), logs
  the same lines to stderr, and SIGKILLs the process so a supervisor (systemd
  `Restart=`; the `dune dev` wrapper exits 137) sees a dead process instead of
  a zombie. The kill always happens: writing the report is abandoned after 5
  seconds. `DUNE_WATCHDOG=warn` reports without killing and is chosen
  automatically when the process runs under `--inspect`/`--inspect-brk` (a
  breakpoint pauses only the main thread); `DUNE_WATCHDOG=off` disables it. A
  process that is suspended and resumed (laptop sleep, Ctrl-Z) is not mistaken
  for a hang: the stall clock is monotonic and the Worker discards a gap in its
  own ticks. It kills with SIGKILL rather than `Deno.exit()` because an exit
  requested from a Worker only ends the Worker — the spinning main thread
  carries on.
- **Telling the watchdog about legitimately synchronous work.** The watchdog
  can't tell an infinite loop from a long computation, only whether the loop is
  making progress. `@dune/core/watchdog` exports two functions for code that
  blocks on purpose: `watchdogProgress()`, called per item inside a long
  synchronous loop (counts as a heartbeat; rate-limited, so cheap), and
  `watchdogGrace(ms, reason)`, a declared busy window for a single long native
  call (capped at 10 minutes, nests, expires on its own, logged each time). A
  loop that calls `watchdogProgress()` on every iteration of an unbounded loop
  looks alive forever; use it only where the loop has a natural end. Measured
  on a 4,474-page site: startup indexing and the search build never held the
  event loop for over a second, so none of Dune's own loops needed either call.
- The main thread also logs `[dune] event loop was blocked for ~N.Ns` whenever
  it was held for over a second, which shows a creeping problem before it
  becomes a hang.

- **`dune stop`** stops dune instances, with their whole process tree (including
  any other tool a `deno task` wrapper started). A target is required, so
  stopping every server on a machine always has to be asked for by name: `dune
  stop <pid>` (any process of an instance), `dune stop --port <n>`, `dune stop
  --idle` (running but not listening for at least 2 minutes — younger ones may
  still be starting; an instance whose port state is unknown, with no `lsof`,
  is never assumed idle) or `dune stop --all`. `--all` and `--idle` act only on
  *confirmed* instances: one whose own command line points at a dune site (the
  directory of the `main.ts` it runs, its `--root`, or the dune CLI's working
  directory, each holding a `config/site.yaml`). Merely running from inside a
  site directory confirms nothing, so another Deno project's `main.ts serve`
  is listed by `dune ps`, marked unconfirmed, and must be named by pid. The
  prompt shows each instance's full command line. Only your own processes are
  considered (read from the process table, no `--allow-sys` needed); without
  `--allow-run` it says what to re-run with instead of reporting no instances,
  and a kill Deno's permissions refuse is reported as such. It sends SIGTERM
  and waits up to 10 seconds for a server to drain; a process that ignores it is reported, and only `--force` escalates to
  SIGKILL. Each pid's start time is re-checked immediately before it is
  signalled, so a pid that exited and was reused while the prompt was open is
  never hit, and a signal the OS refuses is reported as such. It asks first
  (`--yes` skips the prompt; with no terminal it refuses unless `--yes` is
  given), never signals itself or its parent processes, and exits 2 for a
  usage error, 1 when a named pid/port matches nothing or something would not
  stop, and 0 otherwise. `dune ps` stays read-only and now points at it.

### Fixed

- **`dune serve` did not exit after a graceful shutdown if anything was still
  running.** On SIGTERM it closed the listener, drained, printed `shutdown
  complete`, and then just returned, so the process lived only as long as the
  event loop had work. One ref'd plugin timer (`@dune/plugin-admin`'s collab
  eviction interval, fixed in 3.1.3) was enough to keep it alive forever at 0%
  CPU with no listener — an "idle" instance that a *second* SIGTERM was needed
  to end. `serve` now exits explicitly once the drain is done (single-site and
  multi-site), so no plugin timer can hold the process open. Covered by a test
  that runs the real `dune serve`, gives it a plugin holding a ref'd timer, and
  checks that one SIGTERM ends it. (The multi-site shutdown path has the same
  change but no end-to-end test.)

- **Co-located audio and video could not seek, and would not play in
  Safari/iOS.** Media files were always answered with a full `200` body and no
  `Accept-Ranges` header, and a `Range` request was ignored. Media responses
  (both the co-located route and `/content-media/*`) now send
  `Accept-Ranges: bytes` and honour a single byte range — `bytes=a-b`,
  `bytes=a-` and `bytes=-n` — with `206 Partial Content`, `Content-Range` and a
  matching `Content-Length`. A range outside the file gets `416` with
  `Content-Range: bytes */size`; a malformed or multi-range request is ignored
  and answered in full, as before. The HTML/SVG sandbox headers are unchanged.

- **Links to co-located files on non-default-language pages 404'd.** The
  internal-link rewriter prefixed every root-relative `href`, so
  `[Download](doc.pdf)` on a German page became `/de/<route>/doc.pdf`, but
  co-located media is only served at its unprefixed route path. The rewriter
  now leaves links to the page's own co-located files untouched (matched by
  URL, so page routes like `/old-page.html` or `/pricing.json` are still
  prefixed), and the media handler also accepts `/<lang>/<route>/<file>` (stripping a
  supported-language prefix), with access gating still decided by the page
  that owns the file. Language-prefixed media links that already exist in the
  wild start working too.

- **`dune ps` missed servers started through the `dune` CLI itself.** It only
  matched the generated entrypoint (`main.ts dev|serve`), so a dev server run
  via the global shim or a checkout (`.../cli.ts dev`), via
  `jsr:@dune/core/cli serve`, or through a `deno task dev|serve` wrapper never
  showed up — on a real machine it listed 19 hung processes and missed the one
  server that was actually serving. It now matches those forms too. A bare
  `cli.ts` or `deno task` match (which could be any project) counts only when a
  `config/site.yaml` is found via `--root`, `PWD` or the live cwd.
- **`dune ps` reported "port unknown — is `lsof` installed?" for processes that
  simply weren't listening.** It now says **not listening** when `lsof` ran and
  found no open port (typically a server started on a port something else
  already held, which never exits), and "port unknown (lsof not available)"
  only when `lsof` can't be run.
- A server's wrapper, re-exec child and esbuild workers are now reported as one
  instance, found from a single process-table snapshot (no more `pgrep`), and
  `--root` on the command line is used to find the site.

- **`dune validate` and `dune content:check` reported every translated page as
  a duplicate route.** `default.md`, `default.de.md` and `default.fr.md` share a
  route by design (the index is keyed on route and language); both checks
  compared the route alone. They now compare the language too.

- **`dune content:delete` could race plugin setup.** `bootstrap()` returns
  before async plugin `setup()` finishes, so the admin plugin could still be
  creating `.dune/admin/audit` when the command returned. The command now
  waits for plugin setup first.

## [0.34.14] — 2026-10-21

### Security

- **The standard security headers were missing on every route family outside
  the content catch-all.** `X-Content-Type-Options: nosniff`,
  `X-Frame-Options: SAMEORIGIN`, `Referrer-Policy` and `Permissions-Policy`
  were applied by wrapping specific responses (content pages, static files,
  plugin `onRequest` short-circuits), so anything registered another way went
  out without them: plugin `publicRoutes`, `/health`, the `/api/*` endpoints,
  `/sitemap.xml` and `/feed.xml` carried none of the four, and the admin
  panel carried three. They are now applied by one app-wide middleware ahead
  of every route registration, so plugin routes and any future route family
  are covered by construction. A header a handler sets itself still wins.
  Hardening only — no exploit by itself — but it matters more as plugins
  serve HTML fragments and JSON. (Dune still sets no `Content-Security-Policy`;
  that is a separate question.) WebSocket upgrades and streaming (SSE)
  responses pass through unaffected.

## [0.34.13] — 2026-10-17

### Fixed

- **Redirects pointed at `http://` behind a TLS-terminating reverse proxy.**
  Redirect responses built an absolute `Location` from the request's own origin,
  which is `http://` whenever a proxy terminates TLS in front of Dune, so every
  redirect (`site.yaml` `redirects`, canonical trailing-slash redirects, legacy
  URLs) bounced through an extra `http://` hop before upgrading back to
  `https://`. Redirects now send a relative `Location`, which the browser
  resolves against the URL it actually used. `basePath` prefixing and
  query-string carry-over are unchanged.

## [0.34.12] — 2026-10-15

### Fixed

- **Plain TSX content pages were never wrapped in the theme layout.** The
  TSX renderer looked the layout up as `components/<layout>.tsx` using the
  page's `layout:` frontmatter, defaulting to `"default"` — i.e.
  `components/default.tsx`, a file no theme ships (themes ship
  `components/layout.tsx`, which every other page type uses). So a TSX page
  with no `layout:` — or with `layout: "default"`, as the docs said — always
  rendered bare: no site `<title>`, navigation, stylesheet or footer. `"default"`
  (and an omitted `layout:`) now resolve to the theme's standard
  `components/layout.tsx`; a theme that does provide a literal
  `components/default.tsx` still gets that one first, and any other name still
  loads `components/<name>.tsx`. `layout: false` is unchanged.
  Pages that export a `handler` and call `ctx.render()` are unchanged: like a
  Fresh route they own the whole page and are never wrapped.
  **Behavior change to check:** a TSX page that renders its own `<html>` but
  never set `layout: false` will now be nested inside the theme layout — add
  `layout: false` to it.

## [0.34.11] — 2026-10-15

### Fixed

- **Sites running core from JSR could not render TSX content pages.**
  `deno
  publish` rewrote the template-literal `file://` dynamic import used to
  load site-local files into a relative specifier that resolved against the
  package URL (`https://jsr.io/...`) instead of the filesystem, so every TSX
  page returned a 500 in a published release while working fine from a source
  checkout. The same rewrite broke MDX files that import local components, a
  theme's `mdx-components.ts`, and flex migrations. These now build the file URL
  first (`import(toFileUrl(absPath).href)`), which `deno publish` leaves alone.
  `scripts/lint-dynamic-imports.ts` (part of `deno task check`) now rejects the
  broken pattern so it cannot return.

## [0.34.10] — 2026-10-15

### Added

- **`dateModified` frontmatter now drives the sitemap `<lastmod>`.** A page can
  set `dateModified` (ISO date, ISO datetime, or an unquoted YAML date); the
  content index normalises it to `YYYY-MM-DD` and the sitemap prefers it over
  the file modification time. Absent or invalid values — including impossible
  dates such as `2024-02-31` — fall back to the file mtime exactly as before, so
  existing sites are unaffected. Motivation: every fresh clone or deploy resets
  file mtimes to the checkout time, so on a site migrated from another CMS most
  URLs reported one identical `<lastmod>`, which crawlers learn to distrust.

### Fixed

- **Static files and plugin assets with spaces or non-ASCII characters in their
  names returned 404.** `/static/My%20File.pdf` was looked up with its
  percent-encoding intact, so the file was never found. The path is now decoded
  exactly once, before the existing traversal checks; malformed encodings and
  decoded NUL or backslash characters are rejected, and the `theme` segment of
  `/themes/<theme>/static/…` is now covered by the traversal check too. A file
  whose name literally contains a `%XX` sequence must now be requested with the
  percent sign itself encoded (`%25`).
- **`plugin:install`, `plugin:remove` and `plugin:update` stripped every comment
  from `config/site.yaml`.** They rewrote the file through a YAML parse and
  re-serialise; they now edit only the affected text (a version specifier, or
  the added or removed list item), so comments, blank lines and quote style
  survive, and removing a plugin also removes the comment lines directly above
  it. Each edit is re-parsed and compared with the intended result before it is
  written; a layout the edit can't handle safely (for example a flow-style
  `plugins: [...]` list) exits with an error and leaves the file untouched.
- **`dune <command> --help` / `-h` ran the command.**
  `dune plugin:update
  --help` performed the update and `-h` was treated as a
  name filter. Both now print usage instead. `plugin:update` has its own usage
  text; other commands print the global help.

## [0.34.9] — 2026-10-06

### Fixed

- **`dune dev` leaked an `esbuild --service` worker on every `--watch` restart**
  (#22). The generated `dev` task runs `deno run --watch=main.ts`, and Deno's
  `--watch` restarts the program inside the _same OS process_ while watching the
  entrypoint's whole local module graph — for a workspace-linked site that
  includes all of dune's own source, so editing or switching branches in a dune
  checkout restarts every linked site's dev server in place. Each restart
  started a fresh esbuild service for Fresh's bundler without the previous one
  ever being terminated: one extra worker per restart, all children of the same
  long-running `dune dev` process, reaped only when it finally exited.
  `dune dev` now terminates its own `esbuild --service` children when the
  runtime unloads (macOS/Linux; uses `ps`).

## [0.34.8] — 2026-09-14

### Security

- **Hardened HTML/text sanitization and frontmatter escaping.** Tag-stripping
  used in search indexing and email plain-text generation used a single regex
  pass that malformed/nested markup could bypass, leaving live markup in output
  meant to be plain text — replaced with a quote-aware scanner shared with the
  existing HTML sanitizer. Email plain-text generation's entity-decoding order
  could cause an already-safely-encoded entity to decode twice, reconstituting a
  live character it was meant to represent as inert text — decode order fixed.
  Frontmatter generation (CLI content scaffolding, TSX frontmatter extraction)
  escaped quotes without first escaping backslashes, letting a trailing
  backslash in a value break out of the quoted string.

## [0.34.7] — 2026-09-13

### Added

- **`dune ps` — list dune dev/serve instances running on this machine.** Scans
  the process table for `main.ts dev`/`main.ts serve` invocations (the shape
  every generated entrypoint's `deno task dev`/`serve` runs), confirms each
  match is a real dune site by checking for `config/site.yaml` at its root, and
  reports the port(s) it's actually listening on — read from the process's own
  open sockets, not guessed from a list of common ports. Site root is resolved
  from the process's `PWD` environment variable (falling back to its live cwd)
  so a maintainer's own local-checkout dev server — which deliberately
  `chdir()`s away from the site root for Fresh's esbuild import-map detection —
  is still identified correctly; listening ports are looked up across the
  matched process and its descendants, so a JSR-resolved site (where the matched
  process re-execs into a child that holds the actual socket) still reports the
  right port. macOS/Linux only.
- **`dune doctor` — environment/runtime health checks.** Distinct from
  `dune validate` (project correctness — config/plugin/template/content checks,
  all in-process): `doctor` checks whether the site's dependency graph can
  actually resolve and boot, on this machine, right now. Default run is fast (no
  live boot): Deno version, dependency resolution (the same class of failure
  behind #2 — a proactive `deno cache` pass reformats the npm-cache-mismatch
  error into the actionable steps from #14 instead of a raw stack trace, ahead
  of `dev`/`serve` ever hitting it), and lockfile staleness (reusing
  `checkLockfileStaleness()`). `--boot` additionally spawns the site for real
  and makes a request against it — opt-in, since it's the slowest and most
  failure-prone check. `--json` for machine-parseable output.
- **`dune new --verify`.** Runs `doctor`'s fast checks automatically after every
  scaffold (no flag needed) so #2's class of bug is caught by default;
  `--verify` additionally runs the boot check. Refs #26.

### Fixed

- **`dev`/`serve`'s startup lockfile-staleness hint only checked `@dune/core`'s
  own pin.** `checkLockfileStaleness()` now also checks every other `jsr:`/
  `npm:` specifier in `deno.json`'s import map, plus every plugin/theme pinned
  in `config/site.yaml`'s `plugins:`/`themes:` lists (those are dynamically
  imported by their literal `src` string, not through the import map, so they
  needed checking separately) — a plugin whose pinned version was bumped with
  zero matching `deno.lock` entries previously produced no warning at all. Local
  (`./...`) and `https:` plugin sources are skipped, as neither gets a
  `deno.lock` "specifiers" entry. Still a fast, no-subprocess, best-effort hint
  — `dune lockfile:check`/`lockfile:sync` remain the authoritative check. Refs
  #21.

## [0.34.6] — 2026-09-11

### Fixed

- **JSR package score docs gaps.** `src/auth/authz-schema.ts`'s module doc
  comment was missing the `@module` tag JSR requires to count an entrypoint as
  documented. Seven exported symbols across `src/auth/`, `src/email/`, and
  `src/session/` had no doc comment at all — one (`mountDuneAuth`) had a stray
  duplicate comment orphaned above two private helper functions instead of
  attached to the export itself.

## [0.34.5] — 2026-09-11

### Fixed

- **301 canonicalization redirects silently dropped the query string.**
  Trailing-slash canonical redirects and legacy `+`→`-` URL redirects built
  their `Location` header from the resolver's bare site-relative path, so a
  request like `/join?success=true` was redirected to `/join/` with
  `?success=true` lost — breaking form `success_url` flags, UTM/analytics params
  on shared links missing the slash, and pagination links. The incoming
  `url.search` is now carried onto the redirect target, unless the target
  already defines its own query (e.g. a `site.yaml` redirect entry).

## [0.34.4] — 2026-09-01

### Added

- **Plugin-extensible authz schema — `DunePlugin.authzActions`.** A plugin can
  now declare its own admin-permission action (e.g. `"billing.manage"`) and gate
  a route behind it exactly the way every built-in admin route is
  (`authz.check()`), instead of reusing an existing, semantically mismatched
  permission or hand-rolling a check outside the authz system entirely.
  Relation-only (a plugin can require existing relations —
  `member`/`admin`/`editor`/`author`/`owner` — not define a new relation type).
  `bootstrap()` collects every registered plugin's `authzActions` (after
  `setup()` has run, before the site's authz system is created) and merges them
  into the schema; a name colliding with a built-in action or another plugin's
  is dropped with a logged warning, not silently merged — first declaration wins
  in registration order. `BootstrapResult` gains `authzSchema` (the site's
  actual merged schema — built-ins plus whatever plugins contributed) alongside
  the existing `authz`, which is already built against it.
  `src/auth/authz-schema.ts`'s module-level `duneAuthzSchema` constant is now
  `buildDuneAuthzSchema()`'s zero-argument output (built-ins only) — unaffected
  for any existing caller that reads it directly (tests, headless usage);
  `roleHasPermission()` gains an optional third parameter (a site's actual
  `actionToRelations` map) so the one synchronous permission-check path
  (`ResponseTransformContext.auth.hasPermission()`) resolves a
  plugin-contributed action correctly instead of only ever seeing the built-ins.
  Requires a matching `@dune/plugin-admin` change (widening `AdminPermission`
  from a closed union to accept any string) for a plugin author to actually pass
  a custom action through `withGuards()`/ `requirePermission()` without a
  type-level workaround — see that package's own changelog.

### Fixed

- **The theme loader's "failed to load template" warning fired once per request
  instead of once per process, and conflated two unrelated cases.** A missing
  template file (e.g. no custom `templates/error.tsx` — a normal, common
  configuration choice; `error-page.ts`'s tier-2 fallback handles it correctly)
  and a template file that exists but throws while importing/compiling (a real
  bug — typo, bad import, broken JSX) both hit the same `console.warn` at the
  same level. Every request that fell through to the missing-template lookup
  (every 404, for a theme with no custom error page) re-logged the identical
  line — a burst of 404/bot traffic could bury genuinely useful log output in
  noise unrelated to whatever was actually just deployed. The missing-file case
  (`Deno.stat` throwing `NotFound`) no longer logs at all; a genuine load
  failure still warns, deduped per template path per process instead of per
  request.
- **`dune lockfile sync`/`dune lockfile check` typo'd across every runtime
  message and doc comment that referenced them** — the real subcommands are
  `lockfile:sync`/`lockfile:check` (colon, matching every other CLI subcommand's
  `namespace:action` convention and `help.ts`'s own listing). The typo'd form
  doesn't exist as a command, so copy-pasting these warnings verbatim (dev/serve
  startup lockfile-staleness notices, `dune add`/`dune
  upgrade`'s post-install
  lockfile-sync failure messages, `--frozen` preflight errors,
  `lockfile:check`'s own "run this to add them" hint) failed with "Unknown
  command". Fixed in `src/cli/dev.ts`, `serve.ts`, `add.ts`, `upgrade.ts`,
  `lock-policy.ts`, `lockfile.ts`, `lockfile-resolve-helper.ts`, and
  `plugins/builtin.ts`'s doc comment.
- **A plugin's own `mount()`-registered route could never see
  `@dune/plugin-admin`'s `ctx.state.adminContext`.** Fresh 2 snapshots each
  route's middleware chain at the moment the route is registered, not
  per-request; `mountPlugins()` calls every plugin's `mount()` in registration
  order, and the built-in admin plugin is always registered _after_ every
  site-configured plugin (`bootstrap.ts` doesn't construct it until
  authz/hmac-key/history are ready) — so a third-party plugin's own guarded
  route, following the documented `withGuards()` pattern, always read
  `ctx.state.adminContext` as `undefined`, no matter how the request was
  authenticated.
- **`DunePlugin` gained a new optional `mountEarly()` hook** for middleware
  every other plugin's routes must be able to see. `mountPlugins()` now calls
  every plugin's `mountEarly()` (admin plugin first, regardless of registration
  order) in a separate pass before calling any plugin's `mount()` — which keeps
  running in registration order, unchanged, since admin's own internal
  route-finalizing work depends on that ordering (see `mountPlugins()`'s doc
  comment in `src/plugins/loader.ts`). Requires `@dune/plugin-admin` to move its
  `ctx.state.adminContext` middleware into `mountEarly()` to take effect — see
  that package's own changelog.

## [0.34.3] — 2026-08-31

### Changed

- **Built-in admin plugin pin bumped to `@dune/plugin-admin@^3.0`** (`deno.json`
  imports and `src/plugins/builtin.ts`), now that `@dune/plugin-admin@3.0.0` is
  actually published — the follow-up deferred in 0.34.2.
- **`minimumDependencyAge` now also excludes `jsr:@dune/core`**, not just
  `jsr:@dune/plugin-admin`. A same-org self-published dependency doesn't carry
  the supply-chain risk the freshness gate exists for; without this, a test
  fixture resolving the admin plugin transitively hit "Could not find version of
  '@dune/core' that matches specified version constraint" the moment core and
  plugin-admin were published within a day of each other (found while
  re-verifying this exact pin bump).

## [0.34.2] — 2026-08-31

### Changed

- **Dropped the `ROLE_PERMISSIONS`-table fallback from every core-side admin
  permission decision — `authz.check()` is now the sole authority, no
  exceptions.** `checkInlineEditPermission()` and
  `runPluginResponseTransforms()`'s `pages.update` gate previously fell back to
  a flat role table when `authz` was undefined (authz creation failing at
  startup — an in-process object construction that essentially never fails in
  practice). Both now fail closed (deny) instead of silently degrading to a
  separate, less-audited mechanism — dec-identity-unification Phase 5c's second
  half, finally closed. The site-user path to `/api/inline-edit/ws`
  (`checkInlineEditPermissionForSiteUser()`) had the same kind of fallback — a
  raw `roles[]` check for an editor-equivalent role when `authz` was undefined —
  and now fails closed too. `runPluginResponseTransforms()`'s published
  `auth.role` / `hasPermission()` now also read the _highest_ admin-tier role in
  the session's `roles[]` (`highestAdminRole()`, new,
  `@dune/core/auth/authz-schema`) instead of `roles[0]` — a merged User's
  `roles[]` can hold content-gating tags alongside the admin role in any order,
  and `roles[0]` could be a tag, silently under-privileging the synchronous
  approximation relative to what `authz.check()` had just decided. The one place
  that genuinely can't call the real async `authz.check()` —
  `ResponseTransformContext.auth.hasPermission()`, a published _synchronous_
  hook API — now reads `roleHasPermission()` (new,
  `@dune/core/auth/authz-schema`), a synchronous lookup against the same
  canonical `actionToRelations` schema `authz.check()` itself uses, instead of a
  hand-maintained mirror. `@dune/plugin-admin` no longer needs to keep its own
  `ROLE_PERMISSIONS` table in sync with this schema at all — see its own 3.0.0
  changelog entry for the corresponding removal there.
- **`ADMIN_ROLE_RANK`** exported alongside `highestAdminRole()`
  (`@dune/core/auth/authz-schema`, now also reachable via a new
  `"./auth/authz-schema"` export map entry — it previously had none, so nothing
  outside this package could actually import from it despite
  `roleHasPermission()`'s own doc already describing it as importable).
  `@dune/plugin-admin`'s `role-utils.ts` now derives its `ROLE_RANK`/
  `highestValidRole()` from this instead of keeping its own copy of the same
  three numbers — the exact "two tables kept in sync by convention" pattern the
  `ROLE_PERMISSIONS` removal was about eliminating, just spotted a second time
  during review before it could take hold.
- **The built-in admin plugin pin stays at `@dune/plugin-admin@^2.0` in this
  release, deliberately not yet bumped to `^3.0`.** `bootstrap()` resolves this
  pin via a real runtime dynamic import whenever the admin panel is enabled (the
  default) — bumping it ahead of `@dune/plugin-admin@3.0.0` actually being
  published would make every such site fail to boot the moment it picked up this
  version, since the pinned version wouldn't exist yet.
  `roleHasPermission()`/`highestAdminRole()` above are fully additive and work
  against either admin-plugin line; the `^3.0` bump ships in a follow-up release
  once `@dune/plugin-admin@3.0.0` is confirmed live.

### Added

- **A local npm-cache mismatch now gets an actionable message instead of a raw
  esbuild/Deno stack trace.** `dune dev`/`dune serve` failing with
  `[ERR_MODULE_NOT_FOUND]` or `Could not find referrer npm package` errors
  naming two different resolved versions of the same package under
  `npm/registry.npmjs.org/` (duneorg/dune#2) is a stale/corrupted local
  `~/.cache/deno/npm`, not a Dune bug — this isn't preventable from Dune's side,
  since it's not Dune's cache. The new message names the conflicting versions
  when it can and suggests `deno cache --reload`, then clearing the npm cache
  directory if that doesn't clear it.
- **`dune plugin:update`, `plugin:install`, and `plugin:remove` now accept
  `--dry-run`.** All three mutate `config/site.yaml` with no confirmation
  prompt; `plugin:update --dry-run` in particular was silently accepted and
  applied the update for real (the flag was neither recognised nor rejected).
  With `--dry-run` they compute and print what would change — version bumps, the
  added entry, the removed entries — without writing the file.

### Known limitations

- **`plugin:install` / `plugin:remove` / `plugin:update` strip `#` comments from
  `config/site.yaml`.** Their write path round-trips the file through a parse →
  mutate → re-serialize cycle, which does not preserve YAML comments. A
  hand-commented `plugins:` block loses its comments after any one of these
  commands runs. Use `--dry-run` to preview a change and then hand-edit
  `site.yaml` if you need to keep comments. A comment-preserving fix would
  require a different YAML editor and is not yet scheduled.

## [0.34.1] — 2026-08-27

### Fixed

- **`dune serve`/`dune dev` crashed on startup for any real site** (own
  `deno.json`, `@dune/core` resolved via `jsr:` — the normal production
  deployment shape) **on 0.34.0.** The site-config re-exec path resolved its own
  entrypoint one directory too shallow, landing on a file that doesn't exist.
  Only manifested for a `jsr:`-resolved load, not a local checkout, so the
  existing test suite never exercised it; a regression test now resolves the URL
  the same way the runtime does and asserts the target file exists. 0.33.1 and
  earlier are unaffected.

## [0.34.0] — 2026-08-27

### Added

- **`dune dev:link`** — reinstalls the global `dune` shim against the local
  checkout, refreshing its frozen import-map snapshot. The documented local-dev
  install
  (`deno install --global -n dune -A --import-map=deno.json
  src/cli.ts`) has
  two problems: `--import-map` doesn't resolve JSR/npm package subpaths through
  their bare-package entry the way normal `--config`-based resolution does, and
  `deno install` snapshots `deno.json` at install time regardless of flag, so it
  silently goes stale whenever `imports` change afterward. Fixed by switching
  the documented command (and this new one) to `--config`, which doesn't have
  the subpath problem. `import-map-error.ts`'s existing "missing import map
  entry" message now also detects the stale-snapshot case (the specifier is
  already in the checkout's live `deno.json`) and points at `dune dev:link`
  instead of telling someone to add an entry that's already there.
  (duneorg/dune#6)

### Fixed

- **External JWTs without an `exp` claim never expired.** `verifyExternalJwt()`
  only enforced expiry when `exp` was present; a token minted without it (or a
  leaked one) stayed valid forever. `exp` is now required and must be numeric.
- **Magic link tokens were multi-use for their full 15-minute lifetime unless
  the caller supplied a `MagicTokenStore`** — only the built-in auth routes
  wired one in, so direct library callers got replayable login links.
  `verifyMagicToken()` now defaults to a shared in-memory store, so tokens are
  single-use even without one (multi-process deployments should still pass an
  explicit KV/Redis-backed store).
- **Uploads were accepted on extension alone.** A payload renamed to `.gif` or
  `.png` passed the allowlist and could be stored and later replayed with a
  trusted image content-type. Upload handling now verifies the file's leading
  bytes against its server-derived MIME type (JPEG, PNG, GIF, WEBP, AVIF, PDF,
  and ZIP-based Office formats) and rejects mismatches.
- **The SSRF guard didn't cover several special-use IPv4/IPv6 ranges** — IETF
  protocol assignments, the TEST-NET/benchmarking/documentation ranges, reserved
  class E, the NAT64 well-known prefix, the discard-only range, and
  IPv4-compatible/embedded literals are now blocked alongside the
  previously-covered private/loopback/link-local ranges.
- **The session-userStore-plus-payments startup warning never fired.** It
  checked a `payments.enabled` field that doesn't exist on the config type
  (payments are activated by a configured `secret_key` under `site.payments`);
  the check now looks at the right field.
- **Stripe webhook parsing silently dropped body-read and JSON-parse failures**,
  and a failed `authz.addMember()` role grant was only logged via
  `console.warn`. All three now go through the structured logger, so a dropped
  `checkout.session.completed` event is actually visible instead of a paying
  customer silently never getting their role.
- **Freshly scaffolded sites pinned an outdated `@dune/core` range and were
  missing the `@std/encoding/hex` import-map entry** other core modules already
  depend on directly. New sites now scaffold with a pin matching the core
  version they were generated by and a complete import map. Existing sites are
  unaffected — `dune upgrade` still rewrites the pin the same way it always has.
- **`dune new` gave no indication why `deno task dev` failed** when the new site
  was scaffolded inside a directory covered by an enclosing Deno workspace that
  didn't list it as a member — just a bare
  `Config file must
  be a member of the workspace` error from Deno itself.
  `dune new` now detects that situation and prints the exact `workspace` array
  entry to add and where. (duneorg/dune#6)
- **The starter theme shipped no error template**, so every 404/500 on a fresh
  scaffold fell back to bare markup instead of a branded page. **The scaffolded
  blog page also declared a collection query the default template never
  rendered**, so a fresh site's blog listing was empty regardless of how many
  posts existed. `dune new` now scaffolds `templates/error.tsx` and
  `templates/blog.tsx` and points the blog page at the latter.

### Added

- **`ownershipError(user, ownerId)`** (`@dune/core/auth/api-guard`) —
  centralizes the ownership check for hand-written `mode: "owner"` CRUD routes
  (401 unauthenticated, 403 on mismatch or a malformed owner id), so it doesn't
  have to be reimplemented per handler. Generated CRUD routes already scope
  correctly on their own; this is for routes written by hand.

### Changed

- **Plugin and theme `jsr:`/`npm:` specifiers no longer require an exact version
  pin — a `^`/`~` range is accepted too.** The exact-pin-only rule
  (`assertPinnedPluginSpecifier()`, `assertPinnedThemeSpecifier()`) shipped to
  close a real gap — no version check at all — but the "exact only" shape turned
  out to structurally conflict with `minimumDependencyAge`: an exact pin names
  one version, so if that version is younger than the configured age it fails
  outright, with no older-but-still-matching version to fall back to the way a
  range allows. A site that wanted both protections (pin discipline and an age
  gate) had no way to satisfy both. `--lock --frozen` (dune's default) already
  freezes whatever version a range resolves to on first sync and refuses to
  silently re-resolve later, so drift is caught by the lockfile regardless of
  whether the declared specifier is exact or a range — the same reasoning
  already applied to `@dune/plugin-admin`'s own bootstrap import (see the
  supply-chain backlog). Requiring an exact pin on top of that bought marginal
  defense-in-depth at the cost of composability; the check is now: name _a_
  version, exact or ranged, and let the lockfile do the anti-drift work.

## [0.33.1] — 2026-08-23

### Changed

- **JSR doc-coverage: `@module` tag added to the 4 entrypoints 0.33.0 left
  without one** (`auth/mount`, `auth/types`, `auth/user-store`,
  `auth/user-store-db` — all new or touched by the identity-unification work).
  Each already had a real top-of-file comment; `deno_doc` just doesn't recognize
  it as the module doc without the tag, same cause as past doc-coverage fixes in
  this file.

## [0.33.0] — 2026-08-23

### Breaking

- **Generated CRUD create/update now require `api.writable` on any schema with
  `create` or `update` enabled — deny-by-default.** Previously every field in
  the schema was client-writable via the generated `POST`/`PUT` handlers,
  including any field an author happened to add (`status`, a custom role-like
  column, etc.); the owner field was correctly stripped, but nothing else was.
  `dune codegen`/`migrate:generate` now throws at generation time when
  `create`/`update` is enabled and `api.writable` is unset, naming the schema
  and requiring an explicit field list (or `writable: []` if the handler should
  accept no client fields). Only affects schemas the next time their routes are
  regenerated — does not run at `dune serve`/`dune build` startup, so existing
  generated routes keep working until then. 1 new test covering the
  missing-field case.

- **`ContentPageProps.siteUser` → `.user`** — dec-identity-unification renamed
  `SiteUser` → `User` / `getSiteUser()` → `getUser()` / `x-dune-site-user` →
  `x-dune-user` everywhere else on the public API; this one field (published in
  `[0.32.0]` below) predated that pass and was missed. Renamed now, one release
  after it shipped — a real, if narrow, breaking change for anyone who already
  adopted the `.siteUser` name in a TSX content page. `ctx.state.siteUser` (the
  Fresh-state key `mountDuneAuth()`'s middleware sets) is unaffected — this only
  renames the TSX content-page prop.

### Added

- **`dune users:create <email> [--role x[,y]] [--name "..."]`** —
  admin-provisioned local user accounts. Creates a `User` record directly,
  before the person has ever logged in, reusing the same `UserStore` primitive
  `users:grant-role`/`users:revoke-role` already use; an admin-tier role
  (`admin`/`editor`/`author`) syncs the `app:admin` authz tuple immediately,
  same as those commands. The record is marked `provider: "invited"`. The
  invited person's first magic-link login matches it by email and just works;
  first login via OAuth does not — the OAuth callback's account-takeover guard
  rejects an email-only match from a different provider with a 409, and there's
  no "original method" yet for a record this command creates. That's a
  deliberate scope boundary, not a bug: closed/invite-only signup (which would
  need to change the OAuth linking rules themselves) is a separate, larger
  feature. 9 new tests.

- **`DUNE_EMAIL_DEV_ALLOWED_DOMAINS`** — a safer middle ground for dev-mode
  email sends, alongside the existing unrestricted
  `DUNE_EMAIL_ALLOW_DEV_SEND=1`. When set (comma-separated domains),
  `createEmailProvider()` constructs the real provider but wraps it in a new
  `DevDomainFilterEmailProvider`: each `send()` checks every recipient's domain
  against the list — all matching sends for real, any not matching redirects the
  _whole_ message to console instead of a partial send to just the allowed
  recipients. Takes precedence over `DUNE_EMAIL_ALLOW_DEV_SEND` when both are
  set. Guards against a dev environment somehow pointed at production-like data
  (a seeded/cloned dataset, a bug) — real sends stay bounded to known-safe
  domains instead of "everyone the configured credentials can reach." 11 new
  tests.

- **A default 10-minute timeout on every background job.** A hung handler
  (infinite loop, a `fetch()` that never resolves) previously ran forever — and
  worse, left `JobState.status` stuck at `"running"` permanently, silently
  blocking every future scheduled run of that job until process restart.
  `JobDefinition.timeoutMs` overrides the default per job (readable as an
  `export const timeoutMs` from a `jobs/*.ts` file, mirroring the existing
  `schedule`/`handler` convention); `JobSchedulerConfig.defaultTimeoutMs`
  overrides it globally. A timed-out run is treated the same as any other
  handler error, unblocking future runs. New `JobContext.signal` (`AbortSignal`)
  is aborted on timeout for handlers that cooperate (e.g. pass it to `fetch()`)
  — JS has no true cancellation otherwise. 11 new tests.

- **`write_page` (MCP) now warns instead of silently writing malformed
  frontmatter.** Previously wrote raw content verbatim with zero parsing —
  broken YAML frontmatter landed on disk silently, only surfacing later at
  render/index time. Still writes exactly what was given (deliberately
  parse-and-warn, not reject — `write_page` is a trusted-agent primitive), but
  the result now includes a warning when the frontmatter block isn't valid YAML.
  3 new tests.

- **Account linking — connect an additional OAuth provider to an existing
  account.** `GET /auth/{provider}/link` (authenticated only) starts an OAuth
  flow that attaches the resulting identity to the _current session's_ account
  via new `linkedProviders` on `User`, instead of logging in as a separate/new
  one; `POST /auth/{provider}/unlink` removes a previously-linked (non-primary)
  one. `UserStore.getByProvider()` now checks both the account's original signup
  `provider`/`providerId` and everything in `linkedProviders` — implemented for
  both the local flat-file store and the `db`-backed store (a JSON column,
  matching how `roles` is already stored there — no join table needed). The
  original signup provider is never removable through this route. Closes the
  `users:create` OAuth-first-login gap from earlier in this release: an invited
  person can now log in via magic link and then connect their preferred OAuth
  provider for future visits.

  Real design decisions made along the way, not just an obvious API:
  **exact-match-wins**, not a hard error, when the provider identity being
  linked already belongs to a _different_, already-established account —
  completing that provider's OAuth consent screen is real proof of controlling
  it, so the flow logs into that account instead of erroring (redirects with
  `?dune_link=linked_elsewhere`, never leaking the other account's details).
  **Unlinking is blocked only when it would remove your last additional identity
  while magic link is disabled site-wide** — magic link needs no extra state
  (just a valid email) so it's always a safe fallback when enabled. The OAuth
  callback re-verifies the active session still matches who _started_ the link
  flow (bound via a new httpOnly `dune_oauth_link_user` cookie, unsigned like
  the existing state cookie — its security is confidentiality, not a signature),
  refusing rather than silently linking to whoever's logged in if the session
  changed mid-flow. Scoped to `userStore: local`/`db` only — `400`s under
  `userStore: session` (no persistent record to attach a link to). 26 new tests.

- **Fixed a real, pre-existing bug found while testing the above: every `POST`
  route under `/auth/*` (including the existing `/auth/magic/send`) 500'd
  whenever it had a request body.** `mountDuneAuth()`'s resolve-user middleware
  reconstructed the request twice via `new Request(fc.req,
  ...)` from the same
  original `fc.req` — a Request's body can only be the source of a
  `new Request()` once, so the second reconstruction threw "Input request's body
  is unusable" for any request with a body. Fixed by chaining the second
  reconstruction off the first (already- rebuilt) request instead of the
  original. 1 new regression test.

### Fixed

- **`roles:`-gated pages were readable through search, feeds, media, the
  navigation/list APIs, and static builds — only page HTML and
  `GET /api/pages/:path` were actually gated.** A new shared gating helper
  (`src/auth/gating.ts`) is now the single decision point: `/api/search` drops
  gated hits from the result set after querying (before pagination, so the
  response can't be used to infer how many gated rows exist); `/api/nav`,
  `/api/collections`, `/api/taxonomy/*`, and the page-list API filter through
  it; RSS/Atom feeds exclude gated pages entirely; a co-located media file (e.g.
  an attachment next to a gated page) is now resolved to its parent page and
  gated the same way before being served; and `dune build --static` excludes
  gated pages from feeds, sitemap, and the media files it copies into `dist/`.
- **External JWT mode accepted a token from any client of the same identity
  provider unless `issuer`/`audience` were explicitly configured.** Both are now
  required in `external-jwt` mode — missing either fails startup with a clear
  error instead of a silent warning.
- **An `https:` plugin specifier ran with full process privileges and no
  integrity check**, unlike `jsr:`/`npm:` specifiers, which already pin an exact
  version. Now requires an `integrity: sha256:<hex>` (or SRI-format) pin,
  verified with a constant-time comparison before the plugin is imported.
- **A plugin could register `publicRoutes` under `/api/inline-edit`,
  `/api/pages`, `/api/search`, `/api/nav`, `/api/flex`, or `/auth`** — the
  reserved-prefix list only covered the admin panel and a handful of specific
  API paths. Widened to cover every core-owned route prefix.
- **The inline-edit WebSocket accepted any path matching a filename pattern, not
  just files actually in the content index** — an authenticated editor could
  open an edit session against a frontmatter sidecar, Flex YAML, or other
  non-content file the handler would still write to. Now resolved against the
  live content index; also now rejects the upgrade outright when `Origin` is
  missing, matching the same-origin contract collab WebSockets already enforce.
- **The TSX content-page CSRF check only looked at `Origin`, silently passing
  when it was absent**, unlike the admin panel's own CSRF helper (which already
  falls back to `Sec-Fetch-Site` and `Referer`). Both now share the same check.
- **Machine-translation providers (LibreTranslate, and custom DeepL/Google
  endpoints) called `fetch()` directly**, unlike every other outbound call in
  core, which goes through the SSRF-safe `safeFetch()` — an admin-configured or
  compromised endpoint could reach loopback, RFC1918, or cloud-metadata
  addresses. All three now route through `safeFetch()`.
- **`dune plugin:install`, MCP's `install_plugin`, and `dune plugin:list` didn't
  enforce the pinned-specifier requirement** `dune serve` already rejects at
  boot — an unpinned `jsr:`/`npm:` plugin could be installed or listed (and
  dynamically imported by `plugin:list`) without ever hitting the pin check.
  Both write paths now call the same assertion `dune
  serve` uses.
- **Authz tuple files with a missing HMAC signature loaded silently when
  `DUNE_AUTHZ_HMAC_SECRET` was set**, requiring a separate opt-in
  (`DUNE_AUTHZ_HMAC_STRICT=1`) to actually reject them — an attacker able to
  write `data/permissions/*.json` could omit the signature and grant themselves
  any permission. Rejecting unsigned tuples is now the default once a key is
  configured; `DUNE_AUTHZ_HMAC_ALLOW_UNSIGNED=1` opts back into the old
  migration-friendly behavior.
- **`safeFetch()`'s SSRF protection pinned the vetted IP for `http:` requests
  but not `https:`** — the hostname was preserved for TLS/SNI, leaving a
  DNS-rebinding window between the allowlist check and the actual connection.
  HTTPS requests now dial the vetted IP directly (via a pinned
  `Deno.createHttpClient` TCP transport) while still presenting the original
  hostname for SNI and certificate validation.
- **Magic-link token redemption was check-then-act, not atomic** — two
  concurrent requests redeeming the same token could both pass the "already
  used" check before either marked it used. `MagicTokenStore.add()` now reports
  whether it newly claimed the nonce (atomic insert), and a lost race is treated
  as already-used.
- **`clientIp()` returned `"unknown"` for every request unless a trusted reverse
  proxy set `X-Forwarded-For`/`X-Real-IP`**, so session IP binding and per-IP
  rate limiting had no real signal on a plain single-process deployment.
  `Deno.serve`'s TCP peer address is now stamped onto each request at the
  boundary and used as the fallback, correctly propagated across every place
  core reconstructs a `Request` (header-stripping, hook sanitization, multisite
  rewriting).
- **`update_frontmatter` (MCP) silently corrupted a file with malformed existing
  frontmatter** instead of surfacing the problem — the parser couldn't
  distinguish "no frontmatter block" from "frontmatter present but invalid
  YAML," so `update_frontmatter` merged into an empty object and prepended a
  second, duplicate frontmatter block. The parser now reports malformed
  frontmatter explicitly, and the tool errors out instead of writing back.

## [0.32.0] — 2026-08-22

### Breaking

- **Renamed the internal user-identity header and its accessors**:
  `SITE_USER_HEADER` → `USER_HEADER`, its value `"x-dune-site-user"` →
  `"x-dune-user"`, `getSiteUser()` → `getUser()` (`@dune/core/auth/types`).
  Finishes a rename `dec-identity-unification`'s `SiteUser` → `User` pass left
  behind — every type reference was renamed at the time, but this wire-level
  name and its own duplicate copy of the constant/resolver logic (in
  `@dune/core/auth/api-guard`, now consolidated onto `auth/types.ts` as the
  single source) were not. Generated `dune codegen` CRUD routes are unaffected —
  they only ever import `requireAuth()`, not these directly.

### Fixed

- **`transformResponse` plugins (e.g. `@dune/plugin-inline-edit`'s admin bar)
  never received `page` for a site's homepage.** `runPluginResponseTransforms()`
  matched the current URL against the content index with a hand-rolled exact
  `pathname === route` check — but a folder-based homepage's own stored route is
  whatever folder maps to it (e.g. `/home`), not `/`, and only the real router's
  `resolve()` knows the "/" → home-page mapping (plus aliases and multilingual
  routing). Now takes a `resolve` callback (wired to `engine.router.resolve`)
  instead of the raw page list, so it matches identically to how the page itself
  was actually rendered. Every site's homepage was affected — inline editing
  silently never worked there. 1 new test.

- **A `data/users/*.json` record written before the `role: string` →
  `roles: string[]` migration (dec-identity-unification Phase 3/4) crashed any
  code that read `.roles` unguarded — including inside `@dune/plugin-admin`'s
  `mount()`, where an uncaught throw silently aborted the rest of admin panel
  setup (everything registered before that point still worked; every
  `adminPages`/`publicRoutes` collected after it in the same `mount()` call
  silently never registered, no visible error to a site visitor).
  `createLocalUserStore()`'s four read paths (`getById`, `getByUsername`,
  `getByProvider`, `list`) now normalize a legacy `role: string` record to
  `roles: [role]` (or `roles: []` if neither field is present) once, centrally,
  at read time — cheaper and safer than guarding every one of
  `@dune/plugin-admin`'s ~20 unguarded `.roles.includes(...)` call sites
  individually. 4 new tests.

- **`site.yaml`'s `plugins:` list had no pinning gate — a `jsr:`/`npm:` plugin
  specifier could be an unpinned caret range or bare name, unlike the equivalent
  theme specifier check.** Plugins execute with full process privileges at load
  time (`loadPlugins()`'s dynamic `import()`), so a crafted or compromised
  `site.yaml` could point at a typosquatted or unreviewed newer release with
  nothing rejecting it before that import runs. Added `src/plugins/reference.ts`
  (`assertPinnedPluginSpecifier()`, mirroring `src/themes/reference.ts`'s
  theme-specifier check) and wired it into `validateConfig()` via a new
  `validatePluginList()` — local paths and `https:` URLs are unaffected, only
  `jsr:`/`npm:` specifiers must pin an exact version. `loadConfig()` already
  throws on any validation error before plugins are ever imported, so this
  closes the gap at config-load time rather than at import time. 7 new tests.

- **`/api/inline-edit/ws` only ever authenticated via the admin session cookie,
  so `@dune/plugin-inline-edit` could not actually work without
  `@dune/plugin-admin` installed — despite the WS route itself having lived in
  core (not the admin plugin's route tree) since v0.26.0.** This was the
  known-deferred half of the inline-edit auth-decoupling item (v0.25's own notes
  flagged it explicitly at the time). The route now prefers the public-auth
  session (`src/auth/`, `getUser(req)`) set by `mountDuneAuth()` when a site has
  `auth:` configured, falling back to the admin session when it doesn't —
  today's still-common case, unchanged in behavior. New
  `checkInlineEditPermissionForSiteUser()` makes the same `pages.update`
  decision `checkInlineEditPermission()` already made for admin sessions:
  `authz.check()` when configured (the same shared tuple store admin and public
  users already sit in, post dec-identity-unification), falling back to a direct
  `roles.includes("editor" | "admin")` check — there's no `ROLE_PERMISSIONS`
  table for public-auth users, that fallback only ever made sense for admin
  sessions. 9 new tests.

- **`mountPlugins()`'s `mount()` error handler logged only the error message, no
  stack** — under `DUNE_DEV`, now logs the full stack, matching the existing
  pattern in `content/formats/mdx.ts`'s MDX render-error logging (message-only
  by default, since a stack can leak filesystem paths; full detail when an
  operator has shell access and asked for it).

- **Incoming requests could set the internal user-identity header themselves
  under some configurations.** The only code that stripped an
  externally-supplied copy of this header lived inside `mountDuneAuth()`'s
  middleware, which only registers when `site.auth` is configured — independent
  of whether `db:` CRUD routes (which read the header via `requireAuth()`) are
  in use. `createDuneApp()` now strips it unconditionally as its first
  middleware step, regardless of `site.auth`.

- **A validly configured live email provider sent real mail under
  `DUNE_ENV=dev`, exactly as in production.** `createEmailProvider()` had no
  dev-mode awareness of its own — the only dev-aware behavior lived inside
  `ConsoleEmailProvider`, which never applied once a real
  `smtp`/`resend`/`postmark`/`sendgrid` provider was configured. Now refuses to
  construct a live provider under `DUNE_ENV=dev` and falls back to the console
  provider instead, logging a loud warning. Opt out with
  `DUNE_EMAIL_ALLOW_DEV_SEND=1` for the rare case dev genuinely needs to verify
  real delivery. Outside dev, unchanged. 13 new tests.

- **`/api/inline-edit/ws` (the real-time editing WebSocket handler) also
  bypassed `authz`, missed by the admin-bar-gate fix below.** Same flat
  `ROLE_PERMISSIONS`-only `adminAuth.hasPermission()` call, in a second,
  separate spot — the literal handler `backlog.md`'s "Inline-edit: auth still
  coupled to admin sessions" entry names. Extracted the decision into
  `checkInlineEditPermission()` (`src/runtime/server.ts`, exported) —
  `authz.check()` as sole authority when configured, the flat table only as the
  narrow-case fallback — and unit-tested it directly rather than standing up a
  full WebSocket-upgrade harness. 4 new tests.

- **Inline editing's admin-bar gate bypassed the polizy `authz` system, checking
  the flat `ROLE_PERMISSIONS` table directly.** `runPluginResponseTransforms()`
  — which decides whether to inject the admin bar and keep `data-dune-*`
  inline-edit markers — called `auth.hasPermission()` straight from a
  loosely-typed `ctx.adminContext?.auth` interface, the one remaining permission
  check that hadn't been cut over to `authz.check()` (dec-identity-unification
  Phase 7 — every other admin permission check already had been, in Phase 5c).
  Added an `authz` option (`BootstrapResult.authz`, already available) that's
  now the sole authority for the `pages.update` check when configured;
  `auth.hasPermission()` is only the fallback for the narrow case where authz
  creation itself failed at startup. 4 new tests.

- **`dune migrate:roles-to-tuples` silently found zero users on every run.**
  `dataDir` was built by joining the site root into `config.admin?.dataDir`,
  producing an absolute path — but `StorageAdapter` requires paths relative to
  its own rootDir and rejects absolute ones with a `PathEscapeError`, which
  `userStore.list()`'s try/catch silently swallowed into an empty result
  (indistinguishable from "no users have roles"). This command reported "No
  users with roles found — nothing to migrate" on every real site, every time it
  ran, regardless of actual data — a real, previously-latent bug with zero test
  coverage to catch it. Fixed by making `dataDir` relative, matching the
  convention `@dune/plugin-admin`'s `mod.ts` already used correctly. Found while
  building `users:grant-role` (below), which hit the identical bug in new code
  before it was ever committed. 6 new tests — the first coverage this command
  has ever had.

- **`SQLiteAdapter` silently truncated large integers to 32 bits on read.**
  `jsr:@db/sqlite`'s `Database` constructor defaults its `int64` option to
  `false`, which the adapter never overrode — any `INTEGER` column value beyond
  32 bits (millisecond epoch timestamps included) came back from `SELECT` masked
  to its lower 32 bits, silently corrupting `createdAt` / `updatedAt` /
  `lastSeenAt` and any other large integer stored via the SQLite db tier.
  Affects every feature routed through `SQLiteAdapter`, not just user records.
  Fixed by passing `{ int64: true }` when opening the database. Found while
  adding the first test coverage for `createDbUserStore()`
  (`tests/auth/user_store_db_test.ts`, 14 tests, previously none).

- **The db-tier `UserStore` didn't translate a duplicate-email write into
  `DuplicateEmailError`,** unlike the local (flat-file) tier — a conflicting
  `create()`/`update()` surfaced a raw driver error instead. `jsr:@db/sqlite`
  turned out to give the detailed
  `"UNIQUE constraint failed: <table>.
  <column>"` message only when the
  failing call happens at a script's top level; routed through any wrapping
  function (this adapter's `query()` included), the same failure instead reports
  a generic `SQLITE_CONSTRAINT` code with no way to identify which column caused
  it, and the driver exposes no API to enable SQLite's extended result codes.
  Rather than depend on message parsing that's unreliable for one of the two
  drivers, `create()`/`update()` now re-check reality after a write fails — if a
  different row now holds the email being written, it's reported as
  `DuplicateEmailError`; any other failure is rethrown unchanged.

- **`SiteUser.create()` had a TOCTOU race that could orphan an account.**
  `create()`/`saveUser()` wrote the user record and the by-email index as two
  separate, non-atomic `storage.write()` calls, with no existence check before
  the final write. Callers in `src/auth/routes.ts` do check
  `getByEmail()`/`getByProvider()` before calling `create()`, but that
  check-then-act wasn't atomic: two near-simultaneous requests with the same
  email (a double-clicked OAuth button, two magic-link redeems racing) could
  both pass the check as `null`, both call `create()`, and the second write
  would silently win — the first `SiteUser` record still exists on disk but
  becomes permanently unreachable by email lookup, and any future login by that
  email lands on the second account instead. Added an in-process async lock
  (keyed by lowercased email) around `create()`, re-checking `getByEmail()`
  inside the lock before writing — a losing concurrent `create()` now throws a
  new `DuplicateEmailError` instead of silently overwriting the index, and both
  callers in `routes.ts` catch it and re-fetch the winner's record. The
  `db`-tier store already has a real `UNIQUE` constraint on email and isn't
  affected — this was specific to the flat-file `local` tier. Real regression
  test in `tests/auth/user_store_test.ts`: fires two concurrent `create()` calls
  with the same email and asserts exactly one account results, reachable by
  email, with no orphan.

- **`DunePlugin.publicRoutes` was only ever wired up by `@dune/plugin-admin`'s
  `mount()` — never by `@dune/core` itself, despite being a core-declared
  type.** `bootstrap()` always collected every plugin's `publicRoutes` onto
  `BootstrapResult.pluginPublicRoutes`, but nothing turned that list into live
  `app.get()`/etc. registrations unless `@dune/plugin-admin`'s
  `mountDuneAdmin()` happened to run — meaning `admin.enabled: false`, headless
  mode without an explicit `mountDuneAdmin()` call, and any `bootstrap()`-only
  tool (e.g. `dune mcp:serve`) silently dropped every plugin's `publicRoutes`,
  no error. Moved the registration logic (reserved-prefix shadowing validation
  included) into `@dune/core` itself — new `registerPluginPublicRoutes()` in
  `src/runtime/register-plugin-routes.ts`, called directly from
  `createDuneApp()`. `@dune/plugin-admin`'s `mountDuneAdmin()` now delegates to
  the same core function instead of re-implementing it, so the headless-mode
  path (calling `mountDuneAdmin()` without `createDuneApp()`) still gets
  `publicRoutes` too. A `WeakSet` keyed by the bootstrap's `ctx` makes calling
  it twice for the same bootstrap (which happens in the normal `dune serve` path
  — once from `createDuneApp()` directly, once via `mountPlugins()` →
  plugin-admin's own `mount()` → `mountDuneAdmin()`) a safe no-op instead of a
  duplicate registration.

  `DunePlugin.adminPages` is **not** part of this fix and stays
  `@dune/plugin-admin`-owned — its registration enforces each page's declared
  `permission` via the admin panel's own auth system, which core has no reason
  to depend on. Corrected the `AdminPageRegistration` type docstring, which
  previously (and inaccurately) claimed "the bootstrap process" wires it — it's
  `@dune/plugin-admin`'s `mountDuneAdmin()`, and core's own `bootstrap()`
  doesn't even collect it.

  Real end-to-end tests, not just type-checks:
  `tests/runtime/register_plugin_routes_test.ts` — a plugin route resolving
  through `createDuneApp()` alone with no admin package present at all, a
  non-GET method, the reserved-prefix rejection, and the double-call/no-op dedup
  behavior via a real `App.handler()`.

- **The admin panel's own Polizy authz instance was created based on
  `site.auth`'s (public-auth) mode/`authzStore`, not any admin-specific
  setting.** A site running `site.auth.mode: "external-jwt"` with no explicit
  `site.auth.authzStore` — a valid, common setup where an external IdP owns
  public-user roles — silently ended up with no admin-panel authz instance
  either, even though admin-user tuples (`bootstrapAdminTuples()`) are an
  unrelated identity concern from site-user tuples. `requirePermission()` would
  then silently fall back to the flat `ROLE_PERMISSIONS` table with no warning.
  Added `AdminConfig.authzStore?: "local"` (`src/config/admin-config.ts`) as the
  admin panel's own, independent setting (default `"local"`, created whenever
  `admin.enabled !== false`); `bootstrap.ts`'s admin-side authz creation no
  longer reads `site.auth` at all. Also properly typed
  `SiteConfig.auth.authzStore?: "local" | "db"` on the public-auth side
  (`src/config/site-config.ts`) — previously only described in doc-comment
  prose, read via `as any` casts everywhere — and removed a hand-duplicated
  `SiteAuthConfig` interface in `src/auth/mount.ts` that had already drifted
  from the (until now, incomplete) canonical type. Real regression test in
  `tests/runtime/bootstrap_admin_authz_test.ts`, verified to fail against the
  pre-fix code: boots a real site in `external-jwt` mode with no `authzStore`
  set and asserts `ctx.authz`/`ctx.authzAdapter` are still populated.

### Added

- **`ContentPageProps.siteUser`** — hand-written `.tsx` content pages now
  receive the resolved public-site user (or `null`) as a prop, the same `User` a
  Fresh route handler gets via `fc.state.siteUser` or a generated CRUD route via
  `requireAuth()`. Previously a TSX page had to read the internal user header
  itself to get this. Resolved once per request in `handleTsxPage()`.

- **`content` on Flex Object list/detail template props.**
  `FlexListTemplateProps` and `FlexDetailTemplateProps` (the props a theme's
  `templates/flex/{type}-list.tsx` / `templates/flex/{type}.tsx` receive) now
  carry `content?: ContentApi`, the same content-query instance already threaded
  into `TemplateProps` and `ContentPageProps` — Flex templates previously had no
  way to query the content index (e.g. to link a record to a related page). 2
  new tests.

- **`dune dev`/`dune serve` workspace-link sibling plugin packages, not just
  `@dune/core`.** Previously, running the CLI from a local source checkout only
  ever re-exec'd with dune's own (member) `deno.json`, or a temp config merging
  it with the site's — neither carries a `"workspace"` field (Deno only accepts
  one in a workspace-_root_ config), so a local checkout of
  `@dune/plugin-admin`/`@dune/plugin-orama`/etc. silently fell back to the
  published JSR package even when developing them side by side in the same
  multi-repo checkout. `resolveConfig()` now walks up from dune's own directory
  looking for an ancestor workspace root (`findWorkspaceRoot()`,
  `src/cli/local-checkout-detect.ts`), and when found, writes the merged config
  as a temp _file_ directly inside that root directory (member paths in
  `"workspace"` only resolve when nested under the config file's own directory)
  instead of an arbitrary OS tempdir, carrying the root's own member list and
  import layer through (`buildMergedConfig()`, lowest priority: root → dune →
  site). Applies even when the site has no deno.json of its own —
  workspace-linking no longer requires a site-side merge to piggyback on. 6 new
  tests, including a real `deno run --no-remote` spawn proving a `jsr:`
  specifier actually resolves to the local sibling checkout.

- **CI guard against workspace-member `@dune/core` pin drift.**
  `scripts/check-core-pin-drift.ts` checks the latest published version of every
  known sibling `@dune/*` package on JSR against this checkout's own `deno.json`
  version, failing when a pin no longer covers it — the 2026-07-16 incident
  class, where a sibling's `@dune/core` range silently stopped covering a real
  core version and Deno's workspace auto-linking (or plain JSR resolution) fell
  back to a stale published core for real runtime imports, with only a passive
  console warning. New `deno task
  check:core-pin-drift` and CI step (kept
  separate from the offline `check` task since this one needs network). 8 new
  tests for the pure parsing logic.

- **`dune users:grant-role <email> <role>` /
  `dune users:revoke-role <email>
  <role>`.** dec-identity-unification Phase
  6's CLI leg for the role-granting mechanism — grants or revokes an admin-tier
  role (`admin`/`editor`/`author`) on an existing unified `User` identified by
  email, updating `roles[]` and syncing the `app:admin` authz tuple
  `authz.check()` reads, the same two things the admin panel's
  `PUT
  /admin/api/users/:id` route already does over HTTP. For operators
  without (or before) web access: first-admin bootstrap on a headless install,
  scripted/CI-driven site provisioning, or granting access to an existing
  OAuth/magic-link account that has never had an admin-tier role. The API and UI
  legs of Phase 6's original DOD turned out to already be satisfied as an
  emergent consequence of Phase 5 — plugin-admin's `UserManager` and public auth
  now share one unified `data/users/` store, so the existing users API/UI
  already work against every account regardless of origin. 16 new tests.

### Changed

- **`AuthzLocalAdapter`'s `hasTuple()`/`findSubjects()`/`findObjects()` are now
  indexed instead of doing a full linear scan over every permission tuple on
  every call.** `decisions/dec-auth-storage.md` specified three composite-key
  indexes (subject+relation, object+relation, subject+object+relation) for
  exactly these hot paths — none of them existed; every polizy permission check
  re-scanned the entire in-memory tuple set regardless of how many tuples
  actually matched. Added three `Map<string, Set<string>>` indexes, kept in sync
  on every `write()`, `delete()`, and the initial disk-load path, with no change
  to any public method's signature or semantics. `findTuples()`/`delete()` keep
  their full-scan behavior deliberately — their filters can be genuinely partial
  in a way that doesn't map onto a single fixed composite key, which was the
  original spec's scope, not something missed here. Real tests in
  `tests/auth/authz_test.ts`: correctness across ~45 tuples spanning multiple
  relations/objects, `subjectType`/`objectType` option filtering, index
  correctness after deletes, and index correctness when a second adapter
  instance reloads the same tuples from disk. Full existing 26-test suite passes
  unchanged.

- **Renamed `AdminRole` → `Role`, `SiteUserCreate` → `UserCreate`.**
  `decisions/dec-identity-unification.md`'s Phase 3: `AdminRole` read as
  admin-scoped on its face — a likely root cause of why the public-auth
  `SiteUser` system forked into a wholly separate store from
  `@dune/plugin-admin`'s user records instead of extending them, even though the
  original project intent specced one unified user/role system from the start.
  Bare `Role` (matching Django/Rails/Laravel/WordPress convention) removes that
  false signal ahead of a later phase that unifies the two stores.
  `@dune/plugin-admin`'s equivalent `AdminUser` → `User` rename ships as a
  **breaking 2.0.0** change in that package (past its 1.0 API-stability line);
  this side is non-breaking — `@dune/core` is still pre-1.0, and
  `SiteUserCreate`/`SiteUser` aren't part of any published subpath export in the
  first place. Full 1504-test suite and `deno task check` pass unchanged —
  purely a rename, no behavioral change.

- **Unified `SiteUser`/`SiteUserStore` into `User`/`UserStore` — the first of
  three ordered sub-phases merging `@dune/plugin-admin`'s password-based admin
  accounts with public site visitors into one record and store**
  (`decisions/dec-identity-unification.md`'s Phase 5a; Phase 5b will handle the
  actual `data/site-users/` → `data/users/` data migration and
  `@dune/plugin-admin` cutover, Phase 5c the session-mechanism unification).
  `User` gained `username?`, `passwordHash?`, and `updatedAt` — the fields
  admin's pre-merge `User` had that `SiteUser` didn't. No closed `Role` union
  survives on the type: `"admin"`/`"editor"`/`"author"` are just conventional
  `roles[]` string values now, interpreted by `@dune/plugin-admin`'s existing
  rank/escalation logic rather than enforced by the type. Added
  `UserStore.getByUsername()` (both tiers). The db tier's physical table stays
  named `site_users` for now — a live db-tier deployment already has data under
  that name, and renaming it is explicitly Phase 5b's job; an additive
  `ALTER TABLE` step backfills the new nullable columns onto an existing table
  without a destructive rebuild. `@dune/plugin-admin`'s own `User`/`UserManager`
  are untouched in this step. 6 new tests for the added fields/method; full
  1510-test suite and `deno task check` pass.

- **`UserStore.update()` now accepts `email`**
  (`decisions/dec-identity-
  unification.md`'s Phase 5b). A real gap found
  mid-cutover of `@dune/plugin-admin` to this store: its existing PUT
  `/admin/api/users/:id` route already let operators change a user's email, but
  the store never supported it — email is the by-email index key on the local
  tier, so changing it wasn't a simple field write. Local tier: lock-protected
  the same way `create()` is, throws `DuplicateEmailError` on conflict with
  another user, cleans up the stale index entry for the old address. Db tier:
  column added to the `UPDATE`; no `DuplicateEmailError` translation there yet,
  matching `create()`'s existing (pre-existing, not newly introduced) gap on
  that tier. Added `./auth/types`, `./auth/user-store`, `./auth/user-store-db`
  subpath exports so `@dune/plugin-admin` has real public-API access instead of
  reaching into `src/` internals. 3 new tests. Full 1513-test suite and
  `deno task check` pass.

- **`mountDuneAuth()`'s public-auth `UserStore` now points at `data/users/`
  instead of `data/site-users/`, completing Phase 5b's store cutover.** There's
  no migration for the old location — `data/site-users/` is pre-1.0 and
  unreleased, so it never accumulated real-world data; the public side just
  switches directly to the unified directory. `data/
  users/` on an _upgrading_
  install still has old-shape admin accounts (`role` field, no
  `provider`/`lastSeenAt`, no `by-email/` index) — reshaping those is the new
  `dune migrate:users` CLI's job. It's idempotent, supports `--dry-run`, and
  detects (with a warning, not a silent pick) accounts that share an email —
  admin accounts never had uniqueness enforcement before this cutover, unlike
  site users since Phase 0. `migrate-roles-to-tuples`/`migrate-auth-to-db`
  updated to read from `data/users/` too. 8 new tests for the migration command.
  Full 1521-test suite and `deno task check` pass.

- **Unified admin and public-site sessions onto one mechanism, completing Phase
  5 (`decisions/dec-identity-unification.md`).** Public auth sessions had their
  own hand-rolled, file-only implementation (`SiteSessionManager`) — a second,
  independently-maintained stack with no KV/Redis support, unlike admin
  sessions. `AdminSession` → `Session` (bare name, matching the `User`/`Role`
  precedent — no longer admin-specific), gained `embeddedUser?: User` for public
  auth's `userStore: "session"` mode. New
  `createSessionManager(store,
  lifetimeMs)` factory in `@dune/core/session` —
  the actual shared mechanism, not just a shared type. `mountDuneAuth()`'s site
  sessions now go through `createSessionStore()` + this factory, reading
  `system.session_store` the same way admin sessions already do — site sessions
  on Deno Deploy or behind a load balancer now actually work via KV/Redis, which
  they never could before. The hand-rolled `SiteSessionManager`/`SiteSession`
  are gone entirely. 9 new tests. Full 1530-test suite and `deno task check`
  pass.

---

## [0.31.7] — 2026-08-13

### Fixed

- **`@self.children` collections returned nothing on folder-index pages** (e.g.
  `/arbeitswelt/`). The route's own trailing slash plus the code that appends
  one for the child-route prefix produced a double slash that never matched a
  real route.
- **`dune generate:theme` produced a theme that failed `deno check` and never
  rendered a title or body.** The generated `default.tsx` imported a `PageProps`
  type `@dune/core` doesn't export, and read `page.title`/ `page.html` — neither
  exists on the real `TemplateProps.page` (title is under
  `page.frontmatter.title`; the rendered body is the separate `children` prop,
  not a page field).
- **`dune generate:form`/the MCP `scaffold_form` tool write to
  `forms/{name}.yaml`**, matching what the form-serving runtime (`loadForm()`,
  backing `GET`/`POST /api/forms/:name`) actually reads. Previously wrote to
  `schemas/{name}.yaml`, which that runtime never read — every generated form
  404'd. If you generated a form on an older version, move it from
  `schemas/{name}.yaml` to `forms/{name}.yaml` by hand.
- **`mountDuneAuth()` is exported from `@dune/core/auth/mount`** and auto-wired
  into `createDuneApp()` whenever `site.yaml` configures `auth:`. Previously it
  had no public export path at all, so a configured `auth:` block silently had
  no effect — `ctx.state.siteUser` stayed `null`, no `/auth/*` routes existed.
  Gated strictly on `auth:` being present: an unconfigured site sees no behavior
  change. New `DuneAppOptions.mountAuth` (default `true`) opts out;
  `dune build
  --static` passes `mountAuth: false` automatically, since a
  static build has no request flow to serve `/auth/*` from. Headless-mode sites
  continue to call `mountDuneAuth()` themselves.
- **`dune new`/`dune update:skills` install `.claude/skills/README.md`**
  alongside the topic skill files when run against a published `jsr:@dune/core`
  — it was missing from the remote-install allowlist.
- **`dune new` writes a `theme:` block into `config/site.yaml`.** Previously a
  fresh scaffold had no `theme:` config, so it silently fell back to a
  nonexistent `"default"` theme and rendered through a bare unstyled fallback.
  That fallback path now also logs a warning (deduped by template name) whenever
  a site's `theme.name` doesn't resolve.
- **MDX pages support GFM** (tables, strikethrough, task lists, autolinks) via
  `remark-gfm`. Plain `.md` pages already supported it through `marked`; MDX was
  the one format that didn't.
- **`collection:` blocks and `Collection.order()` default to ascending order for
  every `by` value except `date`.** `date` still defaults to newest-first; other
  fields (`title`, folder-prefix `order`, etc.) previously defaulted to
  descending too.
- **`dune build --static` reports a page with a broken MDX body as a build
  error**, instead of writing the rendered error placeholder to `dist/` and
  counting it as a success.

### Added

- **`dune content:check --render`** — opt-in pass that compiles every
  `.md`/`.mdx` page body and reports render failures, not just frontmatter
  issues. Off by default (renders the whole site, slower than a plain check).
- **`onCollectionResolved`, `onBeforeRender`, `onMarkdownProcess`,
  `onMarkdownProcessed`, `onMediaDiscovered`, `onCacheHit`, `onCacheMiss`,
  `onApiRequest`, `onApiResponse` now fire.** `onCollectionResolved`,
  `onMarkdownProcess`/`onMarkdownProcessed`, and `onApiResponse` honor
  `setData()` to replace the resolved collection, rewrite Markdown before/after
  compilation, or replace the API `Response` outright. `onBeforeRender` fires
  with the fully-assembled template props right before rendering and also honors
  `setData()`. `onRouteResolved`, `onPageLoaded`, `onAfterRender`, `onResponse`
  remain declared but intentionally unfired, documented as such directly on the
  `HookEvent` union in `src/hooks/types.ts`: route/page resolution happens in
  one step with no intermediate data to fire from, and after-render/response
  hooks would need buffering every response body into memory — a cost paid on
  every request whether or not anything's listening — since Fresh's `render()`
  returns a `Response` directly, not an HTML string.
- **`HookContext.content`, `JobContext.contentApi`, and
  `TemplateProps.content`/`ContentPageProps.content`** expose the same
  `ContentApi` (`.pages()`, `.page()`, `.search()`, `.taxonomy()`) across hooks,
  jobs, and templates/TSX pages. `HookContext.content` is `undefined` for the
  hooks that fire before `bootstrap()` finishes (`onConfigLoaded`,
  `onStorageReady`, `onContentIndexReady`, `onSearchRecordsCollect`,
  `onSearchEngineCreate`) and for the lightweight `HookRegistry` instances
  `content:create`/`migrate:*
  --fire-hooks` build outside a full
  `bootstrap()`; populated for every other hook. `JobContext.contentApi` is
  always populated (jobs only run post-bootstrap) alongside the existing,
  unchanged `JobContext.content: DuneEngine`. `TemplateProps.content`/
  `ContentPageProps.content` are optional on the type — a couple of no-theme
  fallback paths skip templates entirely — but populated on every normal render.

---

## [0.31.6] — 2026-08-02

### Added

- **`content:create`/`content:delete` fire `onPageCreate`/`onPageDelete`.**
  These are single, explicit, human-invoked page mutations — the same conceptual
  action as creating/deleting a page through the admin UI, which already fired
  these hooks. `content:delete` reuses the hook registry from the `bootstrap()`
  call it already makes to resolve the route.
- **`migrate:from-{grav,wordpress,markdown,hugo} --fire-hooks`** opts into
  firing `onPageCreate` per imported page. Off by default: a bulk import running
  per-page hooks (webhooks, derived-content regeneration) is far more likely to
  be an unwanted surprise than a wanted feature.
- **`DuneEngine.indexErrors`** exposes `buildIndex()`'s per-file parse errors,
  which previously went nowhere past a debug-log line. `dune
  validate` now
  reports each as a "content" category error finding;
  `dune
  content:list`/`content:check` surface them too.
- **CI now runs `deno task check`** on PRs and pushes to `main`. The
  `lint-dynamic-imports` guard (shipped in v0.25) had never actually run in CI —
  the only workflow triggered on tag push and only ran `deno publish`.

### Fixed

- **`dune serve` now starts the workflow scheduler's polling loop.**
  `@dune/plugin-admin`'s scheduled publish/unpublish/archive feature has always
  supported scheduling, cancelling, and listing pending actions — the admin
  panel's UI and API routes all worked. But nothing ever executed a due action:
  a page scheduled to publish next Friday would sit there forever, silently,
  with no error anywhere. `serve` now starts the scheduler after
  `createDuneApp()` populates `adminContext`, exactly like it already does for
  the unrelated background-jobs scheduler. Requires `@dune/plugin-admin` ≥1.1.4
  (see that package's changelog).
- **A content file with malformed frontmatter was silently dropped from routing,
  search, and the sitemap** with zero signal beyond a debug log —
  `dune validate` reported a clean pass with a silently-shrunk page count.
- **gray-matter's content-keyed cache could make a broken file "heal" itself
  after the first encounter in a process's lifetime.** It caches its mutable
  result object _before_ parsing the YAML block, only when called without an
  options argument — a parse that throws still leaves the half-populated object
  cached, so a second parse of the identical string (e.g. two `bootstrap()`
  calls in the same process) silently returns the cached object instead of
  re-throwing. Both content format handlers now pass an explicit (empty) options
  object, bypassing the cache entirely.

### Changed

- **`@dune/testing`'s stale `@dune/core@^0.25` pin bumped to `^0.31`** — the
  last workspace member still on the old range; the others were already current.

---

## [0.31.5] — 2026-08-02

### Added

- **`AdminServicesContext.hooks`** — admin-service factories that write content
  outside the standard admin CRUD routes (e.g. a real-time editing session)
  previously had no path to the hook registry at all, so
  `onPageCreate`/`onPageUpdate`/`onPageDelete` never fired for edits made
  through such a service — the admin CRUD routes fire these inline themselves,
  but a service instantiated via `adminServices()` had no other way to. Now
  exposes the engine's `HookRegistry` so those factories can fire the matching
  event themselves after a successful write.

## [0.31.4] — 2026-08-02

### Fixed

- **`t(key, fallback)` never honored an explicit fallback.** The theme UI-string
  translator returned the key itself on a miss with no way to opt into anything
  else, so every theme's local `tr(key, fallback)` wrapper — written assuming
  `t(key)` returned nullish on a miss so its own `?? fallback` could kick in —
  had dead fallback logic. Practical symptom: raw locale keys (e.g.
  `"cta.learn_more"`) rendering verbatim on real pages instead of the intended
  text. New contract, centralizing what had been 6 duplicated
  `(key) => strings[key] ?? key` closures into one `createTranslator()` helper:
  `t(key)` with a match returns it, unchanged; `t(key, fallback)` with no match
  returns `fallback`, no warning — the normal, expected path while a locale file
  is incrementally filled in; `t(key)` with no match and no fallback warns once
  per distinct key (deduped, not per render) and renders the raw key outside
  production, or an empty string when `DUNE_ENV=production`. Also formally
  documents `t` on `TemplateProps` (it was always passed at render time but
  never part of the typed contract) and threads a real translator into the error
  page's bare-layout fallback path, which previously rendered with no `t` at
  all.

## [0.31.3] — 2026-07-23

### Fixed

- **`dune theme:install` didn't resolve a theme's declared `parent:`.** A theme
  can extend another via `parent: {name}` in `theme.yaml`, but the loader only
  resolves that reference against a package already registered under that exact
  name in `site.themes` (or a local `themes/{name}/` dir) — `theme:install`
  never populated that, so installing a theme whose parent wasn't already
  installed left the inheritance silently unresolved at runtime (e.g. `sirocco`
  → `dune-minimal`). Now walks the parent chain and installs any missing
  ancestor, recursing through multi-level chains, idempotent on repeat installs.
  There's no recorded "install source" for a parent slug, so one is derived by
  convention: a sibling package directory (`theme-{parent}` next to the child's
  own package dir) for local path installs, or a same-scope `theme-{parent}` JSR
  package resolved to its latest published version for remote installs. Fails
  with an actionable error if the sibling directory doesn't exist or the JSR
  parent isn't published yet.

## [0.31.2] — 2026-07-21

### Added

- **`--env-file[=path]` flag for `dune dev`/`serve`.** Off by default — loads a
  simple `KEY=VALUE` dotenv file into the process environment before any
  plugin/config loading reads it, so a plugin needing a secret (e.g.
  `plugin-meilisearch`'s `MEILI_API_KEY`) doesn't silently get no value when
  running `dune dev` directly instead of through a wrapper that manually exports
  a project's `.env`. A value already set in the environment always wins over
  the file; an explicitly-requested file that doesn't exist is a hard error.
- **`SearchOptions` gains `offset`, and `/api/search`/the SSR `/search` route
  gain `offset`/`hasMore`/`system.search.page_size`.** Lets a caller page
  through a result set instead of only ever getting the first page. `hasMore` is
  computed by fetching one extra result and slicing it off, so "is there another
  page" is knowable without a separate total-count query. `page_size` sets a
  site-wide default for both routes, applied identically once set; unset, the
  existing defaults are unchanged (20 for `/api/search`, 50 for the SSR page).
  `SearchEngine.search()`'s return type is unchanged.

### Fixed

- **A site's `minimumDependencyAge` setting was silently dropped from the merged
  config used for `dune dev`'s re-exec.** `buildMergedConfig()` only copied
  `imports`/`scopes`/`compilerOptions`/`unstable`/`nodeModulesDir` into the temp
  workspace-root config — a site pinning a package to an exact version and
  declaring a `minimumDependencyAge` exclude for it kept getting rejected as
  "too new" under `dune dev`, since the process that actually ran the freshness
  check never had the exclude at all.

## [0.31.1] — 2026-07-20

### Added

- **`SearchEngine.search()` accepts `filter`/`sort` options, and an optional
  `facetCounts()` method** — the built-in in-memory engine implements both.
  `filter` narrows results to a single `field=value` match (`template`/
  `language`, or any facet field declared via `system.search.facets` in
  `site.yaml`); `sort` orders by `"relevance"` (default) or `"date"`.
  `facetCounts(query, field)` returns a value→count map across all matches,
  independent of `limit`/`filter` — used to render facet tabs with counts.
- **`GET /api/search` and the built-in `/search` page** gained `sort` and `type`
  query params (`type` filters on the `subtype` facet field) and a `facets`
  field in the response/template props. See
  [Search](docs/content/07.reference/04.search) for details.
- **`SearchFilter`, `SearchOptions`, `FacetCounts`** exported from
  `@dune/core/search` for plugins implementing an alternative `SearchEngine`
  (e.g. `@dune/plugin-meilisearch`).

## [0.31.0] — 2026-07-17

### Added

- **`CORE_VERSION` and `CORE_INSTANCE`** exported from `@dune/core/plugins` —
  identify which `@dune/core` module instance a plugin's own dependency
  resolution landed on. `CORE_INSTANCE` is a reference sentinel, compared by
  identity rather than version string, so it catches a same-version dual-load
  (e.g. a site running core from a local path while a plugin resolves it from
  JSR) that version comparison alone would miss.
- **Boot-time core-instance handshake for the admin plugin.** After bootstrap's
  dynamic import of `@dune/plugin-admin`, compare the sentinel the plugin
  resolved (re-exported by plugin ≥1.1.3) against this process's own. On
  mismatch, warn loudly with both versions and a hint — never fail the boot,
  since a dual-core process degrades subtly rather than catastrophically.
  Plugins that predate the handshake exports are skipped (no warning). Should
  never fire once the plugin's floating `@0` core range ships; this is the
  tripwire for the day that silently stops being true.
- **The section registry is now exposed on `BootstrapResult`.** Plugins can read
  `sections` from the injected `AdminContext`/bootstrap result instead of
  importing the module-level singleton directly, avoiding a split-registry
  surface when a plugin resolves a different core copy than the host site (see
  the handshake above).

### Changed

- **`polizy` dependency bumped `0.2.0` → `0.6.0`** (the stale pin was 4 minor
  versions behind npm). Audited every 0.3.0 breaking change against dune's
  actual usage before bumping: no Prisma adapter (dune uses its own
  `AuthzLocalAdapter`/`AuthzDbAdapter`), no `throwOnMaxDepth` usage, no
  `fieldLevelObjects`/`#` ids, exactly one group relation and zero hierarchy
  relations, and no dangling relation/action refs in `duneAuthzSchema`. The one
  real gap: polizy 0.3+ stops writing to `console` unless a `logger` is passed —
  `createDuneAuthSystem` now wires in dune's existing structured logger.

## [0.30.1] — 2026-07-17

### Fixed

- **`dune migrate:entrypoint` silently dropped any flags a site had customized
  on its old `dev`/`build`/`serve` tasks** (e.g. a non-default `--port`,
  `--frozen`) — the new task string replaced the old one wholesale instead of
  preserving anything after the subcommand name. A site's `serve` task could go
  from `... cli serve --port 8080 --frozen` to a bare
  `deno run -A main.ts serve` with no signal that flags had been lost short of
  noticing the server came up wrong. Extra args are now extracted from the old
  task string and appended to the new one. **Sites that already ran
  `migrate:entrypoint` under 0.30.0** are not self-healed by this fix or by
  re-running the command — the idempotency check only looks for `"main.ts"` in
  the task string, and the pre-migration task (the only place the dropped flags
  existed) has already been overwritten. If that's you, recover the flags from
  git history (`git log -p -- deno.json`, the commit before the migration) and
  re-apply them by hand.

## [0.30.0] — 2026-07-17

### Added

- **`dune migrate:entrypoint`** moves an existing site from the re-exec path
  onto the generated `main.ts` entrypoint pattern: writes `main.ts`, merges in
  any of dune-core's runtime import-map entries the site is missing, and
  rewrites `dev`/`build`/`serve` tasks (and `.mcp.json` if present) to invoke it
  directly. Idempotent; refuses to touch a hand-edited `main.ts`; `--dry-run`
  previews without writing. Run `dune
  validate` and soak-test a site after
  migrating before doing the rest of a fleet — see
  `claudedocs/plan-site-entrypoint.md`'s migration runbook.

### Changed

- **`dune new` now scaffolds a generated `main.ts` site entrypoint** and points
  `deno.json`'s `dev`/`build`/`serve` tasks and `.mcp.json` at it directly
  (`deno run -A main.ts <command>`), instead of the global `dune` shim or a
  `jsr:@dune/core@X.Y.Z/cli` re-exec. The site's own `deno.json`/`deno.lock` now
  govern the process natively — no re-exec, no synthesized temp config, no
  two-process resolution to keep consistent. `main.ts` is a one-liner
  (`import { cli } from "@dune/core/cli"; await
  cli({ root: import.meta.dirname });`)
  — treat it as generated, not a place to customize; `dune upgrade` will refuse
  to touch it if its contents diverge from the template. The scaffold's import
  map now also includes dune-core's own internal runtime dependencies
  (previously supplied for free by the re-exec's config merge — see
  `claudedocs/plan-site-entrypoint.md` for the full design and cost breakdown).
  Existing sites are unaffected until migrated via `dune
  migrate:entrypoint`;
  the old re-exec paths still work.
- **`dune serve --frozen` is reverted to opt-in.** 0.29.0 briefly made it the
  default (see below) but that shipped a live regression: Deno's `--frozen`
  validation, at least as observed on Deno 2.7.14, refuses to boot against a
  lockfile containing entries only reachable through the built-in admin plugin's
  variable-argument dynamic import — even a lockfile `dune lockfile sync`
  reports as complete. Every site with the admin plugin enabled (the default)
  failed to start under the 0.29.0 default. Root cause is unresolved and most
  likely implicates Deno's npm dependency hoisting being computed globally
  rather than scoped to what's statically reachable; see
  `src/cli/lock-policy.ts`'s module doc for the investigation.
  **`@dune/core@0.29.0` is yanked on JSR — do not deploy it.** Sites already
  pinned to it are unaffected by the yank itself (JSR yanking only removes a
  version from search/latest resolution) but should not enable
  `--frozen`/`DUNE_FROZEN=1` on `serve` until this is resolved.

## [0.29.0] — 2026-07-16 (yanked — see Unreleased above)

### Changed

- **`dune serve` now enforces `deno.lock` at the Deno runtime level by default**
  and fails closed — with a pointer to `dune lockfile sync` — when the lockfile
  is missing or out of date. Opt out with `--no-frozen` or `DUNE_FROZEN=0`; opt
  other commands in with `--frozen` or `DUNE_FROZEN=1`. Previously the CLI's
  internal re-exec dropped all Deno-level lockfile flags, so no invocation
  pattern of `serve` had real enforcement. Sites deploying with `serve` should
  run `dune lockfile check` before upgrading and sync/commit `deno.lock` if it
  reports gaps.
- **No dune command implicitly writes `deno.lock` anymore.** When lockfile
  enforcement is off, the CLI's re-exec now runs with `--no-lock` instead of
  letting Deno auto-discover and rewrite the site's lockfile as a side effect of
  module resolution — previously the recommended
  `deno run --config=deno.json jsr:@dune/core/cli serve` pattern silently
  dirtied `deno.lock` on server working trees. `dune lockfile sync` is the only
  thing that writes the lockfile.

### Fixed

- **`dune serve --frozen` was inert.** The flag was documented and forwarded but
  never parsed, so it neither enabled the app-level staleness check nor any
  runtime enforcement. It now enables full Deno-level enforcement (and is the
  default for `serve` — see Changed).
- **`dune lockfile sync` didn't record the built-in admin plugin's
  dependencies**, so a synced lockfile still failed `--frozen` the moment the
  server loaded the admin plugin (enabled by default). The admin plugin is
  loaded via a dynamic import Deno's graph builder can't follow statically; the
  sync discovery now reports it explicitly for admin-enabled sites.
- **The lockfile staleness hint misfired on caret version ranges.** The
  pre-start check compared the site's `@dune/core` import string against
  lockfile keys exactly, but Deno stores a canonicalized form (`^0.28` as
  `0.28`), so freshly scaffolded sites were reported stale even with a complete
  lockfile. The check now matches at the package level.
- **Monolingual sites' homepage was sitemapped at its literal route** (e.g.
  `/home`) instead of `/`, even though that's where the content is actually
  served — the homeSlug-to-`/` collapse only applied on the multilingual branch
  of `pageToUrl`. Exclude patterns with a trailing slash (`/posts/`) also
  matched zero routes instead of behaving like `/posts`; both now normalize.
- **The home-route collapse still didn't fire for directory-index home pages**
  (e.g. `01.home/default.md`), the common shape for a homepage — those pages get
  a trailing-slash route (`/home/`) that didn't exact-match the
  trailing-slash-free `homeRoute` the collapse compared against.

## [0.28.4] — 2026-07-16

### Security

- **Role-gated content pages could be served from the shared page cache to
  unauthenticated visitors.** The cache wasn't partitioned by authorization, and
  its one bypass signal only covered admin-panel sessions, not the separate
  site-user (member) auth system that `roles:`-gated pages rely on. Gated pages
  are now excluded from both the cache read and write paths (derived from the
  content index, so it holds regardless of authentication method) and get
  `Cache-Control: private, no-store`.

### Fixed

- **`dune validate` flagged TSX content pages' template as a missing theme
  template.** The 0.28.3 fix that made the template check walk a theme's parent
  inheritance chain only excluded `"default"` from the templates-used set, not
  `"self"` — the sentinel value a `.tsx` content page's template resolves to
  (the page is its own template). Any site with a TSX content page failed
  validation looking for a theme template literally named `"self"`.

---

## [0.28.3] — 2026-07-14

### Fixed

- **Declarative collection pagination didn't actually paginate.**
  `buildCollection()` computed `page`/`pages`/`hasNext`/`hasPrev` from
  `pagination.size`, but item slicing used the unrelated `offset`/`limit` fields
  (which default to 0/total) — every paginated collection returned the full
  unsliced item list while `hasNext` reported as if a next page existed, so no
  theme's "Older" pagination link ever changed what was rendered. There was also
  no route-level handling for a `/page:N` segment, so even correct slicing
  couldn't have known which page a request was for. Both are fixed: item slicing
  now derives from `pagination.size` and the requested page number, and a
  trailing `/page:N` segment is now resolved before routing.
- **`dune validate`'s template check ignored theme inheritance.** A theme that
  inherits a template from its parent via `theme.yaml`'s `parent:` field
  rendered correctly at request time, but `validate` only checked the active
  theme's own `templates/` directory and reported the inherited template as
  missing — a false-positive failure that could block a release's CI gate for a
  perfectly valid site. Now delegates to the same parent-chain resolution the
  runtime template loader already uses.

## [0.28.2] — 2026-07-08

### Added

- **`dune dev`/`dune serve` warn when silently locked into the published
  package.** `deno run jsr:@dune/core/cli` only workspace-links the entrypoint
  when `--config` explicitly names (an ancestor of) the workspace root — without
  it, the CLI silently ran the published `@dune/core` forever even with a usable
  local workspace checkout on disk. A filesystem walk-up check now warns in that
  case; it only fires when a real local checkout would have been usable, so
  ordinary end users running an installed `dune` never see it.

## [0.28.1] — 2026-07-07

### Fixed

- **`jsr:@dune/plugin-admin` dynamic import specifiers were bare** (no version
  constraint), unlike the equivalent import-map entry. These specifiers are
  intentionally non-literal strings (to avoid a publish-time circular dependency
  between `@dune/core` and `@dune/plugin-admin`), which meant nothing pinned
  them to a version — a fresh environment with no matching `deno.lock` entry had
  no guarantee of resolving the latest published `@dune/plugin-admin`. Both call
  sites now pin `@^1.0`, matching the import map, and a static regression test
  asserts the specifiers aren't bare.

## [0.28.0] — 2026-07-07

### Added

- **Per-page `theme_config:` frontmatter override.** Pages and sections can now
  override theme config for themselves and their descendants, resolved the same
  way as the existing `collections:` frontmatter feature: site-level config,
  shallow-merged with the nearest ancestor section's override, shallow-merged
  with the page's own override. Wired into both markdown and TSX content pages —
  search and error pages intentionally stay on site-level config since they
  render synthetic non-tree pages.

### Changed

- **`data/theme-config.json` is now namespaced by theme name**
  (`{"caravan": {...}, "blox": {...}}`), so `switchTheme()` reloading the file
  for a new theme no longer risks another theme's settings being wiped on the
  next admin save (`@dune/plugin-admin`'s save handler was updated to match).
- The in-process page cache is now invalidated on `rebuild()` and on the
  `onCacheInvalidate` hook, since stale cached HTML would otherwise mask both
  ordinary content edits and the new section-level theme-config overrides.

## [0.27.0] — 2026-07-05

### Removed

- **`src/cli/bootstrap.ts` and `src/cli/fresh-app.ts` re-export shims.** These
  moved to `src/runtime/bootstrap.ts` / `src/runtime/server.ts` in v0.26 and
  were kept as shims for one minor version, as planned. The
  `@dune/core/bootstrap` and `@dune/core/fresh-app` subpath exports are
  unaffected — they already pointed at the new runtime files. Anything importing
  the old `src/cli/` paths directly needs to switch to `src/runtime/`.
- **`SessionStoreOptions.lifetime` / `LocalSessionStoreConfig.lifetime` / the
  `lifetime` param on `createSiteSessionManager`** (seconds, deprecated since
  v0.26). `lifetimeMs` (milliseconds) is now the only accepted field. The YAML
  `session_store.lifetime` config field (seconds) is unaffected — that
  conversion happens elsewhere and was never deprecated.
- **`getContent()` / `initContent()`** — the content-API singleton. Headless
  Fresh routes now reach the content API via `ctx.state.contentApi`, wired by a
  small piece of middleware in `main.ts` (`mountDuneAdmin` callers add one
  `app.use()` line; see the headless-mode guide). This is strictly better than
  the singleton it replaces: it works correctly in multi-site setups (each
  site's own middleware sets its own `contentApi`, no shared global), and in
  tests. `createContentApi()` and `BootstrapResult.contentApi` are unaffected —
  they were already the preferred path since v0.26.

### Added

- **JSR/npm theme packages.** Themes can now be installed as version-pinned
  packages via a `themes:` registry entry, with package-aware loader
  inheritance, static asset serving, and `theme:*` CLI commands, alongside the
  existing local-override and ZIP-install theme mechanisms.
- **Async template components.** Fresh's `ctx.render` renders synchronously, so
  an `async function` template component previously produced a silently empty
  page. `resolveTemplateVNode()` now invokes and awaits async-function templates
  before handing the vnode to the renderer, applied at every top-level template
  render site.
- **`navAll` in `TemplateProps`.** The full ordered page index (depth, order,
  parentPath — the same data as `/api/nav`) is now available to templates, so
  docs-style themes can server-render sidebar filetrees and prev/next links
  instead of fetching `/api/nav` client-side. The existing `nav` (top-level
  only) is unchanged.
- **`translations` in `TemplateProps`.** Lists the languages the current page
  actually exists in, with the language-prefixed URL for each (respects
  `include_default_in_url`), backed by a new `RouteResolver.getTranslations()`
  helper. Powers language-switcher UI in themes. Empty on single-language sites.
- **Named collections map on page frontmatter.** Pages can declare a
  `collections:` map (name → collection definition) in frontmatter; each entry
  resolves independently and templates receive them as
  `props.collections: Record<string, Collection>`. Enables block-based landing
  pages that show several distinct page lists.
- **`content.src` config field.** Mirrors `theme.src`: content can now point at
  an arbitrary local path instead of a subdirectory under the site root, via a
  separately contained storage adapter that never widens the site's own storage
  boundary. Useful for multisite setups sharing one content source across many
  sites without symlinks.
- **Theme-declared MDX sanitizer allowances.** Themes whose MDX components emit
  markup outside the sanitizer's default allowlist (`aside`/`section`/
  `svg`/custom elements, `role`/`aria-*` attributes) can now declare a
  `sanitize` export widening just the tag/attribute allowlist their components
  need, instead of sites having to set `trusted_html: true` and disable MDX
  output sanitization entirely.
- **Multisite `path_prefix` base-path support.** Prefix-routed sites
  (`path_prefix: /docs`) previously had the prefix stripped from incoming
  requests but never re-added to anything the site generated — nav links, theme
  static asset hrefs, search, redirects, and co-located media URLs all came out
  root-relative, breaking navigation under the subpath. Server responses are now
  rewritten to carry the prefix on all root-relative `href`/`src`/`action`
  attributes.
- **Custom error templates.** Themes can provide `templates/error.tsx` to
  customize 404/500 pages; `renderErrorPage()` tries the theme error template
  first (passing `statusCode` and `message` via synthetic page frontmatter plus
  the usual `TemplateProps`), then falls back to layout-wrapped markup, then a
  bare HTML document.

### Fixed

- **CLI re-exec discarded the site's own import map.** The `file://`
  (local-source) re-exec always used dune's own `deno.json`, so theme TSX
  dynamic imports failed with "not in import map" for bare specifiers like
  `preact` — dune's `deno.json` is a workspace member, and its import map
  doesn't apply to files outside the workspace. When the site root has its own
  `deno.json`, the CLI now re-execs with a temporary merged config (dune
  imports + site imports, site wins) instead.
- **Re-exec'd server processes were orphaned on shutdown.** Both re-exec shims
  (local-source and JSR paths) awaited the child process's exit without
  forwarding signals, so killing the shim (SIGTERM from a process manager,
  SIGHUP on session close) left the actual server running and still listening —
  the cause of intermittent "address already in use" errors and systemd restarts
  appearing to do nothing. SIGTERM/SIGINT/SIGHUP are now relayed to the child.
- **Locale files only inherited from the nearest theme in the chain that had
  one.** `loadLocale()` returned at the first theme with a
  `locales/{lang}.json`, so a child theme with a single-key locale file shadowed
  the parent's entire file. Every locale file in the chain is now merged
  parent-most first, child-most last (child wins per key), with the chain-merged
  `en` locale layered underneath as fallback for other languages.
- **UI language was hardcoded to English on `/search`, flex pages, and error
  pages.** These three render sites ignored the URL's language prefix for theme
  locale strings and navigation, so multilingual sites always got English chrome
  there. A new `splitLanguagePrefix()` resolver helper is now used at all three,
  so `/de/search` and `/de/flex/...` render with German locale/nav, and a 404
  under a language prefix keeps that language's chrome.
- **Page-folders named `plugins` or `themes` were unreachable at their canonical
  trailing-slash URL.** `findPageByRoute` didn't normalize a trailing slash
  before comparing against the reserved `/plugins/*` and `/themes/*` wildcard
  prefixes, so a content page at exactly `/plugins/` (or `/themes/`) was
  shadowed by the wildcard static/plugin-asset routes.

### Changed

- **JSR doc-coverage: 100% documented symbols across all 40 public entrypoints**
  (score component was 77.2%, `allEntrypointsDocs: false`). Two distinct causes:
  26 entrypoints had a good top-of-file comment but no `@module` tag, which
  `deno_doc` requires to recognize it as the module doc; and re-exported symbols
  whose origin file is itself a separate `deno.json` entrypoint collapse to an
  unresolved reference in `deno_doc`, discarding any doc comment placed above
  the whole export statement — a comment placed _inside_ the export braces,
  immediately before the specifier, survives and was the fix applied across
  `mod.ts` and its barrel files. A further ~15 symbols (UI components, DB
  adapters, MT translator classes, the staging/flex engines, `MultisiteManager`,
  `JobScheduler`, `AuditLogger`, and a handful of security helpers) had no doc
  comment at their actual declaration and needed one written.
- **`@dune/plugin-admin` dependency raised to `^1.0`** — plugin-admin shipped
  1.0.0 in this cycle.

---

## [0.26.0] — 2026-07-02

### Changed

- **Runtime module** — `bootstrap.ts` and `fresh-app.ts` have moved from
  `src/cli/` to a new `src/runtime/` module. The `@dune/core/bootstrap` and
  `@dune/core/fresh-app` export names are unchanged and keep working; the old
  `src/cli/` file locations remain as re-export shims until v0.27.
  `createDuneApp` has been decomposed into focused registration modules (health,
  feeds, static assets, content middleware).
- **`BootstrapResult.contentApi`** — the bootstrap result now exposes the
  content API directly, replacing the previous `initContent()` singleton
  pattern.
- **Session lifetime in milliseconds** — `SessionStoreOptions`,
  `LocalSessionStoreConfig`, and `createSiteSessionManager` now take
  `lifetimeMs` (milliseconds) as the canonical field, matching the KV backend.
  The old `lifetime` (seconds) field still works with a deprecation warning and
  will be removed in v0.27. The YAML `session_store.lifetime` config field
  (seconds) is unchanged.
- **Config types split** — the monolithic `config/types.ts` has been split into
  `site-config.ts`, `system-config.ts`, `admin-config.ts`, and `dune-config.ts`.
  All types remain re-exported from `config/types.ts`, so existing imports keep
  working.
- **Routing handlers extracted** — content, flex, TSX, link-rewriting, and
  collection-resolution logic moved out of `routes.ts` into dedicated modules
  under `src/routing/`.
- **Admin plugin pin** — `@dune/plugin-admin` dependency raised to `^0.25`.

---

## [0.25.1] — 2026-07-01

### Security

- **REST API content gating** — role-based access controls are now enforced on
  public REST API endpoints, consistent with content gating elsewhere in the
  framework
- **Codegen input validation** — generated API route handlers now validate
  request body fields against schema constraints before executing database
  writes
- **DB schema identifier safety** — model and table names from schema
  definitions are validated against a safe-identifier allowlist before code
  generation
- **SSG traversal guard** — static site generation now validates slug values to
  prevent path traversal; HTML redirect targets are entity-escaped
- **Per-origin authorization** — the authorization map is now keyed per site
  origin rather than a shared singleton, preventing cross-site authorization
  bleed in multisite deployments
- **Plugin path traversal** — plugin specifiers are percent-decoded before
  traversal boundary checks
- **SQL LIKE escaping** — repository LIKE-clause parameters are escaped before
  query execution
- **KV cache key sanitization** — storage keys are sanitized before use in the
  KV cache layer
- **Webhook timestamp enforcement** — webhook handlers now reject requests
  missing a timestamp header

### Fixed

- **Form validator email length** — min/max length constraints on email fields
  were silently skipped due to a switch-case ordering issue; the email case now
  falls through to the shared string-length check correctly

### Changed

- **API routing refactor** — REST API handler logic (pages, search, taxonomy,
  collections, nav, config) has been moved out of `routes.ts` into a dedicated
  `src/api/handlers.ts` module. The `apiHandler` method is removed from the
  `DuneRoutes` interface; the framework mount handles API routing automatically.
  Sites calling `routes.apiHandler()` directly should remove those calls.
- **Search analytics removed from `duneRoutes()`** — the `analyticsPath`
  parameter has been removed; sites passing it should remove the argument.
- **Flex page index extraction** — `flexRecordToPageIndex()` and
  `FlexPageIndexInput` have been moved to `src/flex/page-index.ts` for cleaner
  module boundaries.
- **Dead code removal** — internal helper functions that were no longer called
  anywhere (`slugify`, `xmlAll`, `dotGet`, `text`) have been removed, along with
  unused imports and unused parameters throughout the codebase.
- **Test improvements** — DNS resolution in CDN provider tests is now stubbed
  for hermeticity; new test coverage added for form validation, API handlers,
  and upload routing.

---

## [0.25.0] — 2026-07-01

### Added

- **Deno KV storage adapter (`KvStorageAdapter`).** A new `src/storage/kv.ts`
  implements the full `StorageAdapter` interface on top of `Deno.openKv()`,
  making Dune deployable on Deno Deploy without a persistent filesystem.
  `createStorageAsync()` in `mod.ts` auto-selects the KV adapter when
  `DENO_KV_URL` is set; the synchronous `createStorage()` continues to return
  the filesystem adapter for CLI commands. `bootstrap()` now calls
  `createStorageAsync()` instead of `createStorage()`. Key schema uses
  multi-segment keys (`["f", ...pathSegments]` for files, `["m", ...]` for
  metadata, `["c", key]` for cache) to enable efficient prefix scans.
  Limitations: `watch()` is a no-op on Deno Deploy; files larger than 64 KiB are
  not supported (use external object storage for large assets).

- **`MemoryStorageAdapter` in `@dune/core/storage`.** An in-memory
  `StorageAdapter` backed by `Map<string, Uint8Array>` for use in tests and
  serverless cold-start scenarios. Exposes a `set(path, data)` helper for
  pre-populating files. All `StorageAdapter` methods are implemented; `watch()`
  is a no-op.

- **`BootstrapOptions.storage` — injected storage adapter.** Pass a custom
  `StorageAdapter` (e.g. `MemoryStorageAdapter`) directly to `bootstrap()` to
  skip filesystem initialisation. When provided, `resolve()` and
  `createStorageAsync()` are skipped; `loadConfig()` runs with
  `skipConfigTs: true`.

- **`BootstrapOptions.plugins` — pre-registered plugins.** Plugins passed here
  are registered before any lifecycle hooks fire, so they participate in the
  full hook chain including `onSearchEngineCreate` and `onContentIndexReady`.

- **`BootstrapOptions.configOverrides` — top-level config injection.** Apply
  `Partial<DuneConfig>` overrides after all YAML config is loaded but before
  plugins run. Useful for disabling admin in test environments without a
  `dune.config.ts`.

- **TSX content gating (`config.system.content.allowTsxFormat`).** TSX-format
  pages are only accepted from roles listed in `allowTsxFormat` (default:
  `["admin"]`). Enforced in `POST /admin/api/pages`; the page editor shows a
  warning badge for TSX-format pages viewed by non-admin roles.

- **`@dune/plugin-orama` — in-process full-text search plugin.** New first-party
  package (`jsr:@dune/plugin-orama@^0.1`) providing an Orama 3 search engine
  with typo tolerance. Registers as `"orama"` via the `onSearchEngineCreate`
  hook and sets itself as the active engine by default. Configure via
  `site.yaml`:
  ```yaml
  search:
    engine: orama
    orama:
      typoTolerance: true
  ```
  or programmatically: `oramaPlugin({ typoTolerance: true })`.

- **`@dune/testing` — in-process test harness.** New first-party package
  (`jsr:@dune/testing@^0.1`) for plugin and theme authors. `createTestHarness()`
  boots a full Dune engine backed by `MemoryStorageAdapter` — no filesystem
  access required. Fixture content and plugins are injected before hooks fire:
  ```ts
  const h = await createTestHarness({
    content: { "01.home/default.md": "---\ntitle: Home\n---\nHello" },
    plugins: [oramaPlugin()],
  });
  assertEquals(h.search.activeEngineName(), "orama");
  await h.dispose();
  ```

- **Playwright E2E test suite for the admin panel.** A `playwright.config.ts`
  - five spec files in `@dune/plugin-admin/tests/e2e/` cover the admin panel's
    critical paths in a real Chromium browser against a live Dune server:
  * `auth.spec.ts` — login (correct/wrong credentials, enumeration safety,
    logout)
  * `pages.spec.ts` — page CRUD (create, edit, delete)
  * `workflow.spec.ts` — status picker presence and transition API
  * `media.spec.ts` — media library page load and file upload
  * `users.spec.ts` — user creation, role change, and disable (via API)
  * `settings.spec.ts` — config page load and save Global setup starts a
    `dune serve` subprocess against a fixture site with a pre-seeded admin user
    (`admin` / `test-password`). Run with:
    `deno task test:e2e:install && deno task test:e2e` from the `plugin-admin/`
    directory. Requires Chromium; CI uses the same task.

- **`@dune/plugin-meilisearch` 0.3.0** — updated to use the `register()` /
  `setActiveEngine()` API introduced in v0.24's `SearchEngineCreateContext`.
  Imports core types (`SearchEngine`, `SearchResult`, `PageIndex`,
  `InjectedSearchRecord`) from `@dune/core/search` rather than bundling its own.
  Adds `config.active` option (default `true`) to control whether meilisearch
  becomes the active engine on register.

- **Search admin UI (`/admin/search`).** New page and `SearchPanel` island in
  `@dune/plugin-admin` exposing the search engine toggle API. Shows all
  registered engines with a radio-select to switch the active engine, and a
  parallel-mode checkbox when multiple engines are registered. Available to any
  user with the `config.read` permission. Nav entry added to the Settings group
  in the sidebar.

- **`h.fetch()` and `h.render()` in `@dune/testing`.** The test harness now
  supports in-process HTTP assertions without a real server:
  ```ts
  const res = await h.fetch("/api/pages");
  const body = await h.render("/api/config/site");
  ```
  Backed by `createApiHandler` from the new `@dune/core/api` subpath export.
  Covers all routes under `/api/*` (pages, search, taxonomy, collections,
  config, nav, flex). Admin and full-stack routes require the Playwright E2E
  suite.

- **Lockfile CI lint guard (`scripts/lint-dynamic-imports.ts`).** A Deno script
  that scans `src/` for non-literal `import()` calls that could silently escape
  `dune lockfile:sync`'s static graph trace. Existing intentional non-literal
  imports are annotated `// lockfile-safe: <reason>` (10 sites: config loader,
  plugin loader, theme loader, job scanner, email templates, admin/multisite
  constant aliases). Wired into `deno task check`; exits non-zero on any
  unannotated new violation.

- **Deploy guide: `ExecStartPre` pre-flight gate.** Added an "Optional:
  `ExecStartPre` pre-flight gate" section to the deployment invocation-patterns
  doc explaining the `--no-lock` flag on the `lockfile:check` line and
  `--frozen` on `ExecStart`, with a copy-pasteable systemd `[Service]` ini
  snippet.

- **Inline-edit WebSocket decoupled to `/api/inline-edit/ws`.** The inline-edit
  WebSocket endpoint moves from `/admin/collab/edit-ws` (inside
  `@dune/plugin-admin`) to `/api/inline-edit/ws` (registered by core in
  `fresh-app.ts`). This removes the dependency on `@dune/plugin-admin` being
  installed for inline editing to work. `@dune/plugin-inline-edit` now hardcodes
  `/api/inline-edit/ws` as the WS path. `BootstrapResult.adminServices` (new
  field, type `AdminServices | null`) exposes the merged plugin admin-services
  map after `mountPlugins()` runs; core uses it to access `inlineEdit` without
  importing `@dune/plugin-admin`. The old `/admin/collab/edit-ws` route remains
  in `@dune/plugin-admin` for backwards compatibility.

- **New `@dune/core` subpath exports: `./api` and `./fresh-app`.**
  - `./api` — `createApiHandler`, `ApiHandlerOptions` (used by `@dune/testing`)
  - `./fresh-app` — `createDuneApp`, `DuneAppResult`, `DuneAppOptions`

### Changed

- `bootstrap()` is now async end-to-end: it calls `createStorageAsync()`
  internally. The call signature is unchanged; existing
  `await bootstrap(root, opts)` calls continue to work.

- **`BootstrapResult.adminServices`** (new field) is `AdminServices | null`.
  `null` until `mountPlugins()` runs. Plugins do not need to do anything; the
  field is set automatically during `createDuneApp()`.

- **`mountPlugins()` stores `adminServices` on `BootstrapResult`** after
  collecting it, so both `mount()` hooks and post-mount core code can read the
  merged services.

---

## [0.24.1] — 2026-07-01

### Security

- **High: Path traversal via plugin `islandSpecifiers` (build-time).**
  Plugin-supplied `islandSpecifiers` were spread into the client JS bundler
  without the path-validation guard already applied to `publicRoutes[].island`.
  Added `isValidPluginIslandSpecifier()` validation in both `serve.ts` and
  `dev.ts`; invalid specifiers are rejected with a warning log. Affects
  `@dune/core` ≥ 0.24.0.

- **High: Stored XSS via unvalidated grid column value in page-builder
  renderer.** The `columns` frontmatter field accepted by `renderFeatures`,
  `renderGallery`, and `renderColumns` was interpolated directly into an HTML
  class attribute without sanitization. Introduced `safeGridCols()` which
  allowlists values before interpolation.

---

## [0.24.0] — 2026-06-30

### Added

- **`@dune/plugin-admin` — the Dune admin panel is now a standalone JSR
  package.** The admin panel, block editor, user management, auth middleware,
  audit logging, machine translation, staging engine, workflow, collab,
  submissions, and all admin Fresh routes have been extracted from `@dune/core`
  into [`jsr:@dune/plugin-admin`](https://jsr.io/@dune/plugin-admin). Core is
  now a pure content engine with no admin-specific code. Existing sites continue
  to work without changes — the plugin is auto-registered by `bootstrap()`.

- **`DunePlugin.mount(api: MountApi)` lifecycle hook.** Plugins that need to
  register Fresh routes, middleware, or layouts can now do so in `mount()`,
  which is called after `bootstrap()` once the Fresh `App` instance is
  available. `setup()` continues to run at bootstrap time (before the app
  exists). `MountApi` provides `{ app,
  bootstrap, adminServices }`.

- **`mountPlugins(app, ctx)` in `@dune/core/plugins`.** Replaces the direct
  `mountDuneAdmin(app, ctx)` call in headless setups. Calls
  `collectAdminServices()` then iterates all plugins invoking their `mount()`
  hooks in registration order. Headless developers: replace `mountDuneAdmin`
  with `mountPlugins`.

- **25 new subpath exports from `@dune/core`** — exposes internal modules that
  first-party plugins (and custom admin implementations) depend on: `./hooks`,
  `./config`, `./storage`, `./staging`, `./workflow`, `./session`, `./audit`,
  `./mt`, `./security`, `./history`, `./metrics`, `./flex`, `./images`,
  `./forms`, `./jobs`, `./blueprints`, `./search`, `./nav`, `./types`,
  `./auth/passwords`, `./auth/provisioner`, `./auth/authz-adapter-local`,
  `./auth/authz-adapter-db`, `./bootstrap`, `./content/types`.

- **`ContentEditorPlugin` decoupled from `AdminState`.** The interface moved
  from `src/admin/types.ts` to `src/hooks/types.ts` and now uses
  `FreshContext<any>` instead of `FreshContext<AdminState>`, so it is
  expressible in core without importing admin-internal types. The change is
  backwards-compatible: the type becomes more permissive, not less.

### Changed

- **`BootstrapResult` is significantly slimmer.** Twelve fields that were
  admin-specific (`users`, `sessions`, `auth`, `authProvider`, `workflow`,
  `scheduler`, `submissionManager`, `stagingEngine`, `collabManager`,
  `auditLogger`, `mt`, `pluginAdminPages`) have been removed. `adminContext`
  remains but is `null` until `mountPlugins()` runs; it is then set by
  `@dune/plugin-admin`'s `mount()` hook. `history` and `flexEngine` stay in
  `BootstrapResult` — both are core-level concerns used outside the admin panel.

- **`./admin` subpath export removed from `@dune/core`.** Imports from
  `jsr:@dune/core/admin` (previously `mount.ts`) are now available from
  `jsr:@dune/plugin-admin/admin/mount`. This is a breaking change for any code
  that imported `mountDuneAdmin` or `registerAdminRoutes` from
  `@dune/core/admin` — update those imports to `@dune/plugin-admin/admin/mount`.

### Migration

No changes to `site.yaml` are required for existing sites. `bootstrap()`
continues to auto-register the admin plugin when `admin.enabled` is not `false`.
Sites that want to opt out of the admin panel entirely can now do so cleanly by
setting `admin: { enabled: false }` in `system.yaml` — no admin routes, user
pool, or auth overhead will be initialised.

Headless developers who called `mountDuneAdmin(app, ctx)` directly should
replace it with `mountPlugins(app, ctx)` from `@dune/core/plugins`.

---

## [0.23.0] — 2026-06-29

### Added

- **Pluggable search backends.** Two new plugin hooks make the search engine
  extensible:
  - `onSearchRecordsCollect` — plugins push extra records (each with its own
    result `route`, indexed from memory) to include in the search index.
  - `onSearchEngineCreate` — plugins provide an alternative `SearchEngine` (e.g.
    a Meilisearch backend) in place of the built-in in-memory engine. The hook
    payload includes a `loadText(page)` helper so an alternative engine can
    index the same plain-text bodies the built-in engine does.

- **`createSearchEngine` accepts `injectedRecords`** — plugin-contributed
  records are indexed alongside content pages and retained across rebuilds.
  Exposed via `onSearchRecordsCollect`.

- **Exported `loadPageBodyText` and `stripSearchMarkup`** from `@dune/core`
  search — reusable helpers for loading and plain-text-stripping a page's body,
  used by the built-in engine and available to alternative engines.

These hooks back the v0.23 plugin-API integration of `@dune/plugin-pdf` (PDF
serving + text search) and `@dune/plugin-meilisearch` (Meilisearch backend),
both of which now enable from `site.yaml` with no manual wiring.

- **`dune plugin:install` prints setup guidance for first-party plugins.**
  Installing `@dune/plugin-pdf` creates `static/pdfs/` and prints the
  `site.yaml` config block; installing `@dune/plugin-meilisearch` prints the
  required environment variables and config keys.

- **`generate:plugin` scaffold updated** — the generated plugin now uses the
  `hooks: {}` object form (the previous scaffold omitted the required `hooks`
  field) and includes commented `onSearchRecordsCollect` /
  `onSearchEngineCreate` examples.

### Fixed

- **Marketplace plugin registry now lists only real, published plugins**
  (`@dune/plugin-inline-edit`, `@dune/plugin-pdf`, `@dune/plugin-meilisearch`).
  The previous registry advertised fabricated entries (nonexistent `dune-cms`
  GitHub org, fake download counts, unpublished JSR packages) that would 404 on
  install, and omitted the real plugins.

- **`plugin:create` scaffold import corrected** from the nonexistent
  `jsr:@dune-cms/core/hooks` to `jsr:@dune/core/plugins`, so generated plugins
  resolve `DunePlugin`.

## [0.22.0] — 2026-06-29

### Added

- **`dune serve --frozen`** exits with a clear message pointing to
  `dune lockfile sync` when the lockfile is incomplete for the current
  `deno.json`. Previously, running without `--frozen` would silently drift; now
  the Dune-level flag makes lockfile staleness a hard, actionable error in
  production deployments.

- **Startup staleness hint in `dune dev` and `dune serve`.** At startup, Dune
  checks whether the lockfile contains an entry for the current `@dune/core`
  version. If not, it prints a clear warning before continuing — catching manual
  `deno.json` edits or upgrades made outside `dune upgrade` before they cause a
  surprise deployment failure. The check is fast (no subprocess) and
  non-blocking in dev mode.

- **`dune upgrade` auto-runs `lockfile sync`** after bumping the `@dune/core`
  version, so the lockfile stays consistent without a separate manual step.

- **`dune add` auto-runs `lockfile sync`** after adding a new import to
  `deno.json`, for the same reason.

### Fixed

- **Plugin marketplace registry entry corrected for
  `@dune/plugin-meilisearch`.** The entry had the wrong package name and JSR
  specifier from an earlier draft.

---

## [0.21.7] — 2026-06-16

### Fixed

- **`lockfile:sync` recorded an incomplete dependency block for `@dune/core`, so
  a `--frozen serve` could still fail right after a successful sync.** The
  discovery pass only traced the narrow slice of dune-core that plugin loading
  touches (`storage`/`config`/`hooks`/`plugin-loader`) — about three
  dependencies — whereas actually running `serve` exercises far more of
  dune-core's own graph (the DB drivers, mailer, image processing, multisite
  manager, etc., reached via dynamic imports `cli-impl.ts` pulls in for every
  command). Deno records a package's dependency block from whatever graph was
  traced during resolution, so the synced lockfile's `@dune/core` entry was
  well-formed but missing ~15 dependencies, and the next `--frozen serve`
  rejected it as out of date. `sync` now also caches the site's pinned
  `@dune/core@X/cli` entrypoint — the same module `serve` itself loads — so the
  recorded closure matches what `serve` will actually need, independent of which
  plugins are configured. (Deno follows literal-string dynamic imports
  statically, so this captures the config-gated runtime branches too; only
  variable-argument imports of site-local files are excluded, and those are the
  site's own surface, handled separately by plugin discovery.)

- **Just invoking `dune lockfile:check`/`lockfile:sync` could itself dirty
  `deno.lock` before either command's own code ran, regardless of git state.**
  The CLI auto re-execs itself with `--config=<site deno.json>` whenever the
  site root has its own config, so dynamically-imported theme TSX files can
  resolve the site's import map — but it did this unconditionally, including for
  the lockfile commands, which don't render anything and already manage their
  own properly-scoped (scratch-lockfile) subprocess internally. That re-exec
  resolved the CLI's own module graph against the site's real `deno.lock`,
  unfrozen, before `lockfile:check`/`lockfile:sync` ever got a chance to read
  "original" — the exact incidental-drift problem these commands exist to
  prevent, and the actual root cause of inconsistent results seen across
  repeated runs. `lockfile:check`/`lockfile:sync` are now excluded from the auto
  re-exec, and the "original" baseline is read directly from disk — the previous
  preference for a git-committed copy (added in 0.21.2 to work around this same
  symptom) is removed; it was treating a downstream effect as if it were the
  cause.

---

## [0.21.5] — 2026-06-16

### Fixed

- **A content page-folder whose slug matched a reserved path prefix (`static`,
  `themes`, or `plugins`) was unreachable at its own canonical URL.** Found live
  in production: a page at `content/plugins/` correctly 301-redirected
  `/plugins` → `/plugins/` (the content router knew the page existed), but
  requesting `/plugins/` itself 404'd, because the wildcard static-asset and
  plugin-asset routes (registered before the content catch-all) intercepted it
  first and never found a matching file. This became reachable specifically once
  page-folders started serving at a trailing slash (0.20.0) — before that, the
  non-slash canonical form didn't collide with the wildcard pattern. The
  `/static/*`, `/themes/*`, and `/plugins/*` handlers now fall through to
  content resolution when no static or plugin asset matches, instead of 404ing
  immediately.

---

## [0.21.4] — 2026-06-16

### Fixed

- **`lockfile:check` could silently destroy an uncommitted `lockfile:sync`
  result.** 0.21.2 made `check` restore the on-disk lockfile to its
  git-committed state afterward, to avoid leaving a surprise dirty working tree
  from the outer process's own module-graph resolution. That's indistinguishable
  from "an uncommitted `sync` run sitting on disk" — running `check` between
  `sync` and committing silently reverted the sync. `check` no longer touches
  the lockfile at all, regardless of how it differs from git HEAD; there is no
  way to tell incidental taint apart from legitimate uncommitted work from where
  this command runs, so it doesn't try.

---

## [0.21.3] — 2026-06-16

### Added

- **`lockfile:check`/`lockfile:sync` surface the underlying `--frozen` error
  when the merge isn't self-consistent.** Previously, when no blocked entries
  explained the inconsistency, the report just said "this likely indicates a gap
  in the merge algorithm" with nothing to act on. The raw validation error is
  now included (in both human-readable and `--json` output) so a real cause can
  actually be diagnosed instead of guessed at.

---

## [0.21.2] — 2026-06-16

### Fixed

- **`lockfile:check`/`lockfile:sync` could diff against an already-tainted
  lockfile** — merely invoking `dune` via `deno run jsr:@dune/core@X/cli ...`
  resolves the running CLI's own module graph into whichever lockfile is ambient
  for the project, unconditionally, before any of the command's own code runs.
  That side effect could silently bump already-pinned shared entries — exactly
  the incidental-drift problem these commands exist to prevent — before the
  merge ever read "original" from disk. Both commands now read the lockfile as
  last committed to git (falling back to disk only when there's no git history
  to compare against), so the merge is protected regardless of what the outer
  process load did to the working copy. `lockfile:check` additionally restores
  the on-disk file to its committed state afterward, since a read-only
  diagnostic shouldn't leave a surprise dirty working tree behind.

---

## [0.21.1] — 2026-06-16

### Fixed

- **`dune lockfile check` crashed instead of reporting a conflict** — found
  immediately while rolling 0.21.0 out to a real site: when the merge would
  leave the lockfile internally inconsistent (the disambiguation edge case from
  0.21.0's own release notes), `check` — a read-only diagnostic that never
  writes anything — threw a raw internal error with a multi-thousand-line diff
  dump instead of reporting it cleanly. The consistency check now only gates
  `sync` (which actually writes); `check` reports `consistent: false` like any
  other finding. `sync` also now explains _why_ a blocked entry exists and
  points at the exact `--upgrade <specifier>` to resolve it, rather than
  implying it's always a bug to report.

---

## [0.21.0] — 2026-06-16

### Added

- **`dune lockfile check` / `dune lockfile sync`** — a site's `deno.lock` only
  gains entries for a plugin's dependencies (and, via the bundling subprocess,
  its browser-side npm packages) the first time `serve` actually starts after
  that plugin or a version bump is installed. Until then, the running process
  resolves them itself against an unfrozen lockfile, which is what silently
  dirties `deno.lock` on disk after a deploy.
  - `dune lockfile sync` runs that same resolution ahead of time and writes the
    result, but **only ever adds genuinely missing entries** — an already-pinned
    entry that would resolve to a different value (e.g. the registry now serves
    a newer match for an already-locked semver range) is left exactly as
    committed. Pass `--upgrade <specifier>` (repeatable, or comma-separated) to
    intentionally allow a specific pin to change; the exact key to pass is
    printed in the "left unchanged" list.
  - `dune lockfile check` runs the same comparison read-only and exits non-zero
    if anything is missing, without writing. Suitable as a pre-restart gate
    (e.g. an `ExecStartPre=` step in a systemd unit) so a deploy never gets
    partway through restarting before discovering the lockfile is stale.
  - Both commands support `--json` for machine-readable output.

---

## [0.20.1] — 2026-06-16

### Fixed

- **Infinite redirect loop on multilingual trailing-slash page-folder URLs** —
  requesting `/fr/ecosystem/` (or any `/{lang}/{page-folder}/` URL) caused a
  redirect loop. The language-prefix stripping used
  `split("/").filter(Boolean).join("/")` which dropped the trailing slash,
  producing route `/ecosystem` instead of `/ecosystem/`. The canonical-redirect
  step then found `/ecosystem/` at the "other form" and issued a 301 back to
  `/fr/ecosystem/` — the same URL. Fixed by slicing the language prefix off the
  normalised string directly (`normalized.slice(1 + lang.length)`), which
  preserves the trailing slash.

---

## [0.20.0] — 2026-06-15

### Added

- **Trailing-slash canonical URLs for page-folder pages** — pages backed by a
  folder on disk (`04.blog/01.my-post/default.md`) now serve at `/blog/my-post/`
  (with trailing slash) instead of `/blog/my-post`. Flat content files
  (`articles/my-article.md`) are unaffected and continue to serve without a
  trailing slash. The `<link rel="canonical">`, sitemap `<loc>`, and feed
  `<link>` entries all emit the correct form automatically, since they derive
  from `PageIndex.route`.

- **Canonical-form redirects (both directions)** — if a visitor arrives at the
  wrong slash form, Dune issues a 301 to the correct canonical URL. The redirect
  is symmetric and evidence-based: it only fires when a resource is found at the
  other form. If both forms exist independently (a flat `about.md` and a
  page-folder `about/default.md`), each URL serves its own resource with no
  redirect.

- **Relative cross-page links via URL arithmetic** — `RenderContext` gains
  `pageRoute?: string` (populated from `PageIndex.route` in the page loader). In
  `media-resolve.ts`, after a media lookup misses, relative `href` values in
  both markdown links and `<a>` tags are resolved using `new URL(href, base)`
  URL arithmetic. The resulting root-relative path then flows through
  `rewriteInternalLinks()`, so multilingual relative links (`./related/`)
  automatically gain the correct language prefix — fixing a long-standing silent
  breakage.

### Breaking Changes

- **Page-folder routes now include a trailing slash.** Any hardcoded
  root-relative link (`[see](/blog/my-post)`) or `href="/contact"` pointing at a
  page-folder will 301 to the trailing-slash form — no manual change required
  for visitors. For a clean audit: search `content/` for `](/` patterns and
  update links to add `/`; update any `href="..."` in theme templates; update
  `site.yaml` `redirects:` target URLs; update `homeRoute` derivations in themes
  to append `/`; update `isActiveRoute` prefix checks to handle routes that
  already end with `/`.

---

## [0.19.2] — 2026-06-13

### Fixed

- **Admin bar missing on language-prefixed routes (`/de/`, `/fr/`, etc.)** — the
  plugin response-transform pipeline matched pages using `url.pathname`
  directly, but language-variant routes carry a two-letter prefix (`/de/page`)
  while the page index stores bare routes (`/page`). The pipeline now strips the
  language prefix before matching and also prefers the correct language variant
  from the index, fixing both the missing admin bar on localised pages and the
  wrong-language markdown being loaded into the inline editor when editing an
  English page that shares a route with a German variant. The RTL-direction
  injector in `fresh-app.ts` had the same bug and is fixed in the same way.

---

## [0.19.1] — 2026-06-13

### Fixed

- **Routing regression: Grav-style page folders now work in plain (non-numeric)
  directories** — since 0.15.0, a content file with a non-reserved stem inside a
  plain folder (e.g. `blog/my-post/post.md`) was always treated as a flat
  content file, routing to `/blog/my-post/post` instead of `/blog/my-post`. Dune
  now checks the file's stem against the theme's actual template names: if the
  stem matches a template (e.g. `post.md` when `templates/post.tsx` exists), the
  folder is treated as a page folder and the folder path becomes the route.
  Files whose stems don't match any template continue to route as flat files.
  This restores the behaviour present before 0.15.0 without regressing any
  existing flat-file archives.

---

## [0.19.0] — 2026-06-12

### Added

- **Plugin client entries** — plugins can declare browser entry points via
  `DunePlugin.clientEntries` (name → module specifier). Each entry is bundled at
  startup with `deno bundle --platform browser` — resolving the plugin's own
  npm/jsr dependency graph, so e.g. an editor plugin's TipTap stack never
  appears outside that plugin — and served at `/plugins/{name}/{entry}.js` with
  content-hash ETags and 304 handling. Bundles are cached in
  `.dune/client-bundles/` keyed by plugin name+version (superseded versions are
  pruned at startup); production bundling runs with `--frozen`, so what ships to
  browsers depends on the committed lock file, not registry state at boot.
  Bundle failures log and skip without blocking app start.
- **Inline-edit marker components** — `@dune/core/ui/editable` returns as
  `EditableText`, `EditableMarkdown`, `EditableField`, `EditableDate`,
  `EditableImage`: **server-only** components that render the `data-dune-*`
  marker attributes and nothing else (no JavaScript, no editor implied — not the
  pre-0.17 island kit). Markers are the contract between themes and editor
  plugins: raw attributes and components are interchangeable, and templates
  never import from an editor plugin. The starter template marks its body
  wrapper with `data-dune-body`.

### Security

- **`data-dune-*` markers are scrubbed from responses without an editing
  session** — markers are baked into templates, but the response pipeline now
  strips them from HTML served to anyone without a validated session holding
  `pages.update`. Anonymous visitors and crawlers never see content source paths
  (`data-dune-source`) or an editable-regions fingerprint; the scrub decision
  rests on the validated session, not cookie presence. Themes must not use
  `data-dune-*` attributes as CSS/JS hooks for public styling.

---

## [0.18.2] — 2026-06-12

### Fixed

- **0.18.1 crashed on boot when served from JSR** — the manifest-based island
  registration passed `https://` specifiers to Fresh's Builder, whose build
  cache only accepts local file paths (`Path must be absolute`). Remote island
  specifiers (admin islands on JSR installs, and `jsr:`/`npm:` plugin islands)
  are now materialized as local wrapper modules under `.dune/remote-islands/`
  before registration. Local checkouts were unaffected. If you upgraded to
  0.18.1, skip directly to 0.18.2.

---

## [0.18.1] — 2026-06-12

### Fixed

- **Admin panel restored on JSR-served sites** — `/admin` had been silently
  404ing on every site running Dune from JSR since 0.10.0. Fresh's `fsRoutes()`
  discovers route files by crawling a local directory; when running from JSR
  there is no local directory, so no admin routes were ever registered and
  `/admin` requests fell through to the content router. Admin routes and islands
  are now registered from a generated static manifest
  (`src/admin/manifest.gen.ts`, regenerated via `deno task gen:admin-manifest`),
  which works identically from JSR and a local checkout. Local dev was never
  affected.
- Removed a stale import of the extracted inline-edit module from the admin
  content API (latent since 0.17.0 — admin route files were previously outside
  the static import graph, so it went undetected).

### Changed

- `src/cli.ts` now carries a `@module` doc tag, completing module docs on all
  entrypoints.
- Publishing workflow re-enables provenance attestation (the upstream JSR
  publish bug, jsr-io/jsr#1448, is fixed).

---

## [0.18.0] — 2026-06-10

### Breaking Changes

- **`@dune/core/ui/editable` removed** — the entire inline-editing component kit
  (`EditableText`, `EditableMarkdown`, `EditableImage`, `EditableDate`,
  `EditableField`, `AdminBar`, the field editor registry, and the edit-mode
  context helpers) now lives in `@dune/plugin-inline-edit/ui/editable`. Update
  theme imports accordingly. This keeps the TipTap/Y.js dependency tree — and
  the plugin's WebSocket endpoint knowledge — entirely out of core.
- **`@dune/core/inline-edit` reduced to the service port** — it now exports only
  what core's admin endpoints consume: `InlineEditManager`, `ActiveEditor`,
  `DocumentPresence`. The implementation types (`InlineEditClient`,
  `InlineEditSession`, `InlineEditManagerOptions`) moved to
  `@dune/plugin-inline-edit`.

### Added

- **`DunePlugin` and the other hook types are now exported from
  `@dune/core/plugins`** — plugin authors can type their plugin against the
  plugin API subpath alone, without importing the main `@dune/core` barrel.

---

## [0.17.0] — 2026-06-10

### Breaking Changes

- **Inline editing requires `@dune/plugin-inline-edit`** — the built-in
  Y.js/WebSocket inline editor has been moved to the separate
  `jsr:@dune/plugin-inline-edit` package. Sites using inline editing must add it
  to their `plugins:` list in `site.yaml`. Core no longer depends on yjs,
  y-protocols, or lib0.

### Added

- **`DunePlugin.transformResponse`** — new plugin hook for transforming HTTP
  responses before they are sent to the client. Core pre-resolves the
  authenticated user and the matched content page; plugins do not need to
  re-authenticate. Plugins are called in registration order and compose cleanly.
  See `ResponseTransformContext` in `@dune/core/plugins`.
- **`DunePlugin.adminServices`** — factory hook called during bootstrap for
  plugins that contribute admin-context services (e.g. a custom inline editing
  manager). See `AdminServicesContext` and `AdminServices` in
  `@dune/core/plugins`.
- **Transform pipeline ETag fingerprinting** — each transform plugin's
  `name@version` is folded into page ETags, so adding, removing, or upgrading a
  transform plugin invalidates page-cache entries and browser-cached copies
  automatically.
- **`isAdminPath()` helper** in `serve-utils.ts` — boundary-aware admin path
  check used by all guards so sibling content routes (e.g. `/administrivia` when
  prefix is `/admin`) are not incorrectly treated as admin paths.

### Fixed

- Plugin `transformResponse` auth context now correctly enforces the
  `pages.update` permission gate. Previously any authenticated admin session
  populated `ctx.auth` as non-null regardless of permissions; read-only accounts
  could receive edit chrome from plugins that trusted the documented contract.
- Plugin `onRequest` responses and `Set-Cookie` headers are no longer dropped
  for content routes whose path starts with but is not under the admin prefix
  (e.g. `/administrivia` with a `/admin` prefix).

### Security

- **`transformResponse` auth contract** — `ctx.auth` is now null for sessions
  that lack `pages.update`, matching the documented contract and preventing
  plugins from exposing edit chrome or content API URLs to read-only roles.
- **Transform pipeline caching contract** — documented that transform output
  must depend only on `ctx.auth` and `ctx.page`; removed A/B testing as a
  suggested use case (output cached under pathname key, served to all visitors).

### Changed

- `--unstable-kv` is now declared in `deno.json` under `"unstable"` rather than
  on the test task CLI flag, so it applies to `deno check`, the LSP, and bare
  `deno test` invocations.
- `admin-bar-inject.ts` is now a single-function module
  (`hasAdminSessionCookie`); all admin bar HTML and injection logic lives in
  `@dune/plugin-inline-edit`.

---

## [0.16.3] — 2026-06-09

### Security

**Critical**

- **Database column allowlisting** — column identifiers used in repository
  update and upsert operations are now validated against the model's field
  schema before being incorporated into SQL.

**High**

- **Admin-bar cache isolation** — responses rendered for requests carrying an
  admin session cookie are no longer stored in or served from the shared page
  cache. Such responses are marked `Cache-Control: private, no-store` and carry
  no `ETag`. The admin bar injection now routes through the full authentication
  middleware and requires the `pages.update` permission; revoked or read-only
  accounts no longer receive edit chrome.
- **External-JWT claim validation** — when external-JWT mode is configured, the
  token's `iss`, `aud`, and `nbf` claims are now validated against the
  configured values. A startup warning is emitted when neither `issuer` nor
  `audience` is set.

**Medium**

- **Database ORDER BY and WHERE column allowlisting** — column identifiers in
  dynamically-constructed `ORDER BY` and `WHERE` clauses are now validated
  against the schema's field list before use in SQL.
- **SSRF-hardened outbound fetch** — webhook dispatch, CDN provider calls, and
  theme installation now use a fetch wrapper that pins the resolved IP address
  and disables transparent redirects, closing a DNS-rebinding window between
  resolution and connection.
- **Migration DDL identifier quoting** — SQL identifiers and literal values in
  generated migration statements are now properly quoted rather than
  interpolated verbatim.
- **JWT algorithm pinning** — an optional `algorithm` field on the external-JWT
  config (`"HS256"` or `"RS256"`) allows operators to pin the accepted signing
  algorithm; tokens carrying a different `alg` header are rejected before any
  key material is consulted.
- **Plugin source scheme restriction** — plugin specifiers using a cleartext
  `http:` scheme are now rejected at both load time and island-specifier
  validation. `https:`, `jsr:`, `npm:`, and local paths remain supported.

**Low**

- **Media-picker postMessage origin check** — the inline-edit media-picker
  message handler now validates `event.origin` against the current window's
  origin before processing the message.
- **CSRF check header fallbacks** — when the `Origin` request header is absent,
  the CSRF check now consults `Sec-Fetch-Site` and `Referer` as additional
  signals rather than passing the request unconditionally.
- **Strict HMAC mode for authorization tuples** — setting
  `DUNE_AUTHZ_HMAC_STRICT=1` (or the `strictHmac` constructor option) causes
  unsigned authorization tuple files to be rejected rather than loaded when an
  HMAC key is configured. The default remains permissive to preserve the
  documented `dune authz:sign` migration path.

---

## [0.16.2] — 2026-06-09

### Fixed

- **JSR re-exec** — when `dune dev`/`serve` is run from the global JSR install
  in a site directory, the re-exec with the site's `deno.json` now correctly
  targets `cli.ts` (which calls `main()` at module level) instead of
  `cli-impl.ts` (which only exports it). Previously the re-exec'd process exited
  immediately without starting the server.

---

## [0.16.1] — 2026-06-09

### Added

- **Collection `excerpt` field** — `PageIndex` now has an `excerpt?: string`
  field, pre-computed synchronously at collection load time. Templates can read
  `item.excerpt` directly without `await`; `summary()` remains available for
  non-collection contexts. `summary()` also now truncates at word boundaries
  with an ellipsis rather than mid-word.
- **`htmlToMarkdown` converter** — lightweight HTML→Markdown utility used by the
  admin bar to round-trip rendered content back to Markdown for the body editor.

### Fixed

- **Admin overlay UX** — click directly on the annotated `<h1>` or body element
  to edit inline; no separate button needed. Dropped `<main>` from body
  annotation selector; tightened class regex to avoid false matches on
  hyphenated names like `content-header`; stale Escape keydown listener now
  removed correctly on cancel; body-location fetch deferred until first
  interaction.
- **CLI shim** — `cli.ts` split into a zero-dependency shim and `cli-impl.ts`.
  The shim re-execs with the live `deno.json` when running from local source,
  preventing stale import-map snapshots after adding dependencies.
- **Fresh update nag suppressed** — `FRESH_NO_UPDATE_CHECK=true` set at CLI
  startup so site users never see Fresh's version-available banner (Fresh is an
  internal Dune dep, not a site dependency).

---

## [0.16.0] — 2026-06-08

### Added

- **Inline editing** — collaborative in-place editing for admin users visiting
  public pages. When a valid admin session cookie is present, the admin bar is
  injected before `</body>` with Save, Edit/Preview toggle, and Open-in-admin
  controls. No template changes required — the auto-overlay pass annotates the
  first `<h1>` and the `<article>`/`<main>` container automatically.
- **Component kit** (`@dune/core/ui/editable`) — Preact island components for
  explicit inline editing in TSX templates: `EditableText`, `EditableMarkdown`
  (TipTap WYSIWYG, Y.js backed), `EditableImage`, `EditableDate`,
  `EditableField` (generic with registry lookup).
- **Field editor registry** — `registerFieldEditor(type, component)` for custom
  blueprint field types; lookup priority: render prop > registry > built-in
  fallback.
- **Y.js collaboration backend** — WebSocket sync endpoint at
  `GET /admin/collab/edit-ws?path=`; in-memory Y.js document manager with
  `commit-to-history` flush via `POST /admin/api/content/:path/commit`;
  frontmatter field patching via `PATCH /admin/api/content/:path/fields`.
- **Presence indicators** — admin pages list shows live colour-dot badges
  (`{N} editing`) next to any page that has active inline-edit sessions; polled
  every 30 s via `GET /admin/api/inline-edit/presence`.

### Fixed

- Stale `createAdminHandler` / `AdminServerConfig` exports removed from
  `@dune/core` barrel (`src/admin/mod.ts`); the monolithic handler was deleted
  in an earlier refactor but the re-exports remained.

### Security

- Hardened HTML escaping in admin-bar inline script blocks.
- Strengthened path validation for the WebSocket sync endpoint.
- Fixed a document-key encoding edge case in the Y.js collab layer.

---

## [0.15.4] — 2026-06-08

### Fixed

- Startup hang (100% CPU) on sites using flat-file content layouts (e.g.
  `blog/post-slug/post.md`). The sitemap generator's ancestor traversal would
  find a page as its own parent and spin indefinitely. A cycle guard now breaks
  out when the same page is visited twice.

---

## [0.15.3] — 2026-06-08

### Fixed

- Server startup crash when running from JSR — `Deno.chdir()` in `serve`, `dev`,
  and multisite manager was deriving a local path from `import.meta.url`, which
  is an HTTPS URL (not `file://`) under JSR. The path computed to
  `/@dune/core/0.15.x/` which doesn't exist. Guard added: chdir only runs when
  `import.meta.url` starts with `file://`; JSR deployments rely on the site's
  own `deno.json` for preact import resolution.

---

## [0.15.2] — 2026-06-08

### Fixed

- JSR score: added JSDoc to 115+ previously undocumented exported symbols across
  54 files, bringing documented-symbol coverage to near 100%.

---

## [0.15.1] — 2026-06-08

### Fixed

- JSR score: add explicit return types (`JSX.Element` / `JSX.Element | null`) to
  all exported UI components so the package passes fast-check without
  `--allow-slow-types`.
- JSR score: add explicit `AuthSchema` type annotation to `duneAuthzSchema`
  export.
- JSR score: add `@module` JSDoc tag to `src/auth/authz.ts` and
  `src/core/logger.ts` entry points.

---

## [0.15.0] — 2026-06-08

### Added

- **Flat content files** — `.md` and `.tsx` files placed directly in a plain
  (non-numeric) folder route by filename stem:
  `articles/my-post.md → /articles/my-post`. Reserved stems (`default`, `index`)
  continue to represent the folder's own page. `@self.children` and
  `@self.descendants` in collections now include flat files.
- **TSX `handler` export** — TSX content pages can export a
  `handler: Handlers<Data>` object alongside the default component, mirroring
  Fresh's route handler idiom. `GET`, `POST`, and other methods dispatch through
  it before rendering. `ctx.render(data)` passes data to the component as
  `PageProps<Data>.data`. The content catch-all now accepts all HTTP methods so
  POST requests reach the handler.
- **`@frontmatter` collection source** — Resolves collection items from a
  frontmatter array field on the current page. Each entry is a slug string or an
  object with a `slug` property; order follows the frontmatter declaration.
  Useful for curated lists where editors control exact selection and order.
- **Themed 404 pages** — When the active theme exposes a `layout` component, 404
  responses are rendered through it so the site header, nav, and footer are
  present. Falls back to the existing bare-HTML 404 when no layout is found.
- **Island discoverability** — `dune new` scaffold now creates
  `themes/starter/islands/NavToggle.tsx` (a working hamburger toggle) and adds
  the required esbuild import map entries to `deno.json`. The new
  `skills/dune-themes.md` agent skill documents the full islands pattern and is
  installable via `dune update:skills`.

### Fixed

- Orphan protection (`&nbsp;`) was replacing the last space inside HTML
  attribute values (e.g. `class="cta-button cta-secondary"` → broken CSS
  selector). Fixed by walking the string at tag-depth 0 — only spaces in text
  nodes are considered.

### Breaking

- **`SearchEngine.search()` and `suggest()` are now async** (return `Promise`).
  The built-in in-memory engine wraps synchronous results in `Promise.resolve()`
  — no behavior change. Custom search engine implementations must update their
  signatures.

---

## [0.14.0] — 2026-06-02

### Added

- **`termPageFor` frontmatter** — Any published page can declare itself the
  editorial home for a taxonomy term. Shorthand (`termPageFor: deno` → implies
  the `tag` vocabulary) or explicit map
  (`termPageFor: { category: tutorials }`). Stored as `PageIndex.termPageFor`
  (normalised at index time).
- **`termPage(vocab, value)` content API** — Look up the editorial page for a
  taxonomy term. Returns a `ResolvedPage` or `null`. Available as
  `page.termPage()` in templates and via `content.termPage()` in plugins.
- **`TaxonomyTerm.pageRoute`** — Populated from the `termPageFor` index; `null`
  when no editorial page exists for the term.
- **`PageIndex.extra`** — Custom facet field values are now extracted at index
  time into `PageIndex.extra`, enabling `facet[field]=value` filters on
  arbitrary frontmatter fields without loading full page frontmatter.

### Fixed

- Browser cache not invalidated on content-only updates — `mtime` is now
  included in the ETag hash, so any file modification produces a new ETag after
  a server restart.
- Custom facet fields (non-taxonomy, non-template) were not resolved in facet
  filter and count queries — `p.extra` is now applied correctly in both the
  filter and aggregation paths.
- `termPage()` lookup key collision when taxonomy vocabulary names contain `:` —
  replaced flat `"vocab:value"` composite key with a nested
  `Map<vocab, Map<value, route>>`.
- Custom facet field values in `p.extra` could shadow standard `PageIndex`
  fields (`template`, `published`, `language`, etc.) in facet queries — explicit
  fields now always take precedence.

---

## [0.13.0] — 2026-05-16

### Added

- **Background jobs** — Cron-scheduled server-side tasks defined as TypeScript
  files in `jobs/`. Export a `JobDefinition` with `name`, `schedule` (standard
  5-field cron), and `handler`. Handlers receive a `JobContext` with access to
  `content`, `config`, `storage`, `logger`, and `email`. State persisted to
  `runtimeDir/jobs/`. Uses `Deno.cron()` on Deno Deploy; minute-tick interval
  elsewhere. Manual trigger via `POST /admin/api/jobs/{name}/run`.
- **MCP write tools** — Nine new tools added to the MCP server: `write_page`,
  `delete_page`, `update_frontmatter`, `update_config`, `install_plugin`,
  `scaffold_plugin`, `scaffold_route`, `scaffold_form`, `scaffold_theme`. Write
  tools modify content and config on disk; scaffold tools invoke the same
  generators as `dune generate:*`.
- **`dune add <package>`** — Add an npm or JSR package to the site's `deno.json`
  import map. Accepts bare names, versioned names, and explicit specifiers
  (`npm:`, `jsr:@scope/`).
- **`userStore: db`** — Database-backed site user store (SQLite or PostgreSQL).
  Requires `DUNE_DB_PATH` or `DUNE_DB_URL`.
- **`authzStore: db`** — Database-backed authorization tuple storage. The
  `authz_tuples` table is created automatically. Same API as
  `authzStore: local`.
- **`POST /auth/webhook`** — IdP user-lifecycle webhook. Active in
  `external-jwt + authzStore: local` mode. Handles `user.deleted` events by
  revoking all authorization tuples for the deleted user. Supports Clerk, Auth0,
  and generic HMAC-signed payloads.
- **Authz tuple HMAC integrity** — `authzStore: local` tuple files are signed
  with a per-installation HMAC key; tampered files are rejected on load.
- **Dev-mode email preview** — In development, all outgoing emails are
  intercepted and stored in `runtimeDir/dev-email/` rather than sent. Browse at
  `/admin/email-preview` or via `GET /admin/api/email-preview`.
- **`dune generate:admin-route <name>`** — Scaffold a custom admin panel route
  with handler stub and auth guard.
- **`dune validate` skill-code sync check** — Validates that `.claude/skills/`
  files match the versions bundled in the installed package.

---

## [0.12.0] — 2026-05-16

### Added

- **Polizy-backed authorization** — relationship-based access control via
  [polizy](https://github.com/bratsos/polizy). `createDuneAuthSystem()` returns
  an `authz` handle with `check()`, `allow()`, `addMember()`, and `delete()`.
  Admin permissions are now enforced through `authz.check()` rather than static
  role constants. Configure via `auth.authzStore` in `site.yaml`.
- **`auth.mode: external-jwt` with local authz** — combine an external identity
  provider (via JWT) for authentication with Dune's polizy authz store for
  authorization. Role tuples are seeded from JWT claims on first sign-in and
  kept in sync on role changes.
- **`@dune/core/auth/authz` export** — `AuthzLocalAdapter` and related types are
  now part of the public package surface.

---

## [0.11.0] — 2026-05-15

### Added

- **Public site user authentication** — OAuth providers (GitHub, Google,
  Discord), magic-link email, and external JWT. Configurable under `auth:` in
  `site.yaml`. Exposes `SiteUser` to templates and plugins via the auth context.
- **Role-based content gating** — `roles:` frontmatter key restricts pages to
  specific roles. Unauthenticated visitors are redirected; unauthorized users
  receive 403.
- **DB schema layer** — Schema-first data modelling via `schema:` YAML files.
  `Repository<T>` API with `create`, `find`, `findOne`, `update`, `delete`,
  `count`, and `upsert`. Adapters for Deno KV, SQLite, and PostgreSQL. Schema
  migrations via `dune migrate:generate`, `migrate:run`, and `migrate:status`.
- **CRUD API generation** — `dune generate:schema <name>` scaffolds schema YAML,
  repository, and API route handler in one step.
- **Session and rate-limit store abstraction** — Session and rate-limit counters
  are backed by pluggable store interfaces (KV and Redis implementations),
  enabling multi-process and multi-machine deployments.
- **Payments** — `PaymentProvider` plugin interface with a Stripe
  implementation. Covers checkout session creation, webhook handling (role
  assignment on successful payment), and billing portal. Configurable under
  `payments:` in `site.yaml`.
- **Public file upload** — `POST /api/upload` endpoint with configurable size
  limits, allowed types, and storage subpath. Secured by optional auth and
  per-type permission.
- **Runtime feature flags** — `flag(name)` and `allFlags()` helpers; `env:`
  value syntax reads flags from environment variables at runtime. Configurable
  under `flags:` in `site.yaml`.
- **Transactional email** — `email.send()` plugin API with Markdown template
  support. Provider implementations for SMTP, Resend, Postmark, SendGrid, and a
  console (dev) sink. Configurable under `email:` in `site.yaml`.
- **Search improvements** — Configurable per-field weights, faceted search
  (config + API + response), snippet highlights, configurable `excerpt_length`,
  and Flex Object indexing. Existing `GET /api/search` response extended with
  `facets` and `highlights` fields.
- **CDN cache invalidation** — Plugin hooks trigger cache purge requests on
  content publish/update. Built-in support for Cloudflare, Fastly, Bunny, and a
  custom webhook target. Configurable under `system.cdn`.
- **Zero-downtime graceful shutdown** — The server drains in-flight requests
  before exiting. Drain timeout is configurable; integrates with systemd,
  Docker, Kubernetes, and Fly.io lifecycle hooks.
- **Structured logging** — Configurable log format (`text` or `json`), log level
  (`debug`, `info`, `warn`, `error`), and per-environment overrides. JSON output
  includes request IDs and trace correlation. Configurable under
  `system.logging`.
- **Distributed tracing** — OTLP trace export to any compatible backend (Jaeger,
  Tempo, Honeycomb, Datadog). Configurable sampling rate and service name under
  `system.tracing`. Log entries include `traceId` for correlation.
- **Backup and restore** — `dune backup` archives content, config, flex data,
  schemas, and uploads to a timestamped `.tar.gz`. `dune restore <file>` unpacks
  into the site root. Both support `--dry-run`.
- **`dune migrate:flex`** — Migrate Flex Object records to a new schema version.
  Supports lazy write-through (on next read) or eager migration via the CLI.
- **`dune generate:*` scaffolding** — `generate:plugin`, `generate:route`,
  `generate:form`, `generate:theme`, and `generate:schema` scaffold the
  respective component into the project.
- **`@dune/core/ui` component package** — Public-site Preact components:
  `SearchBar`, `LoginForm`, `ProfileCard`, `CommentSection`, `SubscriptionForm`,
  and `FormRenderer`. Importable from `@dune/core/ui` in theme TSX.
- **yaml-language-server schema annotation** — Generated `site.yaml` files now
  include a `# yaml-language-server: $schema=…` comment for in-editor validation
  and autocompletion.

### Security

- **OAuth account takeover via email matching** — An attacker controlling an
  OAuth provider account with a matching email could silently take over a local
  user account. Provider identity is now bound to the original sign-in provider;
  cross-provider email matching is blocked. (Critical)
- **Magic link tokens not enforced as single-use** — Tokens could be reused
  after the first redemption. A nonce store now marks tokens consumed on first
  use. (High)
- **Broken constant-time comparison in magic-link verification** — The HMAC
  comparison used a non-constant-time equality check, enabling timing-based
  token recovery. Replaced with `timingSafeEqual`. (High)
- **Forged site-user identity header accepted** — Requests could supply a
  crafted `x-dune-site-user` header to impersonate any user. The header is now
  stripped from all inbound requests before auth middleware runs. (High)
- **IDOR in billing portal** — The portal endpoint accepted a client-supplied
  Stripe customer ID, allowing access to another user's billing session. The
  stored `stripeCustomerId` is now used exclusively. (High)
- **Stripe webhook replay attack** — Webhook events lacked timestamp validation,
  allowing indefinite replay of captured events. Stripe's `Webhook-Timestamp`
  header is now validated against a configurable tolerance window. (High)
- **Upload path traversal via URL-normalisation** — URL-encoded path components
  in the upload subpath could escape the configured storage directory after
  normalisation. The resolved path is now containment-checked against the
  storage root. (High)
- **Open-redirect in auth callback** — The `next` query parameter in auth flows
  was not validated, enabling redirect to an arbitrary external URL after login.
  `sanitizeNext()` now restricts the target to same-origin paths. (Medium)
- **Magic links usable without `DUNE_AUTH_SECRET`** — If the secret was absent,
  magic links fell back to an insecure derivation. Startup now aborts if magic
  links are enabled and `DUNE_AUTH_SECRET` is not set. (Medium)
- **Email template value injection** — Interpolated values in Markdown email
  templates were rendered without escaping, allowing injection of arbitrary
  Markdown or HTML. Values are now HTML-escaped before interpolation. (Medium)
- **Redis rate-limit counter race condition** — `INCR` followed by `EXPIRE` was
  not atomic; a crash between the two commands left keys without TTL. Replaced
  with a single `SET NX EX` command. (Medium)
- **Raw SQL in PostgreSQL adapter error messages** — Failed query errors
  included the full SQL statement, which could leak schema or data details in
  logs. Error messages are now scrubbed to query type and table name only. (Low)
- **Tracing `currentTraceId` not request-scoped** — The tracer uses a
  closure-level variable for `currentTraceId`; under concurrent requests the
  value reflects the most-recently-started span across all in-flight requests.
  Documented as best-effort log correlation; an `AsyncLocalStorage`-based fix is
  tracked for a future release. (Low)

---

## [0.10.0] — 2026-05-13

### Added

- **MCP server** (`dune mcp:serve`) — JSON-RPC 2.0 over stdio, compatible with
  Claude Code, Cursor, and any MCP-capable agent. Exposes nine tools
  (`list_pages`, `get_page`, `get_page_source`, `search_content`,
  `get_taxonomy`, `get_config`, `get_runtime_info`, `list_templates`,
  `list_blueprints`) and five resources (`dune://site/config`,
  `dune://site/schema`, `dune://content/pages`, `dune://content/taxonomy`,
  `dune://content/blueprints`).
- **`dune upgrade`** — Updates the `@dune/core` specifier in `deno.json` to the
  latest JSR release. When running from a local source clone, prints the current
  version and the appropriate `git pull` command instead.
- **`dune validate`** — Whole-project lint: config structure, plugin spec
  pinning, template references, schema files, and content integrity (missing
  titles, duplicate routes, future dates). Supports `--json`.
- **`dune content:create <route>`** — Scaffold a new content page. Options:
  `--title`, `--template`, `--flat`, `--publish`, `--json`.
- **`dune content:delete <route>`** — Delete a content page. Requires
  `--confirm` or `--dry-run`.
- **`dune blueprint:list` / `blueprint:show` / `blueprint:validate`** — Inspect
  per-template frontmatter schemas from the CLI.
- **`dune deploy:init <target>`** — Scaffold deployment configuration for `fly`,
  `docker`, or `deno-deploy`.
- **`dune update:skills`** — Reinstall AI agent skill files from the current
  package into `.claude/skills/`.
- **`dune schema:export`** — Print the JSON Schema for `site.yaml` to stdout.
- **`GET /_dune/schema/config`** — HTTP equivalent of `schema:export`; returns
  the JSON Schema for `site.yaml`.
- **`GET /admin/api/introspect`** — Live runtime snapshot: page counts, plugins,
  theme, forms, and config summary. Requires admin auth.
- **`GET /admin/api/page-source`** — Return raw source (frontmatter + body) for
  a page by path. Requires `pages.read`.
- **`POST /admin/api/render-markdown`** — Server-side markdown-to-HTML
  conversion through the full rendering pipeline. Requires `pages.read`.
- **`POST /admin/api/dev/apply`** — Batched content and config mutations
  (`write`, `delete`, `frontmatter`, `config`, `plugin.install`). Dev mode only.
- **`GET /health/live` and `/health/ready`** — Split liveness and readiness
  probes for container and load balancer health checks.
- **`--json` flag** — Machine-readable output on `build`, `validate`,
  `content:list`, `content:check`, `content:create`, `content:delete`,
  `config:show`, `config:validate`, and all `blueprint:*` commands.
- **Agent skill files** — `dune new` now installs `.claude/skills/` files
  covering content, MCP, plugin authoring, schemas, auth, authz, email, and jobs
  conventions. `dune update:skills` reinstalls them.
- **`llms.txt` and `llms-full.txt`** — Served at `/_llms.txt` and
  `/_llms-full.txt`; structured documentation for agent ingestion.
- **`DuneEngine.storage`** — `StorageAdapter` is now part of the public
  `DuneEngine` interface, accessible to plugins and tooling.

### Fixed

- TSX content page components now receive `page.route` correctly.
- `dune upgrade` detects local source installs and redirects to `git pull`
  rather than attempting a `deno.json` rewrite.

### Security

- **Flex Object endpoint access control** — Role-based access control enforced
  on all Flex Object routes. (H1)
- **i18n endpoint permission checks** — All i18n admin routes now require the
  appropriate permission. (M2, L3)
- **Preview content handling hardened** — Preview fallback rendering and page
  access checks tightened. (M3, M5)
- **Plugin specifier allowlist tightened** — Allowed URL schemes for plugin
  install and apply restricted. (M4)
- **Migration importer path validation** — Path-containment checks added to all
  migration import handlers. (M6)
- **Rate limit IP bucketing hardened** — IP resolution for rate-limit keys
  tightened. (L1)
- **Dashboard endpoint permission check** — The admin dashboard endpoint now
  requires `pages.read`. (L2)
- **Upload body size limit** — Oversized request bodies are now rejected during
  streaming, before buffering. (L4)
- **Webhook delivery log sanitization** — Sensitive payload data is no longer
  written to delivery logs. (L5)

---

## [0.9.1] — 2026-05-07

Security release. All findings are from the May 2026 internal audit. No breaking
changes to public APIs.

### Critical

- **Path traversal in submission file download** — insufficient path validation
  on the file download endpoint allowed escape from the submissions directory.
  (CRIT-1)
- **Path traversal in flex object API** — same class of issue in the flex
  content read endpoint. (CRIT-2)
- **Collab WebSocket document scope not enforced** — authenticated users could
  open a collab session for paths outside the content index. Sessions are now
  bound to known page paths. (CRIT-3)
- **Admin context leak in public API handlers (multisite)** — in multisite
  deployments, public REST handlers could resolve to the wrong site's admin
  context. Threaded through request state instead of a global. (CRIT-4)
- **MDX co-located imports not path-contained** — import paths in MDX content
  were not restricted to the page's own directory. Confined to the page
  directory at load time. (CRIT-5)
- **Plugin `onRequest` cookie access** — plugins could read the admin session
  cookie via `onRequest`. Access restricted; plugin trust model documented.
  (CRIT-6)

### High

- **Admin path validation hardened** — the page path validator was strengthened
  against bypass techniques and re-applied consistently across all path-bearing
  admin handlers. (HIGH-1, HIGH-2)
- **Internal error details exposed on public routes** — unhandled exceptions
  returned internal error strings to unauthenticated callers. Responses scrubbed
  to generic messages; permission errors now return 403. (HIGH-3, HIGH-7)
- **Missing CSRF checks on mutation endpoints** — several admin mutation
  handlers (preview, editor save, submissions, logout) lacked CSRF validation.
  (HIGH-4, LOW-1)
- **Security headers missing on admin routes** — admin responses now emit a full
  set of security headers (`Content-Security-Policy`, `X-Frame-Options`,
  `X-Content-Type-Options`, `Referrer-Policy`). (HIGH-5, HIGH-6)
- **Webhook token comparison not constant-time** — replaced with a constant-time
  comparison to prevent timing-based token recovery. (HIGH-8)
- **Webhook body size uncapped** — incoming webhook payloads are now
  size-limited before parsing. (HIGH-9)
- **iframe auto-resize `postMessage` origin not validated** — the resize
  listener accepted messages from any origin and replied without pinning the
  target origin. Both tightened to the document origin. (HIGH-10, HIGH-11)
- **Inline HTML and SVG media not sandboxed** — HTML and SVG files served from
  the media store now include restrictive `Content-Security-Policy` headers; SVG
  served with correct content type. (HIGH-12, HIGH-13)
- **MDX output not sanitized for non-admin authors** — MDX rendered output now
  goes through the same `trusted_html`-gated sanitizer as markdown. Also fixed a
  double-encoding bug in the sanitizer that corrupted image URLs containing
  query parameters. (HIGH-14)
- **Collab WebSocket upgrade missing auth and origin checks** — the upgrade
  handshake now requires a matching `Origin` header and the `pages.update`
  permission. (HIGH-15, HIGH-16)
- **`adminPages.permission` field not enforced at request time** — the
  permission declared on `AdminPageRegistration` was stored but never checked.
  Now validated on each request. (HIGH-17)
- **Plugin-registered route paths not validated** — `publicRoutes.path` entries
  are now checked against reserved prefixes at bootstrap. (HIGH-18)
- **Plugin island specifiers not path-contained** — island file paths supplied
  by plugins are now validated against path-containment rules. (HIGH-19)
- **SSRF on outbound webhook delivery** — webhook target URLs are now checked
  against a scheme and host allowlist before delivery. (HIGH-20)
- **`X-Forwarded-For` trusted by default** — forwarding headers are no longer
  used for rate-limiting or session IP binding unless `trusted_proxies` is
  explicitly configured. (HIGH-20, HIGH-21)
- **Unimplemented `auth_provider.type` silently fell back to local auth** —
  startup now refuses if the configured auth provider type has no
  implementation. (HIGH-21)
- **Search API query size unbounded** — query string length and result count are
  now capped. (HIGH-23)

### Medium

- **Page frontmatter serialized via string interpolation** — switched to
  `@std/yaml` stringify for safe YAML output on page create. (MED-1)
- **`admin.path` config not validated at startup** — malformed admin path values
  are now rejected at bootstrap. (MED-2)
- **CORS origin reflected unconditionally** — the public API now requires a
  valid, matching `site.url` before reflecting the `Origin` header. (MED-3)
- **Audit log coverage gaps** — auth denial events (CSRF failures, permission
  checks) are now logged. Audit log path is contained within the site root.
  (MED-4, MED-5)
- **Public API pagination not bounds-checked** — `limit` and `offset` parameters
  are now clamped to safe integer ranges. (MED-7)
- **Unpublished page existence enumerable via public API** — 404 responses for
  unpublished pages are now indistinguishable from absent paths. (MED-8)
- **External auth provider role claims not validated** — LDAP/SAML provisioner
  now validates role claims against the configured allowed role list. (MED-9)
- **PBKDF2 iterations below OWASP 2024 minimum** — bumped to 600 000 iterations;
  existing hashes are transparently rehashed on next successful login. (MED-10)
- **No per-account login lockout** — added a per-account lockout counter
  alongside the existing IP-based rate limit. (MED-11)
- **Plugin install accepted unpinned versions** — `dune plugin:install` now
  requires a pinned version specifier. (MED-12)
- **Theme install SSRF and integrity** — theme installation is now restricted to
  local registry slugs, with SSRF guards and archive hash verification. (MED-13)
- **Plugin `onRequest` could intercept admin responses** — admin-prefix paths
  are now excluded from plugin `onRequest` short-circuit. (MED-14)
- **Media URL rewriter gaps** — the href/src rewriter now handles single-quoted
  attributes and rejects unsafe URL schemes. (MED-15, MED-16)
- **Image processing without input size limits** — uploaded images are now
  size-checked before being passed to the processing pipeline. (MED-17)
- **Submission body size checked after parse** — the payload size cap now
  applies before JSON parsing. (MED-19)
- **`FormDefinition.enabled` flag** — forms can now be disabled via
  `enabled: false`; the public submissions API returns 404 for disabled forms.
  (MED-20)
- **`FileSystemAdapter` path-containment guard** — all storage operations now
  verify the resolved path remains within `rootDir`. (MED-21)
- **Collab WebSocket resource limits** — per-connection limits added for frame
  size, simultaneous connections, and message rate. (MED-22)
- **`withGuards()` helper for admin route handlers** — new utility composing
  auth, permission, and CSRF checks into a single call. (MED-23)
- **Open redirect on post-login `?next=`** — redirect target is now restricted
  to same-origin paths. (MED-24)

### Low

- **`/api/nav` and `/api/config/site` unrate-limited** — rate limits added to
  the remaining unguarded public read endpoints. (LOW-2)
- **`/health` information disclosure** — the health endpoint now returns a
  minimal response by default; detailed stats require a configurable
  `health_token`. (LOW-3)
- **Log injection via request paths** — paths written to error logs are now
  sanitized (control characters removed, length capped). (LOW-4)
- **Plugin name parameter validation tightened** — the plugin name segment in
  admin API routes enforces a strict allowlist and rejects path traversal via
  dot-segments. (LOW-5)
- **Filesystem paths in MDX error logs** — internal paths are redacted from
  error logs in production. (LOW-6)
- **Submission read endpoints missing permission check** — GET routes for
  submission data now require the `submissions.read` permission. (LOW-8)
- **User-supplied YAML parsed with extended schema** — all user-facing YAML
  parsing now uses the `"core"` schema, disabling implicit type coercions.
  (LOW-10)

---

## [0.9.0] — 2026-05-07

### Breaking

- **Admin panel rewritten as Fresh 2 file-system routes** — The monolithic
  `createAdminHandler` and its 16 supporting `src/admin/ui/*.ts` files have been
  deleted (~12 700 lines removed). The admin panel is now implemented via
  `src/admin/routes/` (80 route files) with proper Fresh 2 middleware, layout,
  and 12 Preact island components. The admin URL structure and all existing
  functionality are preserved; only the internal implementation changed.
  - `createAdminHandler` / `AdminServerConfig` removed from `@dune/core` public
    API.
  - `src/cli/site-handler.ts` deleted. Framework integrators previously using
    `createProductionSiteHandler` or `createDevSiteContext` directly should
    migrate to `createDuneApp()` from `src/cli/fresh-app.ts`.
- **`PLUGIN_API_VERSION` bumped to `"0.7"`** — Plugins that check for `"0.6"`
  with strict equality should update their guard.

### Added

- **`DunePlugin.publicRoutes`** — Plugins can register public-facing Fresh
  routes via `publicRoutes` instead of the `onRequest` hook. Each route is a
  proper Fresh handler with `ctx.render()`, middleware, and island support.
  Preferred for stable named endpoints.
- **`DunePlugin.adminPages`** — Plugins can contribute pages to the admin panel.
  Each page is rendered inside the admin shell (sidebar, header, auth)
  automatically.
- **Theme island auto-discovery** — `collectThemeIslands()` walks the full theme
  inheritance chain and registers all `islands/*.tsx` files automatically. Child
  themes can use parent islands without manual configuration.
- **TSX content page island support** — `collectContentIslands()` scans TSX
  content pages for relative imports that resolve into any `islands/` directory
  and adds them to the bundle automatically.
- **Headless mode** — `dune new --headless` scaffolds a headless Dune site.
  `mountDuneAdmin(app, ctx)` and `getDuneAdminIslands()` in `@dune/core/admin`
  let Fresh developers add Dune's admin panel to their own app without
  surrendering the `/*` catch-all. `getContent()` / `ContentApi` in
  `@dune/core/content` provide typed access to the content engine.
- **Auth provider wired from config** — `admin.auth_provider` in `system.yaml`
  (`ldap` / `saml`) is now actually honoured at bootstrap. Previously
  `LocalAuthProvider` was always used regardless of config.
- **`BootstrapOptions.authProvider`** — Pass a custom auth provider at startup
  to override both config and the local default (useful for OIDC, SSO).

---

## [0.8.4] — 2026-05-04

### Fixed

- **Co-located audio and video not rewritten** — `<source src="./file.mp3">`,
  `<audio src="./file.mp3">`, and `<video src="./file.mp4">` relative references
  were not rewritten to absolute URLs, causing 404s in the browser. A new media
  resolver pass handles these elements identically to the existing `<img>`,
  `<a>`, and `<iframe>` passes.

---

## [0.8.3] — 2026-05-04

### Fixed

- **Co-located iframe src not rewritten** — `.html` was missing from
  `MEDIA_EXTENSIONS`, so HTML files were never indexed by `discoverMedia()`.
  `ctx.media.get('file.html')` always returned null, silently skipping the
  iframe src rewrite introduced in 0.8.2.

- **Iframe regex failed on multiline tags** — The previous `[^>](?!src=)`
  pattern did not match `<iframe>` opening tags where attributes span multiple
  lines (e.g. `width`, `height`, and `src` on separate lines). Replaced with
  `[\s\S]*?` (lazy dotall) which handles both inline and multiline tags
  correctly.

---

## [0.8.2] — 2026-05-04

### Added

- **MDX co-located imports** — MDX files can now import components using
  relative paths co-located alongside the post file
  (`import Chart from './Chart.tsx'`). Relative imports are resolved server-side
  and merged into the MDX component scope alongside the theme registry.
  Co-located imports take precedence over registry components, so a post can
  override a theme-wide component for its own use. All three import forms are
  supported: default, named, and namespace.

- **Co-located iframe embeds with automatic height synchronisation** —
  Co-located `.html` files can be embedded as iframes using a relative
  `<iframe src="./file.html">` in content. Dune rewrites the src to an absolute
  URL, serves the file as `text/html`, and automatically injects scripts on both
  sides of the frame boundary so the iframe resizes to fit its content exactly —
  no fixed height needed. Multiple iframes on the same page resize
  independently. Requires `trusted_html: true` at page or site level.

### Fixed

- **Spurious route collision warnings** — When a route collision involves an
  unpublished page, Dune now silently prefers the published one without logging
  a warning. Eliminates false positives for intentional cases such as a
  `README.md` sitting alongside a `default.md` in a submodule.

---

## [0.8.1] — 2026-04-23

### Fixed

- **Preact import map** — the `preact/` trailing-slash catch-all entry has been
  removed from Dune's `deno.json`. `npm:` specifiers are not hierarchical URLs
  and esbuild's `@deno/loader` was failing to resolve subpath imports (e.g.
  `preact/hooks`) against the prefix. Explicit entries for `preact/hooks`,
  `preact/jsx-runtime`, and `preact/jsx-dev-runtime` cover all subpaths used
  internally and in theme islands.

### Internal

- `createProductionSiteHandler`, `createDevSiteContext`, and `buildSitePrebuilt`
  in `src/cli/site-handler.ts` are now marked deprecated. They remain in place
  for the multisite manager and SSG builder but are no longer used by the
  single-site `dune serve` and `dune dev` paths, which route through
  `createDuneApp()` instead.

---

## [0.8.0] — 2026-04-23

### Added

- **Island components** — themes can now place Preact components in
  `themes/{name}/islands/` and they will be automatically bundled with esbuild
  and hydrated client-side via Fresh's boot script. Any Preact hooks are
  available; props must be JSON-serialisable. In dev mode, Fresh watches the
  `islands/` directory and rebuilds the bundle on save without requiring a
  server restart.

- **`onRequest` hook now fires for request interception** — the `onRequest`
  lifecycle hook fires at the start of every request, before Dune's routing
  pipeline. Plugins can call `setData(response)` + `stopPropagation()` to
  short-circuit routing and return a custom response immediately — enabling
  custom API endpoints, auth guards, and per-request middleware without forking
  the serve command.

### Changed

- **Fresh-first architecture** — Fresh now owns the server and the full request
  lifecycle. Dune's routing, admin panel, API, feeds, static files, and plugin
  hooks are assembled as Fresh middleware via the new internal `createDuneApp()`
  factory. This supersedes the previous passthrough pattern and is a new
  foundation for island hydration. Behaviour is identical for site authors;
  `dune serve` and `dune dev` work as before.

### Fixed

- **Plugin loading with relative root** — `dune serve .` (or any relative root
  path) was constructing `file://plugins/api.ts` instead of
  `file:///abs/path/plugins/api.ts`, causing dynamic plugin imports to fail.
  Root is now resolved to an absolute path at bootstrap entry.

---

## [0.7.5] — 2026-04-22

### Changed

- **Fresh 2 render pipeline** — `dune serve` and `dune dev` now route HTML
  requests through a Fresh 2 `App` instance. Pages are rendered via
  `ctx.render()` instead of raw `preact-render-to-string`, so Fresh can inject
  its boot script and manage client-side hydration. This is the foundational
  step for island support.

  Non-HTML requests (API, admin, static assets, POST/PUT/DELETE) bypass Fresh
  and are handled directly by the Dune handler, so existing behaviour is
  unchanged.

  **For site authors**: no changes required. Sites serve and behave identically;
  the boot script added to HTML pages is a benign no-op until islands are
  registered.

  **For framework integrators** using `createProductionSiteHandler` or
  `createDevSiteContext` directly: both now return handlers typed
  `(req: Request, renderJsx?: RenderJsx) => Promise<Response>`. Pass a custom
  `renderJsx` (e.g. `ctx.render` from a Fresh route context) to override
  rendering per-request; omit it to use the default preact-render-to-string
  fallback.

- **`RenderJsx` type exported** from `@dune/core` (`src/cli/site-handler.ts`) —
  `(jsx: unknown, statusCode?: number) => Response | Promise<Response>`.

- **`DuneRoutes.contentHandler`** now accepts an async `renderJsx` (return type
  `Response | Promise<Response>`), enabling use of `ctx.render()` which is
  inherently async in Fresh 2.

---

## [0.7.4] — 2026-04-17

### Security

Full audit of new attack surface added since v1.0. No exploited issues; every
finding below is defence in depth against author/editor-role compromise, hostile
migration input, or cheap DoS. See
`/Users/xrs/.claude/plans/it-s-time-to-once-buzzing-fog.md` for the findings
matrix.

- **HTML sanitizer** (`src/security/sanitize-html.ts`) — hand-rolled tokenizer
  sanitiser with an allowlist of tags and per-tag attributes. Strips `<script>`,
  `<iframe>`, event handlers, `style`, and any attribute whose value contains
  `javascript:` / `data:text/html`. Applied to:
  - `renderText` and `renderColumns` in the page-builder sections renderer
    (fixes H1 — stored XSS via richtext section fields).
  - `MarkdownHandler.renderToHtml` (fixes H2 — marked v15 passes raw HTML
    through by default). Opt-out via `site.trusted_html: true` in `site.yaml` or
    `trusted_html: true` in a page's own frontmatter.
  - WordPress WXR importer in `src/cli/migrate.ts` (fixes H3 — imported post
    bodies were written unsanitised). Opt-out via `--trust-source`.
- **Fixed: `trusted_html` opt-out was silently ignored** — `ctx.site` was always
  `undefined` in the markdown renderer because `buildMinimalRenderContext` never
  received the site config, and per-page frontmatter was not read either. Fixed
  by threading `site?: SiteConfig` through `PageLoaderOptions` → engine →
  `buildMinimalRenderContext`, pre-resolving the flag as `trustedHtml?: boolean`
  on `RenderContext`, and checking `ctx.trustedHtml` in the renderer. Both
  `site.trusted_html` (site.yaml) and `trusted_html` (page frontmatter) now work
  correctly.
- **URL scheme allowlist** (`src/security/urls.ts`) — `isSafeUrl` / `safeUrl`
  accept only `http:`, `https:`, `mailto:`, `tel:`, anchor fragments, and
  relative paths. Rejects `javascript:`, `data:`, `vbscript:`, `file:`,
  tab/newline obfuscation, and leading whitespace. Applied to every CTA/image
  URL in page-builder sections and to marketplace repository/demo links (fixes
  H4).
- **Template name validation** — `ThemeLoader.loadTemplate` rejects any name
  that doesn't match `/^[a-zA-Z0-9_-]+$/` before using it in a path join.
  Frontmatter can no longer request `../../etc/passwd` (fixes M1).
- **CSP tightened** — admin `img-src` narrowed from `'self' data: blob: *` to
  `'self' data: blob: https:`. Rejects attacker-host `http://` exfil pixels
  (fixes M2).
- **Rate limiting on public API** — extracted the admin rate limiter into
  `src/security/rate-limit.ts` and applied a 120 req/min per-IP budget to
  `/api/search`, `/api/collections`, `/api/taxonomy/*`, `/api/pages`,
  `/api/flex/*`, and the `/search` page (fixes M3).
- **Audit log sharding** — `AuditLogger` rotates to
  `{runtimeDir}/audit/YYYY-MM-DD.jsonl`. Queries read only the shards within the
  requested date range instead of slurping the full file on every request.
  Legacy single-file logs continue to be read as a fallback so no history is
  lost on upgrade (fixes M4).
- **Password strength** — new `src/security/password-strength.ts` rejects a
  small blocklist of common passwords, single-character runs, and trivial
  sequential patterns in addition to the existing 12-char minimum. Applied to
  user create and password-change endpoints (fixes M5).
- **Metrics redaction** — slow-query strings are truncated to 80 characters
  before being stored, preventing arbitrarily long user-supplied search / filter
  text from surfacing on the admin metrics dashboard (fixes M6).
- **Plugin auto-discovery is opt-in** — `plugins/*.ts` are no longer auto-loaded
  unless `auto_discover_plugins: true` is set at the top level of `site.yaml`.
  Reduces blast radius of a rogue file dropped into the plugins directory (fixes
  L1).
- **Form-validator ReDoS guard** — blueprint `validate.pattern` patterns with
  nested quantifiers (`(x+)+`, `(x*)+`, etc.) are rejected at validation time,
  and the input length fed to `RegExp#test` is capped at 10 000 characters
  (fixes L2).
- **CORS misconfiguration warning** — the API layer emits a one-shot warning
  when `site.url` is missing or invalid and the origin is being reflected back,
  surfacing the misconfiguration (fixes L3).
- **Marketplace image URL validation** — plugin `iconUrl` and theme
  `screenshotUrl` are now accepted only when they resolve to `https:` (or
  protocol-relative); all other schemes are silently dropped (fixes L4).
- **Form upload hardening** — new `src/security/uploads.ts` gates
  form-submission file uploads behind a server-side extension allowlist (images,
  PDF, office docs, txt, csv, zip). The stored content-type is derived from the
  extension, discarding the attacker-controlled `file.type`. `.php`, `.sh`,
  `.exe`, `.html`, `.svg`, `.js`, and other script/executable formats are
  rejected. Submission file downloads now set `X-Content-Type-Options: nosniff`
  so a tampered content-type can't be reinterpreted by the browser.
- **Form-submission body size cap** — form submission handlers now reject
  requests whose `Content-Length` exceeds 55 MB with a `413 Request too large`
  response, before `req.formData()` buffers the body into memory. Closes a cheap
  memory-DoS where a client could stream a multi-hundred-MB multipart body and
  rely on the per-file cap only being applied post-parse.
- **Admin media upload body size cap** — `POST /admin/api/upload-media` now
  applies the same `Content-Length` pre-check, gated by a new
  `admin.maxUploadMb` config setting (default 100 MB). Defence in depth against
  compromised-credential or CSRF-driven DoS; operators with large media
  libraries can raise the ceiling without touching code.

### Tests

- New test suites under `tests/security/` covering the sanitiser, URL allowlist,
  rate limiter, password strength, upload allowlist, and body-size gate. 75 new
  tests; 679 total passing.

---

## [0.7.3] — 2026-04-17

### Fixed

- **Raw HTML media refs in markdown** — `<img src="file.jpg">` and
  `<a href="doc.pdf">` tags embedded in markdown content are now rewritten to
  absolute route-based URLs, matching the existing behaviour for markdown
  `![](src)` and `[](href)` syntax.

---

## [0.7.1] — 2026-04-17

### Fixed

- **Relative links in markdown** — bare relative hrefs (`myfile.pdf`,
  `./doc.pdf`) are now rewritten to absolute route-based URLs before rendering.
  Fixes broken links caused by Dune's no-trailing-slash URL scheme resolving
  relative paths against the wrong parent. Non-relative URLs (`http://`,
  `/root`, `mailto:`, `#anchor`) and unknown filenames pass through untouched.
- **Template cache auto-invalidation** — templates in production (`dune serve`)
  are now reloaded automatically when their file changes, without requiring a
  server restart. Mtime is rechecked on each cache hit; stale entries are
  evicted and re-imported.

---

## [0.7.0] — 2026-04-16

### Breaking

- **Media URLs changed.** Co-located media is now served at route-equivalent
  paths with numeric prefixes stripped — `02.blog/01.post/cover.jpg` is served
  at `/blog/post/cover.jpg`. The old `/content-media/` prefix is still accepted
  by the dev and production servers for backward compatibility, but the SSG
  static build outputs files at the new paths only. Update any hardcoded
  `/content-media/` URLs in templates or content.

### Added

- **Flat-file pages.** Pages no longer require their own folder. A file named
  `01.my-post.md` inside a parent folder is treated as an ordered leaf page at
  `/parent/my-post`. Folders win on route collision.
- **`order` frontmatter field.** Set sort position explicitly without renaming
  files — `order: 3` in frontmatter overrides the numeric folder/filename
  prefix. Pages without a prefix and without `order` sort alphabetically after
  all explicitly-ordered pages.
- **`dune --version` / `-V`.** Prints version and install source
  (`jsr:@dune/core` or `source: /path/to/clone`) for easy diagnosis of
  local-vs-JSR mismatches.

### Fixed

- Multilingual page variants (`default.md`, `default.fr.md`, `default.de.md`)
  were incorrectly treated as route collisions and dropped from the index. They
  now correctly coexist as separate language variants of the same route.
- Contact form redirect failed behind a reverse proxy due to missing
  `X-Forwarded-Proto` header handling.
- Form handlers did not collect multi-value fields (e.g. checkboxes with the
  same name) — only the last value was kept.

---

## [0.6.0] — 2026-03-28

**Theme: Ready for everything.** Stable APIs, long-term support, general
availability.

### Added

#### Visual Page Builder

- New `src/sections/` module: `SectionDef`, `SectionField`, `SectionInstance`
  types
- 10 built-in section types: hero, features, testimonials, CTA, gallery,
  pricing, FAQ, rich text, columns, contact
- `SectionRegistry` singleton (`sectionRegistry`) — register custom section
  types from plugins
- `renderSections()` — server-side HTML renderer with self-contained styles
- Admin: `GET /admin/pages/builder?path=` Visual Page Builder UI (drag-and-drop
  canvas, section palette, field editors, desktop/tablet/mobile preview)
- Admin: `GET /admin/api/sections` — section library JSON endpoint
- Routing: pages with `layout: "page-builder"` are rendered via
  `renderSections()` instead of markdown
- Classic page editor now has a **Builder** toolbar button

#### Migration Tools (CLI)

- `dune migrate:from-grav <src>` — import a Grav site preserving folder
  structure, frontmatter, and media
- `dune migrate:from-wordpress <src>` — import a WordPress WXR export (posts,
  pages, categories, tags)
- `dune migrate:from-markdown <src>` — import any flat/nested markdown folder
- `dune migrate:from-hugo <src>` — import a Hugo site (YAML/TOML/JSON
  frontmatter, static assets)
- All migration commands support `--dry-run`, `--verbose`, `--out <dir>`

#### Marketplace

- Admin: `GET /admin/marketplace` — unified plugin + theme discovery page with
  Plugins/Themes tabs
- Admin: `GET /admin/api/registry/plugins` — bundled plugin registry JSON
  endpoint
- Admin: `POST /admin/api/plugins/install` — adds a JSR plugin entry to
  `config/site.yaml`
- Bundled plugin registry (`src/admin/registry/plugins.json`) — 10 first-party
  plugins with verified badges, download counts, hook lists, and JSR specifiers
- Bundled theme registry updated (`src/admin/registry/themes.json`) — 6 themes
  with verified badges and download counts
- Marketplace nav item added to Admin sidebar

#### API Stability

- **Version bumped to 0.6.0** — all public exports in `src/mod.ts` are now
  stable
- `PLUGIN_API_VERSION` updated to `"0.6"` in `@dune/core/plugins`
- Named JSR sub-module exports added: `@dune/core/plugins`,
  `@dune/core/sections`
- `DunePlugin`, `HookEvent`, `PluginApi` interfaces annotated `@since 0.1.0` /
  frozen since 0.6.0
- `SectionDef`, `SectionInstance`, `sectionRegistry`, `renderSections` added to
  public API

### Changed

- `PageFrontmatter` now includes `sections?: Array<{id, type, ...fields}>`
  (additive, no breaking change)

---

## [0.5.0] — 2026-03-28

### Added

- **Static Site Generation** — `dune build --static`; incremental builds;
  `--hybrid` edge deployment mode
- **Advanced Caching** — ETag/304, Cache-Control + SWR, in-process page cache
  with TTL + FIFO eviction (`src/cache/`)
- **Audit Logging** — append-only JSONL audit log; 15 event types; admin UI +
  API (`src/audit/`)
- **Performance Monitoring** — request latency percentiles (p50/p95/p99), slow
  query logging, memory stats; `/admin/metrics` dashboard (`src/metrics/`)
- **Multi-Stage Workflows** — configurable stages and role-based transitions in
  `site.yaml` (`src/workflow/`)
- **Machine Translation** — DeepL, Google Translate, LibreTranslate providers;
  `POST /admin/api/i18n/translate-page` (`src/mt/`)
- **RTL Language Support** — `isRtl()`, `directionOf()`; `TemplateProps.dir`;
  auto `dir="rtl"` injection; admin panel RTL mirroring (`src/i18n/rtl.ts`)
- **Pluggable Auth Provider** — `AuthProvider` interface; `LocalAuthProvider`;
  LDAP and SAML stubs (`src/admin/auth/provider.ts`)

---

## [0.4.0]

### Added

- Real-time collaboration — WebSocket OT-based concurrent editing, presence
  indicators, change attribution, auto-save (`src/collab/`)
- Advanced search — faceted filtering, autocomplete, search analytics
- Outbound webhooks — configurable per event type, delivery log with retry
  tracking
- Incoming webhooks — `POST /api/webhook/incoming`; token-auth with `$ENV_VAR`
  expansion; `rebuild` and `purge-cache` actions
- Internal comments — page-level threads with resolution status; block-anchored
  annotations; `@mention` notifications
- Multi-site management — `MultisiteManager`, hostname/path-prefix routing,
  shared themes, `@site.*` collection sources (`src/multisite/`)
- Media upload/delete — `POST /admin/api/media/upload`,
  `DELETE /admin/api/media`; upload UI in media library and page editor
- Block type picker — "Add Block" opens type menu; non-image media insert emits
  link block
- File-type pages — `file:` frontmatter → routing-layer redirect to co-located
  file; `fileUrl` on `PageIndex`

---

## [0.3.0]

### Added

- Theme SDK helpers — `paginate`, `formatDate`, `getCanonicalUrl`, `sortPages`,
  `groupByYear`, `truncate` (`src/theme-helpers/`)
- Live theme switching — `engine.switchTheme(name)`; persists to `site.yaml`;
  `onThemeSwitch` hook
- Theme configuration — `config_schema` in `theme.yaml`;
  `TemplateProps.themeConfig`; admin Theme tab
- Plugin auto-discovery — scans `plugins/` directory for `.ts` files
- Search UI — public `/search` route; debounced live JS search;
  theme-overridable via `"search"` template
- RSS/Atom feeds — `/feed.xml` (RSS 2.0) and `/atom.xml` (Atom 1.0); `site.feed`
  config
- XML sitemap enhancements — `exclude` patterns, per-route `changefreq`,
  `<image:image>` entries

---

## [0.2.0]

### Added

- MDX format handler (`src/content/formats/mdx.ts`)
- Image processing pipeline — resize, convert, cache; `sharp`-based; focal point
  support
- Admin panel — authentication, sessions, dashboard, block editor, media library
- Content workflow — draft/in_review/published/archived status
- Revision history with visual diff
- i18n translation status dashboard; side-by-side translation editing;
  Translation Memory
- Production hardening — security headers, gzip, cache headers, error pages,
  health endpoint
- Auto-generated XML sitemap

---

## [0.1.0]

### Added

- Core engine — content scanning, routing, rendering
- Markdown, TSX, MDX format handlers
- File system storage adapter
- Configuration system — YAML + defaults + validation
- Taxonomy system
- Collection engine (query language, pagination)
- Full-text search engine
- CLI — `new`, `dev`, `build`, `serve`
- Theme system — template loading, inheritance
- Plugin system — hook registry, lifecycle events

---

## Migration guide — v0.5 to v0.6

There are no breaking changes between v0.5 and v0.6. The `src/mod.ts` public API
is a strict superset of v0.5. If you import from `@dune/core` and your code
compiled against v0.5, it will compile against v0.6 without changes.

The only intentional change is **additive**:

- `PageFrontmatter.sections` is a new optional field.
- `@dune/core/sections` is a new sub-module export.
- `PLUGIN_API_VERSION` changed from `"0.3"` to `"0.6"`. If your plugin checks
  this value with a strict equality check, update it accordingly.
