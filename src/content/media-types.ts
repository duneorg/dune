/**
 * Which co-located files are media, and the MIME type each is served with.
 *
 * `@dune/plugin-api` carries a copy of the built-in list; a contract test keeps
 * the two equal.
 *
 * @module
 */

/** MIME types by lower-case file extension (with the dot). */
export type MediaTypes = Readonly<Record<string, string>>;

/** The media types every site serves. */
export const MEDIA_TYPES: MediaTypes = Object.freeze({
  // Images
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".svg": "image/svg+xml",
  // Video and subtitles
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".mov": "video/quicktime",
  ".vtt": "text/vtt",
  ".srt": "application/x-subrip",
  // Audio
  ".ogg": "video/ogg",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".m4a": "audio/mp4",
  ".flac": "audio/flac",
  // Documents
  ".pdf": "application/pdf",
  ".doc": "application/msword",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".xls": "application/vnd.ms-excel",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ".ppt": "application/vnd.ms-powerpoint",
  ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  ".odt": "application/vnd.oasis.opendocument.text",
  ".ods": "application/vnd.oasis.opendocument.spreadsheet",
  ".odp": "application/vnd.oasis.opendocument.presentation",
  ".rtf": "application/rtf",
  ".txt": "text/plain",
  ".epub": "application/epub+zip",
  // Calendars and contacts
  ".ics": "text/calendar",
  ".vcf": "text/vcard",
  // Data, archives, embeds
  ".zip": "application/zip",
  ".json": "application/json",
  ".csv": "text/csv",
  ".html": "text/html",
});

/**
 * Extensions a site setting can never add: page sources, YAML, program code,
 * and files that usually hold credentials or data stores.
 */
const NEVER_MEDIA = new Set(
  ("md mdx markdown tsx ts mts cts jsx js mjs cjs yaml yml " +
    "py rb php pl lua sh bash zsh fish ps1 bat cmd exe dll so dylib wasm jar class " +
    "go rs java kt swift c h cc cpp hpp cs sql " +
    "env ini toml conf cfg lock log bak pem key crt p12 pfx db sqlite sqlite3 kv")
    .split(" "),
);

/** The media types a site serves, and the configured entries that were refused. */
export interface ResolvedMediaTypes {
  types: MediaTypes;
  rejected: { extension: string; reason: string }[];
}

/**
 * The built-in types plus a site's `system.content.extra_media_types`
 * (`{ dwg: "image/vnd.dwg" }`). An entry can add an extension, never change a
 * built-in one.
 */
export function resolveMediaTypes(extra?: unknown): ResolvedMediaTypes {
  const types: Record<string, string> = { ...MEDIA_TYPES };
  const rejected: ResolvedMediaTypes["rejected"] = [];
  if (!extra || typeof extra !== "object" || Array.isArray(extra)) {
    if (extra) {
      rejected.push({ extension: "*", reason: "expected a map of extension to MIME type" });
    }
    return { types, rejected };
  }
  for (const [key, mime] of Object.entries(extra)) {
    const name = key.toLowerCase().replace(/^\./, "");
    const refuse = (reason: string) => rejected.push({ extension: key, reason });
    if (!/^[a-z0-9]{1,16}$/.test(name)) refuse("not a file extension");
    else if (NEVER_MEDIA.has(name)) refuse("page sources, YAML and code are never served");
    else if (Object.hasOwn(MEDIA_TYPES, `.${name}`)) refuse("already a built-in type");
    else if (typeof mime !== "string" || !/^[\w.+-]+\/[\w.+-]+$/.test(mime)) {
      refuse("not a MIME type");
    } else if (/(java|ecma)script/i.test(mime)) refuse("scripts are never served");
    else types[`.${name}`] = mime.toLowerCase();
  }
  return { types, rejected };
}

/**
 * Whether a browser may run script in a document of this type, so that it has to
 * be served sandboxed: HTML, SVG and any other XML.
 */
export function needsSandbox(contentType: string): boolean {
  return /html|[/+]xml\b/i.test(contentType);
}
