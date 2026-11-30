import { assertEquals, assertStringIncludes } from "@std/assert";
import { type CdnConfig, createCdnProvider } from "../../src/cdn/providers/mod.ts";

const SET = "DUNE_TEST_CDN_VALUE";
const UNSET = "DUNE_TEST_CDN_UNSET";
const REF = "$" + SET;
const MISSING_REF = "$" + UNSET;

// A literal public IP keeps the custom provider's SSRF guard off the network.
const PURGE_URL = "https://93.184.216.34/purge";

async function withEnv(fn: () => void | Promise<void>): Promise<void> {
  Deno.env.set(SET, "real-value");
  Deno.env.delete(UNSET);
  try {
    await fn();
  } finally {
    Deno.env.delete(SET);
  }
}

/** Purge one URL and return the request that went out. */
async function purge(config: CdnConfig): Promise<Request> {
  const originalFetch = globalThis.fetch;
  const sent: Request[] = [];
  globalThis.fetch = (input, init) => {
    sent.push(new Request(input, init));
    return Promise.resolve(new Response(""));
  };
  try {
    await createCdnProvider(config)!.purge({ urls: ["https://example.com/a"] });
  } finally {
    globalThis.fetch = originalFetch;
  }
  return sent[0];
}

Deno.test("createCdnProvider: cloudflare expands $VAR zoneId and apiToken", () =>
  withEnv(async () => {
    const req = await purge({
      provider: "cloudflare",
      cloudflare: { zoneId: REF, apiToken: REF },
    });
    assertEquals(req.url, "https://api.cloudflare.com/client/v4/zones/real-value/purge_cache");
    assertEquals(req.headers.get("Authorization"), "Bearer real-value");
  }));

Deno.test("createCdnProvider: fastly expands a $VAR apiKey", () =>
  withEnv(async () => {
    const req = await purge({ provider: "fastly", fastly: { serviceId: REF, apiKey: REF } });
    assertEquals(req.headers.get("Fastly-Key"), "real-value");
  }));

Deno.test("createCdnProvider: bunny expands a $VAR apiKey; pullZoneId is optional", () =>
  withEnv(async () => {
    const req = await purge({ provider: "bunny", bunny: { apiKey: REF, pullZoneId: MISSING_REF } });
    assertEquals(req.headers.get("AccessKey"), "real-value");
  }));

Deno.test("createCdnProvider: custom expands a $VAR api_token", () =>
  withEnv(async () => {
    const req = await purge({
      provider: "custom",
      custom: { purge_url: PURGE_URL, api_token: REF },
    });
    assertEquals(req.headers.get("Authorization"), "Bearer real-value");
  }));

Deno.test("createCdnProvider: custom with an unset api_token sends no Authorization", () =>
  withEnv(async () => {
    const req = await purge({
      provider: "custom",
      custom: { purge_url: PURGE_URL, api_token: MISSING_REF },
    });
    assertEquals(req.headers.get("Authorization"), null);
  }));

const MISSING: Record<string, CdnConfig> = {
  "cloudflare zoneId": {
    provider: "cloudflare",
    cloudflare: { zoneId: MISSING_REF, apiToken: "t" },
  },
  "cloudflare apiToken": {
    provider: "cloudflare",
    cloudflare: { zoneId: "z", apiToken: MISSING_REF },
  },
  "fastly serviceId": { provider: "fastly", fastly: { serviceId: MISSING_REF, apiKey: "k" } },
  "fastly apiKey": { provider: "fastly", fastly: { serviceId: "s", apiKey: MISSING_REF } },
  "bunny apiKey": { provider: "bunny", bunny: { apiKey: MISSING_REF } },
};

for (const [name, config] of Object.entries(MISSING)) {
  Deno.test(`createCdnProvider: an unset ${name} counts as missing`, () =>
    withEnv(() => {
      const originalError = console.error;
      let warned = "";
      console.error = (...args: unknown[]) => {
        warned += args.join(" ");
      };
      try {
        assertEquals(createCdnProvider(config), null);
      } finally {
        console.error = originalError;
      }
      assertStringIncludes(warned, "cdn.provider.misconfigured");
    }));
}
