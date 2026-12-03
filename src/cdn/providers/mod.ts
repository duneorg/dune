/**
 * CDN provider factory.
 *
 * Reads the `cdn` block from site config and returns an appropriate CdnProvider
 * instance, or null when no provider is configured.
 *
 * Credentials and IDs may be `"$VAR"` references; an unset variable counts as a
 * missing value.
 *
 * Usage:
 *   const provider = createCdnProvider(config.site.cdn);
 *   if (provider) { ... }
 */

import type { CdnProvider } from "../types.ts";
import { createCloudflareProvider } from "./cloudflare.ts";
import { createFastlyProvider } from "./fastly.ts";
import { createBunnyProvider } from "./bunny.ts";
import { createCustomProvider } from "./custom.ts";
import { logger } from "../../core/logger.ts";
import { expandEnvRef } from "../../config/env-ref.ts";

/**
 * CDN configuration block from site.yaml.
 * Matches the cdn? field added to SiteConfig in src/config/types.ts.
 */
export interface CdnConfig {
  provider?: "cloudflare" | "fastly" | "bunny" | "custom";
  /** Which addresses to purge after a rebuild; see `site.cdn.purge`. */
  purge?: "all" | "changed";
  /** Base URL of the site as seen by the CDN — used to build absolute purge URLs. */
  base_url?: string;
  cloudflare?: { zoneId: string; apiToken: string };
  fastly?: { serviceId: string; apiKey: string };
  bunny?: { apiKey: string; pullZoneId?: string };
  /** Custom provider: POSTs { urls: string[] } to purge_url. */
  custom?: { purge_url: string; api_token?: string };
}

/** Expand a `$VAR` reference; an absent, empty or unset value is undefined. */
function resolve(value: string | undefined): string | undefined {
  return value === undefined ? undefined : expandEnvRef(value) || undefined;
}

/**
 * Create a CdnProvider from the given config block.
 * Returns null when no provider is configured or the required provider-specific
 * config is missing.
 */
export function createCdnProvider(config: CdnConfig | undefined): CdnProvider | null {
  if (!config || !config.provider) return null;

  switch (config.provider) {
    case "cloudflare": {
      const zoneId = resolve(config.cloudflare?.zoneId);
      const apiToken = resolve(config.cloudflare?.apiToken);
      if (!zoneId || !apiToken) {
        logger.warn("cdn.provider.misconfigured", {
          provider: "cloudflare",
          reason: "requires cloudflare.zoneId and cloudflare.apiToken",
        });
        return null;
      }
      return createCloudflareProvider({ zoneId, apiToken });
    }

    case "fastly": {
      const serviceId = resolve(config.fastly?.serviceId);
      const apiKey = resolve(config.fastly?.apiKey);
      if (!serviceId || !apiKey) {
        logger.warn("cdn.provider.misconfigured", {
          provider: "fastly",
          reason: "requires fastly.serviceId and fastly.apiKey",
        });
        return null;
      }
      return createFastlyProvider({ serviceId, apiKey });
    }

    case "bunny": {
      const apiKey = resolve(config.bunny?.apiKey);
      if (!apiKey) {
        logger.warn("cdn.provider.misconfigured", {
          provider: "bunny",
          reason: "requires bunny.apiKey",
        });
        return null;
      }
      return createBunnyProvider({ apiKey, pullZoneId: resolve(config.bunny?.pullZoneId) });
    }

    case "custom": {
      if (!config.custom?.purge_url) {
        logger.warn("cdn.provider.misconfigured", {
          provider: "custom",
          reason: "requires custom.purge_url",
        });
        return null;
      }
      return createCustomProvider({
        purge_url: config.custom.purge_url,
        api_token: resolve(config.custom.api_token),
      });
    }

    default:
      logger.warn("cdn.provider.unknown", { provider: config.provider });
      return null;
  }
}
