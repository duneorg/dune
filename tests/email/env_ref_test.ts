import { assert, assertEquals } from "@std/assert";
import { createEmailProvider } from "../../src/email/providers/mod.ts";
import { ConsoleEmailProvider } from "../../src/email/providers/console.ts";

const AUTH = {
  resend: (h: Headers) => h.get("Authorization"),
  postmark: (h: Headers) => h.get("X-Postmark-Server-Token"),
  sendgrid: (h: Headers) => h.get("Authorization"),
} as const;

for (const name of ["resend", "postmark", "sendgrid"] as const) {
  Deno.test(`createEmailProvider: ${name} expands a $VAR apiKey`, async () => {
    const originalFetch = globalThis.fetch;
    const duneEnv = Deno.env.get("DUNE_ENV");
    Deno.env.delete("DUNE_ENV");
    Deno.env.set("DUNE_TEST_MAIL_KEY", "real-key");
    let sent: string | null = null;
    globalThis.fetch = (input, init) => {
      sent = AUTH[name](new Request(input, init).headers);
      return Promise.resolve(new Response("{}", { status: name === "sendgrid" ? 202 : 200 }));
    };
    try {
      const provider = createEmailProvider({
        provider: name,
        [name]: { apiKey: "$DUNE_TEST_MAIL_KEY" },
      });
      await provider.send({ to: "a@example.com", subject: "s", html: "<p>h</p>" });
      assertEquals(sent, name === "postmark" ? "real-key" : "Bearer real-key");
    } finally {
      globalThis.fetch = originalFetch;
      Deno.env.delete("DUNE_TEST_MAIL_KEY");
      if (duneEnv !== undefined) Deno.env.set("DUNE_ENV", duneEnv);
    }
  });

  Deno.test(`createEmailProvider: ${name} with an unset $VAR falls back to console`, () => {
    const duneEnv = Deno.env.get("DUNE_ENV");
    Deno.env.delete("DUNE_ENV");
    Deno.env.delete("DUNE_TEST_MAIL_UNSET");
    try {
      const provider = createEmailProvider({
        provider: name,
        [name]: { apiKey: "$DUNE_TEST_MAIL_UNSET" },
      });
      assert(provider instanceof ConsoleEmailProvider);
    } finally {
      if (duneEnv !== undefined) Deno.env.set("DUNE_ENV", duneEnv);
    }
  });
}
