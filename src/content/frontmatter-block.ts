/**
 * The one way core reads the frontmatter block of a content file.
 *
 * gray-matter also offers engines that evaluate the block as program code
 * (`---js`, `---javascript`). Content is data: those engines are switched off,
 * so such a file fails to parse like any other broken file.
 *
 * @module
 */

import matter from "gray-matter";

function refuseCode(): never {
  throw new Error("frontmatter must be YAML or JSON; script frontmatter is not supported");
}

/** Split a content file into frontmatter data and body. Throws on a block that cannot be read. */
export function readFrontmatterBlock(
  raw: string,
): { data: Record<string, unknown>; content: string } {
  // Passing options (any) also bypasses gray-matter's content-keyed cache,
  // which stores a half-parsed object when a parse throws.
  const { data, content } = matter(raw, { engines: { javascript: refuseCode } });
  return { data: data as Record<string, unknown>, content };
}
