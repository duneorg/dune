/**
 * OAuth provider registry — factory that returns the correct provider
 * based on name and config from site.yaml.
 */

export type { OAuthProvider } from "./types.ts";
export { createGitHubProvider } from "./github.ts";
export { createGoogleProvider } from "./google.ts";
export { createDiscordProvider } from "./discord.ts";

import { createGitHubProvider } from "./github.ts";
import { createGoogleProvider } from "./google.ts";
import { createDiscordProvider } from "./discord.ts";
import type { OAuthProvider } from "./types.ts";
import { expandEnvRef } from "../../config/env-ref.ts";
import { logger } from "../../core/logger.ts";

export interface OAuthProvidersConfig {
  github?: { client_id: string; client_secret: string };
  google?: { client_id: string; client_secret: string };
  discord?: { client_id: string; client_secret: string };
}

/**
 * Instantiate all configured OAuth providers.
 * Returns a map of provider name → OAuth provider instance.
 *
 * `client_id` and `client_secret` may be "$ENV_VAR" references. A provider
 * whose credentials are missing or resolve to nothing is left out, with a
 * warning.
 */
export function createProviders(config: OAuthProvidersConfig): Map<string, OAuthProvider> {
  const providers = new Map<string, OAuthProvider>();
  const factories = {
    github: createGitHubProvider,
    google: createGoogleProvider,
    discord: createDiscordProvider,
  };

  for (const name of ["github", "google", "discord"] as const) {
    const entry = config[name];
    if (!entry) continue;

    // Config keys are snake_case; the provider factories keep their own option names.
    const clientId = expandEnvRef(entry.client_id ?? "");
    const clientSecret = expandEnvRef(entry.client_secret ?? "");
    const missing = [!clientId && "client_id", !clientSecret && "client_secret"]
      .filter(Boolean);
    if (missing.length > 0) {
      logger.warn("auth.provider.misconfigured", {
        provider: name,
        reason: `${missing.join(" and ")} empty or referencing an unset environment variable`,
      });
      continue;
    }
    providers.set(name, factories[name]({ clientId, clientSecret }));
  }

  return providers;
}

/**
 * Get a single configured provider by name.
 * Returns null if the provider is not configured.
 */
export function getProvider(
  name: string,
  config: OAuthProvidersConfig,
): OAuthProvider | null {
  const providers = createProviders(config);
  return providers.get(name) ?? null;
}
