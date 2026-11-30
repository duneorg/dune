/**
 * `dune mcp` loads plugins on the first page write and keeps the result, but
 * not a failure: one failed load must not silence page events for the session.
 */

import { assertEquals, assertRejects, assertStrictEquals } from "@std/assert";
import { lazyHooks } from "../../src/cli/mcp.ts";
import type { DuneConfig } from "../../src/config/types.ts";
import type { StorageAdapter } from "../../src/storage/types.ts";

Deno.test("lazyHooks: a failed plugin load is retried, a successful one is kept", async () => {
  let lookups = 0;
  // Plugin discovery fails once, as a storage hiccup would.
  const storage = {
    exists: () =>
      ++lookups === 1 ? Promise.reject(new Error("storage unavailable")) : Promise.resolve(false),
  } as unknown as StorageAdapter;
  const config = {
    pluginList: [],
    autoDiscoverPlugins: true,
    plugins: {},
    system: {},
  } as unknown as DuneConfig;

  const hooks = lazyHooks(config, storage, "/site");
  await assertRejects(hooks, Error, "storage unavailable");

  const loaded = await hooks();
  assertStrictEquals(await hooks(), loaded);
  assertEquals(lookups, 2);
});
