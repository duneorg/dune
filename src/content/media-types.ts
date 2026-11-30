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
 * Page sources, YAML, scripts, configuration, keys, databases and backups. A
 * site setting cannot add them, and a file of an added type is not media when
 * one of these appears inside its name (`default.md.old`).
 */
const SENSITIVE = (
  "md mdx markdown tsx ts mts cts jsx js mjs cjs yaml yml " +
  "env ini toml conf cfg pem key crt cer p12 pfx jks kdbx db sqlite sqlite3 kv sql " +
  "bak backup"
).split(" ");

/**
 * Also never added: documents a browser would run, other program code, and
 * temporary files. Not checked inside names, where `pl` or `cs` is a language.
 */
const NEVER_ADDED = new Set([
  ...SENSITIVE,
  ..."htm xhtml xht xml xsl xslt svgz mht mhtml swf".split(" "),
  ..."py rb php pl lua sh bash zsh fish ps1 bat cmd exe dll so dylib wasm jar class".split(" "),
  ..."go rs java kt swift c h cc cpp hpp cs".split(" "),
  ..."lock log old orig save swp swo tmp temp".split(" "),
]);

/** The media types a site serves, and the configured entries that were refused. */
export interface ResolvedMediaTypes {
  types: MediaTypes;
  rejected: { extension: string; reason: string }[];
}

/**
 * The built-in types plus the extensions in a site's
 * `system.content.extra_media_types` (`["dwg", "gpx"]`). Added types are served
 * as `application/octet-stream`, so a browser downloads them.
 */
export function resolveMediaTypes(extra?: unknown): ResolvedMediaTypes {
  const types: Record<string, string> = { ...MEDIA_TYPES };
  const rejected: ResolvedMediaTypes["rejected"] = [];
  if (extra === undefined || extra === null) return { types, rejected };
  if (!Array.isArray(extra)) {
    rejected.push({ extension: "*", reason: "expected a list of file extensions" });
    return { types, rejected };
  }
  for (const entry of extra) {
    const name = typeof entry === "string" ? entry.toLowerCase().replace(/^\./, "") : "";
    const refuse = (reason: string) => rejected.push({ extension: String(entry), reason });
    if (!/^[a-z0-9]{1,16}$/.test(name)) refuse("not a file extension");
    else if (NEVER_ADDED.has(name)) refuse("this kind of file is never served");
    else if (!Object.hasOwn(MEDIA_TYPES, `.${name}`)) {
      types[`.${name}`] = "application/octet-stream";
    }
  }
  return { types, rejected };
}

/**
 * Whether a file name is a media file. `types` is what the site serves (see
 * {@link resolveMediaTypes}). A type the site added never matches a dot file or
 * a name with a sensitive extension inside it.
 */
export function isMediaFile(name: string, types: MediaTypes = MEDIA_TYPES): boolean {
  const dotIndex = name.lastIndexOf(".");
  if (dotIndex === -1) return false;
  const ext = name.slice(dotIndex).toLowerCase();
  if (!Object.hasOwn(types, ext)) return false;
  if (Object.hasOwn(MEDIA_TYPES, ext)) return true;
  if (name.startsWith(".")) return false;
  const inner = name.toLowerCase().split(".").slice(1, -1);
  return !inner.some((part) => SENSITIVE.includes(part.replace(/~+$/, "")));
}
