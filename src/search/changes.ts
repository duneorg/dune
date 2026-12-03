/**
 * What a search engine has to learn after a content change: the pages and
 * plugin-injected records that differ from the ones it was last given.
 *
 * @module
 */

import type { PageIndex } from "../content/types.ts";
import type { InjectedSearchRecord, SearchChanges } from "./engine.ts";

/** The index as the search engines last saw it, in a form that can be compared. */
export interface IndexedSnapshot {
  /** `sourcePath` → the page and its serialized index entry. */
  pages: Map<string, { page: PageIndex; json: string }>;
  /** `route` → the record and its serialized form. */
  records: Map<string, { record: InjectedSearchRecord; json: string }>;
}

/** Record what the engines are about to be given. */
export function snapshotIndex(
  pages: PageIndex[],
  records: InjectedSearchRecord[],
): IndexedSnapshot {
  return {
    pages: new Map(pages.map((page) => [page.sourcePath, { page, json: JSON.stringify(page) }])),
    records: new Map(
      records.map((record) => [record.route, { record, json: JSON.stringify(record) }]),
    ),
  };
}

/**
 * What differs between the snapshot and the current index. A page counts as
 * changed when anything in its index entry differs, its modification time
 * included: that is how an edited body shows.
 */
export function diffIndex(
  before: IndexedSnapshot,
  now: IndexedSnapshot,
  pages: PageIndex[],
  records: InjectedSearchRecord[],
): SearchChanges {
  const changes: SearchChanges = {
    pages,
    upsert: [],
    remove: [],
    injected: { all: records, upsert: [], remove: [] },
  };
  for (const [key, { page, json }] of now.pages) {
    const old = before.pages.get(key);
    if (old?.json === json) continue;
    changes.upsert.push(page);
    // A page that moved leaves its old address behind: the engine has to drop it.
    if (old && old.page.route !== page.route) changes.remove.push(old.page);
  }
  for (const [key, { page }] of before.pages) {
    if (!now.pages.has(key)) changes.remove.push(page);
  }
  for (const [key, { record, json }] of now.records) {
    if (before.records.get(key)?.json !== json) changes.injected.upsert.push(record);
  }
  for (const [key, { record }] of before.records) {
    if (!now.records.has(key)) changes.injected.remove.push(record);
  }
  return changes;
}

/** Whether there is nothing to tell the engines. */
export function isEmptyChange(changes: SearchChanges): boolean {
  return changes.upsert.length === 0 && changes.remove.length === 0 &&
    changes.injected.upsert.length === 0 && changes.injected.remove.length === 0;
}
