import { assert, assertEquals } from "@std/assert";
import { createProviders } from "../../src/auth/providers/mod.ts";

const NAMES = ["github", "google", "discord"] as const;

function withEnv(vars: Record<string, string>, fn: () => void): void {
  for (const [k, v] of Object.entries(vars)) Deno.env.set(k, v);
  try {
    fn();
  } finally {
    for (const k of Object.keys(vars)) Deno.env.delete(k);
  }
}

for (const name of NAMES) {
  Deno.test(`createProviders: ${name} expands $VAR credentials`, () => {
    withEnv({ DUNE_TEST_OAUTH_ID: "real-id", DUNE_TEST_OAUTH_SECRET: "real-secret" }, () => {
      const provider = createProviders({
        [name]: { client_id: "$DUNE_TEST_OAUTH_ID", client_secret: "$DUNE_TEST_OAUTH_SECRET" },
      }).get(name);
      assert(provider);
      const url = new URL(provider.authorizationUrl("state", "https://example.com/cb"));
      assertEquals(url.searchParams.get("client_id"), "real-id");
    });
  });
}

Deno.test("createProviders: literal credentials are unchanged", () => {
  const provider = createProviders({ github: { client_id: "abc", client_secret: "def" } })
    .get("github");
  assert(provider);
  const url = new URL(provider.authorizationUrl("state", "https://example.com/cb"));
  assertEquals(url.searchParams.get("client_id"), "abc");
});

Deno.test("createProviders: unset or empty credentials leave the provider out", () => {
  Deno.env.delete("DUNE_TEST_OAUTH_UNSET");
  withEnv({ DUNE_TEST_OAUTH_EMPTY: "" }, () => {
    for (const ref of ["$DUNE_TEST_OAUTH_UNSET", "$DUNE_TEST_OAUTH_EMPTY", ""]) {
      assertEquals(createProviders({ github: { client_id: ref, client_secret: "s" } }).size, 0);
      assertEquals(createProviders({ github: { client_id: "i", client_secret: ref } }).size, 0);
    }
  });
});

Deno.test("createProviders: one unresolved provider does not drop the others", () => {
  Deno.env.delete("DUNE_TEST_OAUTH_UNSET");
  const providers = createProviders({
    github: { client_id: "$DUNE_TEST_OAUTH_UNSET", client_secret: "s" },
    google: { client_id: "i", client_secret: "s" },
  });
  assertEquals([...providers.keys()], ["google"]);
});
