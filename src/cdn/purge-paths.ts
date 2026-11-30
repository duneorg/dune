/**
 * The addresses to purge: every path under which a page of the index serves.
 * Follows the URL rules of the route resolver (src/routing/resolver.ts) and the
 * sitemap (src/sitemap/generator.ts).
 */

import type { PageIndex } from "../content/types.ts";
import { isDraft } from "../routing/draft-preview.ts";

export interface PublicPathOptions {
  /** Folder slug of the home page, served at "/" */
  homeSlug: string;
  /** Supported language codes; more than one turns on `/{lang}/` addresses */
  supportedLanguages?: string[];
  /** Language served without a prefix */
  defaultLanguage?: string;
  /** If true, the default language is also served under its prefix */
  includeDefaultInUrl?: boolean;
}

/**
 * Site-relative paths of all pages visitors can reach.
 *
 * A default-language page also counts under every other language's prefix: the
 * resolver serves it there when there is no translation.
 */
export function publicPaths(pages: PageIndex[], options: PublicPathOptions): Set<string> {
  const languages = options.supportedLanguages ?? [];
  const defaultLang = options.defaultLanguage ?? "en";
  const isMultilingual = languages.length > 1;
  const homeRoute = `/${options.homeSlug}`.toLowerCase();

  const paths = new Set<string>();
  for (const page of pages) {
    if (!page.routable || isDraft(page)) continue;
    const isHome = page.route.toLowerCase().replace(/(.)\/$/, "$1") === homeRoute;

    const add = (prefix: string) => {
      paths.add(prefix + page.route);
      if (!isHome) return;
      paths.add(`${prefix}/`);
      if (prefix) paths.add(prefix);
    };

    if (!isMultilingual) {
      add("");
    } else if (page.language !== defaultLang) {
      add(`/${page.language}`);
    } else {
      add("");
      for (const lang of languages) {
        if (lang !== defaultLang || options.includeDefaultInUrl) add(`/${lang}`);
      }
    }
  }
  return paths;
}
