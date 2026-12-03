/**
 * dune new [dir] — Scaffold a new Dune site.
 */

const SITE_YAML = `# yaml-language-server: $schema=https://dune.dev/schema/config/1.0
title: My Dune Site
description: A flat-file CMS powered by Deno Fresh
url: http://localhost:3000
author:
  name: ""
theme:
  name: starter
# Home page: which folder serves as "/". Autodetected if omitted
# (uses the first ordered folder, e.g. 01.home/).
# home: home
taxonomies:
  - category
  - tag

# Plugins. The admin panel is a plugin like any other: core loads only what is
# listed here. Remove this entry to run without an admin.
plugins:
  - src: jsr:@dune/plugin-admin@^5
`;

const SYSTEM_YAML = `content:
  dir: content
debug: false
`;

const THEME_YAML = `name: starter
description: Default starter theme for Dune
version: "0.1.0"
`;

const LAYOUT_TSX = `/** @jsxImportSource preact */
import { h } from "preact";
import NavToggle from "../islands/NavToggle.tsx";

const NAV_LINKS = [
  { label: "Home", href: "/" },
  { label: "Blog", href: "/blog/" },
];

export default function Layout({ children, site }: any) {
  return (
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>{site?.title ?? "Dune Site"}</title>
        <style>{\`
          body { font-family: system-ui, sans-serif; max-width: 800px; margin: 2rem auto; padding: 0 1rem; line-height: 1.6; color: #333; }
          h1 { margin-bottom: 0.5rem; }
          pre { background: #f5f5f5; padding: 1rem; border-radius: 4px; overflow-x: auto; }
          code { font-family: "SF Mono", Monaco, monospace; font-size: 0.9em; }
          a { color: #0066cc; }
          img { max-width: 100%; }
          header { display: flex; align-items: center; justify-content: space-between; margin-bottom: 2rem; }
          .nav-desktop a { margin-right: 1rem; }
          .nav-mobile { position: relative; }
          .nav-toggle-btn { background: none; border: 1px solid #ccc; border-radius: 4px; padding: 0.3rem 0.6rem; cursor: pointer; font-size: 1.1rem; }
          .nav-mobile-menu { position: absolute; right: 0; top: 2rem; background: #fff; border: 1px solid #eee; border-radius: 4px; padding: 0.5rem 0; list-style: none; margin: 0; min-width: 140px; box-shadow: 0 2px 8px rgba(0,0,0,0.1); }
          .nav-mobile-menu li a { display: block; padding: 0.5rem 1rem; }
          @media (min-width: 600px) { .nav-mobile { display: none; } }
          @media (max-width: 599px) { .nav-desktop { display: none; } }
        \`}</style>
      </head>
      <body>
        <header>
          <a href="/"><strong>{site?.title ?? "Home"}</strong></a>
          <nav class="nav-desktop">
            {NAV_LINKS.map(({ label, href }) => <a key={href} href={href}>{label}</a>)}
          </nav>
          {/* NavToggle is a Preact island — it hydrates in the browser for mobile nav */}
          <NavToggle links={NAV_LINKS} />
        </header>
        <main>{children}</main>
        <footer style={{ marginTop: "3rem", borderTop: "1px solid #eee", paddingTop: "1rem", color: "#999" }}>
          <p>Powered by Dune</p>
        </footer>
      </body>
    </html>
  );
}
`;

const NAV_TOGGLE_TSX = `/** @jsxImportSource preact */
import { useState } from "preact/hooks";

interface NavLink { label: string; href: string; }

/**
 * Mobile navigation toggle island.
 *
 * This is a Preact island — it renders on the server first, then hydrates in
 * the browser so the button and menu are interactive. It is imported in
 * \`components/layout.tsx\` alongside the server-rendered desktop nav.
 *
 * Add new links to NAV_LINKS in layout.tsx — they are passed as props here so
 * the same list drives both the desktop and mobile menus.
 */
export default function NavToggle({ links }: { links: NavLink[] }) {
  const [open, setOpen] = useState(false);
  return (
    <div class="nav-mobile">
      <button
        class="nav-toggle-btn"
        aria-expanded={open}
        aria-label={open ? "Close menu" : "Open menu"}
        onClick={() => setOpen((o) => !o)}
      >
        {open ? "✕" : "☰"}
      </button>
      {open && (
        <ul class="nav-mobile-menu">
          {links.map(({ label, href }) => (
            <li key={href}><a href={href}>{label}</a></li>
          ))}
        </ul>
      )}
    </div>
  );
}
`;

const DEFAULT_TEMPLATE = `/** @jsxImportSource preact */
import { h } from "preact";
import { EditableMarkdown, EditableText } from "@dune/core/ui/editable";
import StaticLayout from "../components/layout.tsx";

export default function DefaultTemplate({ page, site, Layout, children }: any) {
  const fm = page?.frontmatter ?? {};
  const LayoutComponent = Layout ?? StaticLayout;
  return (
    <LayoutComponent site={site}>
      <article>
        <h1>
          <EditableText field="title" sourcePath={page?.sourcePath}>{fm.title}</EditableText>
        </h1>
        {fm.date && <time style={{ color: "#999" }}>{fm.date}</time>}
        <EditableMarkdown sourcePath={page?.sourcePath}>
          <div>{children}</div>
        </EditableMarkdown>
      </article>
    </LayoutComponent>
  );
}
`;

const BLOG_TEMPLATE = `/** @jsxImportSource preact */
import { h } from "preact";
import { EditableMarkdown, EditableText } from "@dune/core/ui/editable";
import StaticLayout from "../components/layout.tsx";

/**
 * Blog listing template — renders the page's declarative collection
 * (frontmatter \`collection:\`) as a linked, dated, tagged post list.
 */
export default function BlogTemplate({ page, site, Layout, collection, children }: any) {
  const fm = page?.frontmatter ?? {};
  const LayoutComponent = Layout ?? StaticLayout;
  const posts = collection?.items ?? [];
  return (
    <LayoutComponent site={site}>
      <article>
        <h1>
          <EditableText field="title" sourcePath={page?.sourcePath}>{fm.title}</EditableText>
        </h1>
        <EditableMarkdown sourcePath={page?.sourcePath}>
          <div>{children}</div>
        </EditableMarkdown>
        {posts.length > 0 && (
          <ul style={{ listStyle: "none", padding: 0 }}>
            {posts.map((post: any) => (
              <li key={post.route} style={{ margin: "1rem 0" }}>
                <a href={post.route} style={{ fontWeight: 600 }}>
                  {post.frontmatter?.title ?? post.route}
                </a>
                {post.frontmatter?.date && (
                  <span style={{ color: "#999", marginLeft: "0.5rem" }}>
                    — {post.frontmatter.date}
                  </span>
                )}
                {Array.isArray(post.frontmatter?.taxonomy?.tag) && (
                  <div style={{ color: "#888", fontSize: "0.85rem" }}>
                    {post.frontmatter.taxonomy.tag.join(", ")}
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </article>
    </LayoutComponent>
  );
}
`;

const ERROR_TEMPLATE = `/** @jsxImportSource preact */
import { h } from "preact";
import StaticLayout from "../components/layout.tsx";

/**
 * Error template — used for 404s and other error responses.
 * Receives a synthetic page with the status code and reason phrase.
 */
export default function ErrorTemplate({ page, site, Layout }: any) {
  const LayoutComponent = Layout ?? StaticLayout;
  const status = page?.frontmatter?.statusCode ?? 500;
  const reason = page?.frontmatter?.message ?? "Something went wrong";
  return (
    <LayoutComponent site={site}>
      <article style={{ textAlign: "center", padding: "3rem 0" }}>
        <h1>{status}</h1>
        <p style={{ color: "#666" }}>{reason}</p>
        <p><a href="/">← Back to the start</a></p>
      </article>
    </LayoutComponent>
  );
}
`;

const HOME_MD = `---
title: Welcome to Dune
template: default
published: true
taxonomy:
  category: [general]
---

# Welcome to Your Dune Site

This is your new flat-file CMS site. Content is files — no database required.

## Getting Started

- Edit this file at \`content/01.home/default.md\`
- Add new pages by creating folders in \`content/\`
- Customize the theme in \`themes/starter/\`

## Quick Links

- **Folder = page** — Your directory structure IS your site structure
- **Frontmatter = config** — YAML metadata controls everything
- **Markdown for prose** — Write in Markdown, render with themes
`;

const BLOG_MD = `---
title: Blog
template: blog
published: true
collection:
  items:
    "@self.children": true
  order:
    by: date
    dir: desc
taxonomy:
  category: [blog]
---

# Blog

Check back soon for posts.
`;

const FIRST_POST = `---
title: Hello World
date: "${new Date().toISOString().split("T")[0]}"
template: default
published: true
taxonomy:
  category: [blog]
  tag: [welcome, dune]
---

# Hello World

This is your first blog post. Edit it at \`content/02.blog/01.hello-world/post.md\`.

## What's Next

1. Create more posts in \`content/02.blog/\`
2. Customize your theme in \`themes/starter/\`
3. Add taxonomy pages for categories and tags
`;

/** VSCode settings — wires YAML schema for site.yaml autocompletion */
const VSCODE_SETTINGS = `{
  // Dune config schema — validates and autocompletes config/site.yaml
  // Requires the Red Hat YAML extension (redhat.vscode-yaml)
  "yaml.schemas": {
    "http://localhost:3000/_dune/schema/config": [
      "config/site.yaml",
      "config/system.yaml",
      "config/theme.yaml"
    ]
  },
  "[yaml]": {
    "editor.defaultFormatter": "redhat.vscode-yaml"
  }
}
`;

/** Claude Code MCP server config for this site */
const MCP_JSON = `{
  "mcpServers": {
    "dune": {
      "command": "deno",
      "args": ${JSON.stringify(ENTRYPOINT_MCP_ARGS)},
      "cwd": "."
    }
  }
}
`;

const DENO_JSON = `{
  "imports": {
    "preact": "npm:preact@^10",
    "preact/hooks": "npm:preact@^10/hooks",
    "preact/jsx-runtime": "npm:preact@^10/jsx-runtime",
    "preact/jsx-dev-runtime": "npm:preact@^10/jsx-dev-runtime",
    "preact-render-to-string": "npm:preact-render-to-string@^6",
    "@dune/core": "jsr:@dune/core@^0.37",
    "${THEME_API_SPECIFIER}": "${THEME_API_TARGET}",
${Object.entries(DUNE_CORE_RUNTIME_IMPORTS).map(([k, v]) => `    "${k}": "${v}"`).join(",\n")}
  },
  "tasks": {
${Object.entries(ENTRYPOINT_TASKS).map(([k, v]) => `    "${k}": "${v}"`).join(",\n")}
  },
  "compilerOptions": {
    "jsx": "react-jsx",
    "jsxImportSource": "preact"
  }
}
`;

// ── Headless scaffold templates ───────────────────────────────────────────────

const HEADLESS_SITE_YAML = `# yaml-language-server: $schema=https://dune.dev/schema/config/1.0
title: My Headless Site
description: A Dune-powered Fresh site in headless mode
url: http://localhost:3000
author:
  name: ""

taxonomies:
  - tag
  - category

# Plugins. The admin panel is a plugin like any other: core loads only what is
# listed here. Remove this entry to run without an admin.
plugins:
  - src: jsr:@dune/plugin-admin@^5
`;

const HEADLESS_SYSTEM_YAML = `content:
  dir: content
debug: false
`;

const HEADLESS_DENO_JSON = `{
  "name": "my-headless-site",
  "version": "0.1.0",
  "tasks": {
    "dev": "deno run -A --watch=main.ts main.ts",
    "start": "deno run -A main.ts"
  },
  "imports": {
    "fresh": "jsr:@fresh/core@^2",
    "@dune/core": "jsr:@dune/core",
    "@dune/core/security": "jsr:@dune/core/security",
    "preact": "npm:preact@^10",
    "preact/": "npm:preact@^10/",
    "@preact/signals": "npm:@preact/signals@^1",
    "@preact/signals-core": "npm:@preact/signals-core@^1"
  },
  "compilerOptions": {
    "jsx": "react-jsx",
    "jsxImportSource": "preact"
  }
}
`;

const HEADLESS_MAIN_TS = `/**
 * Headless Dune site — Fresh developer owns all routes.
 *
 * Dune provides: content management, CMS API, and the admin panel if you list
 * it under plugins: in config/site.yaml.
 * You provide: routes, layout, islands, design system.
 */
import { App, staticFiles } from "fresh";
import { Builder } from "jsr:@fresh/core@^2/dev";
import { bootstrap } from "@dune/core";
import { withSocketAddr } from "@dune/core/security";
import { mountPlugins } from "@dune/core/plugins";

// 1. Bootstrap Dune (content index, plugins, search, …)
const ctx = await bootstrap("./");
const app = new App();

// 2. Static files from /_fresh/js/* (island bundles) and /static/
app.use(staticFiles());

// 3. Mount the plugins listed in site.yaml: the admin panel (/admin/*) when it
// is listed, and every other plugin's routes. Remove the admin from plugins:
// to run without it.
await mountPlugins(app, ctx);

// 4. Make the content API available to your own routes via ctx.state —
// no global state, works the same in tests and multi-site setups.
app.use((freshCtx) => {
  freshCtx.state.contentApi = ctx.contentApi;
  return freshCtx.next();
});

// 5. Your own routes — Fresh discovers them from routes/ automatically
app.fsRoutes("./routes");

// 6. Build island bundles (plugin islands, e.g. the admin's, + your own in islands/)
const builder = new Builder({ root: "./", islandDir: "./islands" });
for (const spec of ctx.hooks.plugins().flatMap((p) => p.islandSpecifiers ?? [])) {
  builder.registerIsland(spec);
}
const applySnapshot = await builder.build({ mode: "production", snapshot: "memory" });
applySnapshot(app);

// 7. Start server — stamp TCP peer so clientIp() works without trusted_proxies
Deno.serve({ port: 3000, handler: withSocketAddr(app.handler()) });
`;

const HEADLESS_LAYOUT_TSX = `/** @jsxImportSource preact */

export default function Layout({ children }: { children: unknown }) {
  return (
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>My Site</title>
      </head>
      <body>
        <main>{children}</main>
      </body>
    </html>
  );
}
`;

const HEADLESS_INDEX_TSX = `/** @jsxImportSource preact */
import type { FreshContext } from "fresh";
import type { ContentApi } from "@dune/core/content";

// Static render — fetched at request time. contentApi comes from main.ts's
// ctx.state middleware (see step 4 there), not a global import.
export default function Home(ctx: FreshContext) {
  const contentApi = ctx.state.contentApi as ContentApi;
  const pages = contentApi.pages({ limit: 5, orderBy: "date", orderDir: "desc" });
  return (
    <div>
      <h1>Welcome</h1>
      <ul>
        {pages.map((p) => (
          <li key={p.route}>
            <a href={p.route}>{p.title}</a>
          </li>
        ))}
      </ul>
    </div>
  );
}
`;

const HEADLESS_BLOG_INDEX_TSX = `/** @jsxImportSource preact */
import type { FreshContext, PageProps } from "fresh";
import type { ContentApi } from "@dune/core/content";
import type { PageIndex } from "@dune/core";

export async function handler(_req: Request, ctx: FreshContext) {
  const contentApi = ctx.state.contentApi as ContentApi;
  const posts = contentApi.pages({
    orderBy: "date",
    orderDir: "desc",
  });
  return ctx.render(posts);
}

export default function BlogIndex({ data }: PageProps<PageIndex[]>) {
  return (
    <div>
      <h1>Blog</h1>
      <ul>
        {data.map((post) => (
          <li key={post.route}>
            <a href={post.route}>{post.title}</a>
            {post.date && <time> — {post.date}</time>}
          </li>
        ))}
      </ul>
    </div>
  );
}
`;

const HEADLESS_BLOG_SLUG_TSX = `/** @jsxImportSource preact */
import type { FreshContext, PageProps } from "fresh";
import type { ContentApi, ResolvedPage } from "@dune/core/content";

export async function handler(req: Request, ctx: FreshContext) {
  const contentApi = ctx.state.contentApi as ContentApi;
  const post = await contentApi.page(\`/blog/\${ctx.params.slug}/\`);
  if (!post) return ctx.next();
  return ctx.render(post);
}

export default function BlogPost({ data }: PageProps<ResolvedPage>) {
  return (
    <article>
      <h1>{data.title}</h1>
      {data.date && <time>{data.date}</time>}
      <div dangerouslySetInnerHTML={{ __html: data.html }} />
    </article>
  );
}
`;

const HEADLESS_FIRST_POST = `---
title: Hello World
date: ${new Date().toISOString().split("T")[0]}
tags:
  - welcome
---

Welcome to your headless Dune site.

Dune manages this content. Your **Fresh routes** control how it renders.
`;

import { copySkillFiles } from "./update-skills.ts";
import { join as joinPath } from "@std/path";
import {
  DUNE_CORE_RUNTIME_IMPORTS,
  ENTRYPOINT_MCP_ARGS,
  ENTRYPOINT_TASKS,
  MAIN_TS_TEMPLATE,
} from "./entrypoint-template.ts";
import { THEME_API_SPECIFIER, THEME_API_TARGET } from "../themes/theme-api.ts";
import { warnIfUnregisteredWorkspaceMember } from "./workspace-member-check.ts";

export async function newCommand(
  dir: string,
  options: { headless?: boolean; verify?: boolean } = {},
) {
  if (options.headless) {
    return _newHeadlessCommand(dir, { verify: options.verify });
  }
  console.log(`🏜️  Dune — creating new site in "${dir}"...\n`);

  const start = performance.now();

  // Create directory structure
  await mkdirp(dir);
  await mkdirp(`${dir}/config`);
  await mkdirp(`${dir}/content/01.home`);
  await mkdirp(`${dir}/content/02.blog/01.hello-world`);
  await mkdirp(`${dir}/themes/starter/templates`);
  await mkdirp(`${dir}/themes/starter/components`);
  await mkdirp(`${dir}/themes/starter/islands`);
  await mkdirp(`${dir}/.vscode`);

  // Write files
  await Deno.writeTextFile(`${dir}/config/site.yaml`, SITE_YAML);
  await Deno.writeTextFile(`${dir}/config/system.yaml`, SYSTEM_YAML);
  await Deno.writeTextFile(`${dir}/themes/starter/theme.yaml`, THEME_YAML);
  await Deno.writeTextFile(`${dir}/themes/starter/components/layout.tsx`, LAYOUT_TSX);
  await Deno.writeTextFile(`${dir}/themes/starter/islands/NavToggle.tsx`, NAV_TOGGLE_TSX);
  await Deno.writeTextFile(`${dir}/themes/starter/templates/default.tsx`, DEFAULT_TEMPLATE);
  await Deno.writeTextFile(`${dir}/themes/starter/templates/blog.tsx`, BLOG_TEMPLATE);
  await Deno.writeTextFile(`${dir}/themes/starter/templates/error.tsx`, ERROR_TEMPLATE);
  await Deno.writeTextFile(`${dir}/content/01.home/default.md`, HOME_MD);
  await Deno.writeTextFile(`${dir}/content/02.blog/blog.md`, BLOG_MD);
  await Deno.writeTextFile(`${dir}/content/02.blog/01.hello-world/post.md`, FIRST_POST);
  await Deno.writeTextFile(`${dir}/deno.json`, DENO_JSON);
  await Deno.writeTextFile(`${dir}/main.ts`, MAIN_TS_TEMPLATE);
  await Deno.writeTextFile(`${dir}/.vscode/settings.json`, VSCODE_SETTINGS);
  await Deno.writeTextFile(`${dir}/.mcp.json`, MCP_JSON);

  // Install AI agent skill files into .claude/skills/
  const skillsResult = await copySkillFiles(joinPath(dir, ".claude", "skills"), { force: true });

  const elapsed = (performance.now() - start).toFixed(0);

  console.log(`  ✅ Site created in ${elapsed}ms`);
  console.log(`\n  Created:`);
  console.log(`    config/site.yaml`);
  console.log(`    config/system.yaml`);
  console.log(`    content/01.home/default.md`);
  console.log(`    content/02.blog/blog.md`);
  console.log(`    .vscode/settings.json   (YAML autocompletion for config/*.yaml)`);
  console.log(`    .mcp.json               (Claude Code MCP server config)`);
  console.log(`    content/02.blog/01.hello-world/post.md`);
  console.log(`    themes/starter/components/layout.tsx`);
  console.log(`    themes/starter/islands/NavToggle.tsx  (Preact island — mobile nav)`);
  console.log(`    themes/starter/templates/default.tsx`);
  console.log(`    themes/starter/templates/blog.tsx     (blog listing — renders the collection)`);
  console.log(`    themes/starter/templates/error.tsx    (404/error pages)`);
  console.log(`    deno.json`);
  console.log(`    main.ts                 (site entrypoint — generated, don't customize)`);
  if (skillsResult.installed > 0) {
    console.log(`    .claude/skills/         (${skillsResult.installed} AI agent skill files)`);
  }
  console.log(`\n  Next steps:`);
  console.log(`    cd ${dir}`);
  console.log(`    deno task dev`);

  await warnIfUnregisteredWorkspaceMember(dir);
  await runPostScaffoldChecks(dir, options.verify);
}

async function _newHeadlessCommand(dir: string, options: { verify?: boolean } = {}) {
  console.log(`🏜️  Dune — creating headless site in "${dir}"...\n`);
  const start = performance.now();

  // Directory structure
  await mkdirp(dir);
  await mkdirp(`${dir}/config`);
  await mkdirp(`${dir}/content/01.blog/01.hello-world`);
  await mkdirp(`${dir}/routes/blog`);
  await mkdirp(`${dir}/islands`);
  await mkdirp(`${dir}/static`);
  await mkdirp(`${dir}/.vscode`);

  // Config
  await Deno.writeTextFile(`${dir}/config/site.yaml`, HEADLESS_SITE_YAML);
  await Deno.writeTextFile(`${dir}/config/system.yaml`, HEADLESS_SYSTEM_YAML);

  // Content
  await Deno.writeTextFile(
    `${dir}/content/01.blog/01.hello-world/default.md`,
    HEADLESS_FIRST_POST,
  );

  // Routes
  await Deno.writeTextFile(`${dir}/routes/_layout.tsx`, HEADLESS_LAYOUT_TSX);
  await Deno.writeTextFile(`${dir}/routes/index.tsx`, HEADLESS_INDEX_TSX);
  await Deno.writeTextFile(`${dir}/routes/blog/index.tsx`, HEADLESS_BLOG_INDEX_TSX);
  await Deno.writeTextFile(`${dir}/routes/blog/[slug].tsx`, HEADLESS_BLOG_SLUG_TSX);

  // Project files
  await Deno.writeTextFile(`${dir}/deno.json`, HEADLESS_DENO_JSON);
  await Deno.writeTextFile(`${dir}/main.ts`, HEADLESS_MAIN_TS);
  await Deno.writeTextFile(`${dir}/.vscode/settings.json`, VSCODE_SETTINGS);
  await Deno.writeTextFile(`${dir}/.mcp.json`, MCP_JSON);

  // Placeholder for developer's own islands
  await Deno.writeTextFile(`${dir}/islands/.gitkeep`, "");

  // Install AI agent skill files into .claude/skills/
  const skillsResult = await copySkillFiles(joinPath(dir, ".claude", "skills"), { force: true });

  const elapsed = (performance.now() - start).toFixed(0);

  console.log(`  ✅ Headless site created in ${elapsed}ms`);
  console.log(`\n  Created:`);
  console.log(`    config/site.yaml`);
  console.log(`    content/01.blog/01.hello-world/default.md`);
  console.log(`    routes/_layout.tsx`);
  console.log(`    routes/index.tsx`);
  console.log(`    routes/blog/index.tsx`);
  console.log(`    routes/blog/[slug].tsx`);
  console.log(`    main.ts`);
  console.log(`    deno.json`);
  if (skillsResult.installed > 0) {
    console.log(`    .claude/skills/         (${skillsResult.installed} AI agent skill files)`);
  }
  console.log(`\n  Architecture:`);
  console.log(`    Dune manages:  content/, admin panel, public API`);
  console.log(`    You own:       routes/, islands/, static/`);
  console.log(`\n  Next steps:`);
  console.log(`    cd ${dir}`);
  console.log(
    `    dune users:create you@example.com --role admin --password-prompt   (your first admin)`,
  );
  console.log(`    deno task dev`);
  console.log(`\n  Admin panel: http://localhost:3000/admin (Dune creates no default admin)\n`);

  await warnIfUnregisteredWorkspaceMember(dir);
  await runPostScaffoldChecks(dir, options.verify);
}

/**
 * `dune new`'s own doctor pass: fast checks (dependency resolution, lockfile
 * staleness, Deno version) always run so #2's class of bug is caught by
 * default; `--verify` additionally spawns the site for real (`doctor.ts`'s
 * `--boot` check). Informational unless `--verify` was passed explicitly —
 * a doctor finding shouldn't make `dune new` itself report failure when the
 * caller never asked for that pass/fail signal.
 */
async function runPostScaffoldChecks(dir: string, verify?: boolean) {
  const { runDoctorChecks, printDoctorFindings } = await import("./doctor.ts");
  console.log(`\n  Running post-scaffold checks${verify ? " (--verify)" : ""}...\n`);
  const findings = await runDoctorChecks(dir, { boot: verify === true });
  printDoctorFindings(findings, { boot: verify === true });
  if (verify && findings.some((f) => f.severity === "error")) {
    Deno.exit(1);
  }
}

async function mkdirp(path: string) {
  await Deno.mkdir(path, { recursive: true });
}
