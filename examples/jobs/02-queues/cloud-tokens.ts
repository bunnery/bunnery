/**
 * Google Cloud and Azure access tokens with no SDK: `resolveGoogleToken` and
 * `resolveAzureToken`, from `@bunnery/jobs/provider/auth`. A compute provider
 * for a Google or Azure service sends these as `Authorization: Bearer …`.
 *
 * ```bash
 * bun 02-queues/cloud-tokens.ts
 * ```
 *
 * ```ts
 * const google = await resolveGoogleToken(); // GOOGLE_APPLICATION_CREDENTIALS, then the metadata server
 * const azure = await resolveAzureToken(); // AZURE_CLIENT_SECRET, a federated token, then a managed identity
 * ```
 *
 * Nothing here reaches Google or Azure: every endpoint is a local stand-in,
 * reached through the key's `token_uri`, `GCE_METADATA_HOST`,
 * `AZURE_AUTHORITY_HOST` and `IDENTITY_ENDPOINT`, and the key is made here.
 *
 * The points that are easy to get wrong:
 *
 * - **A service-account key is signed into a JWT bearer grant**, posted to
 *   the key's own `token_uri`; the stand-in checks the signature with the
 *   key's public half.
 * - **The metadata server needs `Metadata-Flavor: Google`**, which the
 *   helper sends.
 * - **Tokens are cached**: a second call within the token's life fetches
 *   nothing.
 * - **A managed identity on Container Apps** goes through the platform's
 *   `IDENTITY_ENDPOINT` with its `IDENTITY_HEADER`, not IMDS.
 * - **A failure is a `ProviderError` of kind `auth`**, never echoing a key
 *   or a secret.
 */
import { ProviderError } from "@bunnery/jobs/provider";
import {
  resolveAzureToken,
  resolveGoogleToken,
} from "@bunnery/jobs/provider/auth";
import process from "node:process";
import { check, checkEqual, summary } from "../shared/check";
import { show, step, title } from "../shared/console";

title("Cloud tokens: resolveGoogleToken and resolveAzureToken");

// A service account's key, made here: a real one comes from
// `gcloud iam service-accounts keys create`.
const pair = await crypto.subtle.generateKey(
  {
    name: "RSASSA-PKCS1-v1_5",
    modulusLength: 2048,
    publicExponent: new Uint8Array([1, 0, 1]),
    hash: "SHA-256",
  },
  true,
  ["sign", "verify"],
);
const der = new Uint8Array(
  await crypto.subtle.exportKey("pkcs8", pair.privateKey),
);
// As a key file's `private_key` holds it: PKCS #8, PEM-encoded.
const label = "PRIVATE KEY";
const privateKey = `-----BEGIN ${label}-----\n${der.toBase64().replace(/.{64}/g, "$&\n")}\n-----END ${label}-----\n`;

/** What each stand-in endpoint received, as `METHOD path`. */
const calls: string[] = [];
/** Whether the last assertion's signature checked out. */
let assertionVerified = false;

// One stand-in for every endpoint: Google's token endpoint and metadata
// server, Entra ID, and Container Apps' identity endpoint.
const server = Bun.serve({
  port: 0,
  async fetch(request) {
    const url = new URL(request.url);
    calls.push(`${request.method} ${url.pathname}`);
    if (url.pathname === "/google/token") {
      const form = new URLSearchParams(await request.text());
      const [header, payload, signature] = (form.get("assertion") ?? "").split(
        ".",
      );
      assertionVerified = await crypto.subtle.verify(
        "RSASSA-PKCS1-v1_5",
        pair.publicKey,
        Uint8Array.fromBase64(signature ?? "", { alphabet: "base64url" }),
        new TextEncoder().encode(`${header}.${payload}`),
      );
      return assertionVerified
        ? Response.json({ access_token: "ya29.from-key", expires_in: 3599 })
        : Response.json({ error: "invalid_grant" }, { status: 400 });
    }
    if (url.pathname.startsWith("/computeMetadata/")) {
      if (request.headers.get("metadata-flavor") !== "Google") {
        return new Response("Missing Metadata-Flavor", { status: 403 });
      }
      return Response.json({
        access_token: "ya29.from-metadata",
        expires_in: 3599,
      });
    }
    if (url.pathname.endsWith("/oauth2/v2.0/token")) {
      const form = new URLSearchParams(await request.text());
      return form.get("client_secret") === "placeholder-client-secret"
        ? Response.json({ access_token: "eyJ.from-secret", expires_in: 3599 })
        : Response.json({ error: "invalid_client" }, { status: 401 });
    }
    if (url.pathname === "/msi/token") {
      if (
        request.headers.get("x-identity-header") !==
        "placeholder-identity-header"
      ) {
        return new Response("", { status: 401 });
      }
      return Response.json({
        access_token: "eyJ.from-managed-identity",
        expires_on: String(Math.floor(Date.now() / 1000) + 3600),
      });
    }
    return new Response("not found", { status: 404 });
  },
});
const origin = `http://127.0.0.1:${server.port}`;

try {
  step("1. A service-account key: a signed JWT bearer grant at its token_uri");
  const key = {
    type: "service_account",
    client_email: "summoner@demo-project.iam.gserviceaccount.com",
    private_key: privateKey,
    token_uri: `${origin}/google/token`,
  };
  checkEqual("the token", await resolveGoogleToken(key), "ya29.from-key");
  check("the stand-in verified the assertion's signature", assertionVerified);
  checkEqual(
    "cached: a second call fetches nothing",
    [await resolveGoogleToken(key), calls.length],
    ["ya29.from-key", 1],
  );

  step("2. The metadata server, as on Cloud Run or a GKE pod");
  process.env.GCE_METADATA_HOST = `127.0.0.1:${server.port}`;
  checkEqual(
    "the token",
    await resolveGoogleToken({ metadata: true }),
    "ya29.from-metadata",
  );
  show("calls", calls);

  step("3. Azure: a client secret at Entra ID's token endpoint");
  process.env.AZURE_AUTHORITY_HOST = origin;
  checkEqual(
    "the token",
    await resolveAzureToken({
      tenantId: "00000000-0000-0000-0000-000000000001",
      clientId: "00000000-0000-0000-0000-000000000002",
      clientSecret: "placeholder-client-secret",
    }),
    "eyJ.from-secret",
  );

  step("4. Azure: a managed identity through Container Apps' endpoint");
  process.env.IDENTITY_ENDPOINT = `${origin}/msi/token`;
  process.env.IDENTITY_HEADER = "placeholder-identity-header";
  checkEqual(
    "the token",
    await resolveAzureToken({ managedIdentity: true }),
    "eyJ.from-managed-identity",
  );

  step("5. A refusal is a ProviderError of kind auth, without the secret");
  const refused = await resolveAzureToken({
    tenantId: "00000000-0000-0000-0000-000000000001",
    clientId: "00000000-0000-0000-0000-000000000002",
    clientSecret: "a-wrong-placeholder-secret",
  }).catch((error: unknown) => error);
  show("error", refused instanceof Error ? refused.message : refused);
  check(
    "kind auth, with Entra ID's code",
    refused instanceof ProviderError &&
      refused.kind === "auth" &&
      refused.platformCode === "invalid_client",
  );
  check(
    "the secret is not in the message",
    refused instanceof Error &&
      !refused.message.includes("a-wrong-placeholder-secret"),
  );
} finally {
  await server.stop(true);
}

summary();
