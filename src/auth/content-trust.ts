/**
 * Which roles may change content that runs on the server or skips HTML
 * sanitizing.
 *
 * @module
 */

import type { DuneConfig } from "../config/types.ts";

/**
 * Whether someone with `roles` may edit this page, as far as its trust level
 * goes. Ownership and `pages.update` are checked separately.
 */
export function maySourceBeEditedBy(
  roles: readonly string[],
  sourcePath: string,
  frontmatter: Record<string, unknown> | null,
  content: DuneConfig["system"]["content"],
): boolean {
  const holds = (allowed: string[] = ["admin"]) => roles.some((r) => allowed.includes(r));
  if (/\.tsx$/i.test(sourcePath) && !holds(content.allow_tsx_format)) return false;
  if (/\.mdx$/i.test(sourcePath) && !holds(content.allow_mdx_format)) return false;
  if (frontmatter?.trusted_html === true && !holds(content.allow_trusted_html)) return false;
  return true;
}
