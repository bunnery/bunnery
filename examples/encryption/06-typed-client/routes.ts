/**
 * The typed client without a manifest: `encryptRoutes()` takes the routes by
 * name. That is for a server whose document does not say which routes are
 * encrypted, such as one in another language.
 *
 * ```bash
 * bun 06-typed-client/routes.ts
 * ```
 *
 * - **Give it your route map**: with `encryptRoutes<keyof Routes>(…)` a
 *   misspelt route does not compile. Nothing else can notice one, and it would
 *   go in plain text.
 * - With both a `manifest` and `routes`, the two lists are added together, and
 *   a route that is not in the manifest is refused at start-up.
 * - A refusal of `encryptedRoute()` is in plain text, with a status your route
 *   need not declare.
 */
import { createClient } from "@bunnery/client";
import { createEncryptor } from "@bunnery/encryption";
import { encryptRoutes } from "@bunnery/encryption/client";
import { createApp, keys, serve } from "../shared/app";
import { check, checkEqual, checkRejects, summary } from "../shared/check";
import { step, title } from "../shared/console";
import { createShop } from "./helpers/api";
import type { Routes } from "./helpers/api.gen";
import { manifest } from "./helpers/api.gen";

title("The typed client, with the routes by name");

const app = createApp();
app.use(createShop());
const { proxy, close } = await serve(app);
const encryptor = createEncryptor({ publicKeys: keys.publicKey });

/** The same call through a client. */
const pay = (api: ReturnType<typeof createClient<Routes>>) =>
  api.post("/payments/:id", {
    params: { id: "42" },
    body: { card: "marker-card-4242" },
  });

try {
  step("The control: a client that encrypts nothing");
  const careless = await pay(createClient<Routes>({ baseUrl: proxy.url }));
  checkEqual("the server refuses the request", careless.status as number, 415);
  check("after it was read on the way", proxy.saw("marker-card"));
  proxy.clear();

  step("The route by name");
  const paid = await pay(
    createClient<Routes>({
      baseUrl: proxy.url,
      middleware: [
        encryptRoutes<keyof Routes>(encryptor, {
          routes: ["POST /payments/:id"],
        }),
      ],
    }),
  );
  checkEqual("the call works", paid.ok && paid.data.last4, "4242");
  check("and the proxy does not read it", !proxy.saw("marker-card"));

  step("A misspelt route");
  encryptRoutes<keyof Routes>(encryptor, {
    // @ts-expect-error -- "POST /payment/:id" is not a route of the map
    routes: ["POST /payment/:id"],
  });
  await checkRejects(
    "with a manifest it is refused at start-up as well",
    () =>
      encryptRoutes(encryptor, {
        manifest,
        routes: ["POST /payment/:id" as keyof Routes],
      }),
    { name: "TypeError", message: /not a route of the manifest/ },
  );
} finally {
  await close();
}

summary();
