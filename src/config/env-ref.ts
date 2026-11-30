/**
 * `$ENV_VAR` references in config values.
 */

/**
 * Resolve a config value: a string starting with "$" is replaced by the named
 * environment variable, anything else is returned unchanged. An unset variable
 * resolves to "", so callers treat it like a missing value.
 */
export function expandEnvRef(value: string): string {
  if (typeof value === "string" && value.startsWith("$")) {
    return Deno.env.get(value.slice(1)) ?? "";
  }
  return value;
}
