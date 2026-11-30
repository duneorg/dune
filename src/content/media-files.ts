/**
 * Which files under the content root are public media, and where a media URL
 * path points. Every route that serves or copies co-located files goes through
 * these rules, and access checks run on the file resolved here, never on the
 * URL text.
 *
 * @module
 */

import { isAbsolute, join, relative, SEPARATOR } from "@std/path";
import type { StorageAdapter, StorageEntry } from "../storage/types.ts";
import { isMediaFile, parseFolderName } from "./path-utils.ts";
import type { MediaTypes } from "./media-types.ts";

/**
 * Whether a content-relative path (as segments) may be served at all: a media
 * file, with no dot-prefixed segment and nothing inside a `_drafts` folder.
 * Page sources, metadata sidecars and repository files never qualify.
 */
export function isServableMediaPath(segments: string[], types?: MediaTypes): boolean {
  if (segments.length === 0) return false;
  for (const s of segments) {
    if (s === "" || s.startsWith(".") || s.toLowerCase() === "_drafts") return false;
    if (s.includes("/") || s.includes("\\") || s.includes("\0")) return false;
  }
  return isMediaFile(segments[segments.length - 1], types);
}

/** Split a URL media path into decoded segments, or null when it may not be served. */
function decodeSegments(urlPath: string, types?: MediaTypes): string[] | null {
  let segments: string[];
  try {
    // Split before decoding, so an encoded separator stays inside its segment
    // (and is refused) and cannot change the path's structure.
    segments = urlPath.split("/").filter(Boolean).map((s) => decodeURIComponent(s));
  } catch {
    return null; // malformed percent-encoding
  }
  return isServableMediaPath(segments, types) ? segments : null;
}

/** Where the content lives, for {@link resolveMediaFile}. */
export interface MediaRoot {
  storage: StorageAdapter;
  /** Content directory relative to the storage root (`.` when it is the root). */
  contentDir: string;
  /** The content directory on disk, used to follow symlinks. */
  diskPath: string;
  /** The media types the site serves (default: the built-in ones). */
  types?: MediaTypes;
}

/**
 * Resolve a URL media path to the file it names, relative to the content root,
 * or null when there is no such servable file.
 *
 * Directory segments may be literal folder names (`04.einstieg`) or clean slugs
 * (`einstieg`). Names are matched against directory listings, so letter case
 * must match even on a case-insensitive filesystem. A symlink resolves to its
 * target, which must lie inside the content root and be servable itself.
 */
export async function resolveMediaFile(
  root: MediaRoot,
  urlPath: string,
): Promise<string | null> {
  const segments = decodeSegments(urlPath, root.types);
  if (!segments) return null;

  const found: string[] = [];
  for (let i = 0; i < segments.length; i++) {
    const isLast = i === segments.length - 1;
    const dir = join(root.contentDir, ...found);
    let entries: StorageEntry[];
    try {
      entries = await root.storage.list(dir);
    } catch {
      return null;
    }
    const wanted = segments[i].normalize("NFC");
    let match = entries.find((e) => e.name.normalize("NFC") === wanted);
    if (!match && !isLast) {
      match = entries.find((e) =>
        !e.isFile && parseFolderName(e.name).slug.normalize("NFC") === wanted
      );
    }
    if (!match) return null;
    found.push(match.name);
  }

  try {
    const stat = await root.storage.stat(join(root.contentDir, ...found));
    if (!stat.isFile) return null;
  } catch {
    return null;
  }

  // A matched `_drafts` or dot folder cannot be reached through its slug.
  if (!isServableMediaPath(found, root.types)) return null;

  return await followSymlinks(root.diskPath, found, root.types);
}

async function followSymlinks(
  diskRoot: string,
  segments: string[],
  types?: MediaTypes,
): Promise<string | null> {
  let realRoot: string;
  let realFile: string;
  try {
    realRoot = await Deno.realPath(diskRoot);
    realFile = await Deno.realPath(join(diskRoot, ...segments));
  } catch {
    // Not files on disk (KV or in-memory storage): there are no symlinks.
    return segments.join("/");
  }
  const fromRoot = relative(realRoot, realFile);
  if (isAbsolute(fromRoot)) return null; // another drive (Windows)
  const target = fromRoot.split(SEPARATOR);
  // `..` segments (a target outside the root) fail the dot-segment rule.
  return isServableMediaPath(target, types) ? target.join("/") : null;
}
