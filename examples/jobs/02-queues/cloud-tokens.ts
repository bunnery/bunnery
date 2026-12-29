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
 *   or a secret; a `429` is `throttled` and a `5xx` `transient`, so the
 *   summoner backs off rather than open its circuit.
 * - **`GOOGLE_APPLICATION_CREDENTIALS` must name a service-account key**: a
 *   user's `authorized_user` file (what `gcloud auth application-default
 *   login` writes) is refused.
 * - **A federated token file is read again for every new token**, since
 *   the platform rotates it.
 * - **Concurrent calls share one fetch.**
 */
import { ProviderError } from "@bunnery/jobs/provider";
import {
  resolveAzureToken,
  resolveGoogleToken,
} from "@bunnery/jobs/provider/auth";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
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
/** Every federated client assertion Entra ID received, in order. */
const assertions: string[] = [];
/** The client ids the managed identity endpoints were asked for. */
const identities: (string | null)[] = [];
/** How Entra ID answers the next client-secret request, if not with a token. */
let entraAnswer: "throttled" | "down" | undefined;
/** Lets the slow token answers go. */
const slowAnswers: (() => void)[] = [];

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
      const assertion = form.get("client_assertion");
      if (assertion !== null) {
        assertions.push(assertion);
        // Short-lived, so every call asks for a new one.
        return Response.json({ access_token: "eyJ.federated", expires_in: 60 });
      }
      if (form.get("client_secret") === "placeholder-slow-secret") {
        await new Promise<void>((resolve) => {
          slowAnswers.push(resolve);
        });
        return Response.json({ access_token: "eyJ.shared", expires_in: 3599 });
      }
      const answer = entraAnswer;
      entraAnswer = undefined;
      if (answer === "throttled") {
        return Response.json(
          { error: "temporarily_unavailable" },
          { status: 429 },
        );
      }
      if (answer === "down") {
        return Response.json({ error: "server_error" }, { status: 503 });
      }
      return form.get("client_secret") === "placeholder-client-secret"
        ? Response.json({ access_token: "eyJ.from-secret", expires_in: 3599 })
        : Response.json({ error: "invalid_client" }, { status: 401 });
    }
    if (url.pathname === "/metadata/identity/oauth2/token") {
      // IMDS: needs `Metadata: true`.
      if (request.headers.get("metadata") !== "true") {
        return new Response("", { status: 400 });
      }
      identities.push(url.searchParams.get("client_id"));
      return Response.json({
        access_token: "eyJ.from-imds",
        expires_in: "3599",
      });
    }
    if (url.pathname === "/msi/token") {
      identities.push(url.searchParams.get("client_id"));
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

  step("6. 429 is throttled and a 5xx transient, not auth");
  /** A fresh client secret source: each object has its own cache. */
  const secret = () => ({
    tenantId: "00000000-0000-0000-0000-000000000001",
    clientId: "00000000-0000-0000-0000-000000000002",
    clientSecret: "placeholder-client-secret",
  });
  entraAnswer = "throttled";
  const throttled = await resolveAzureToken(secret()).catch(
    (error: unknown) => error,
  );
  entraAnswer = "down";
  const down = await resolveAzureToken(secret()).catch(
    (error: unknown) => error,
  );
  checkEqual(
    "the kinds",
    [(throttled as ProviderError).kind, (down as ProviderError).kind],
    ["throttled", "transient"],
  );

  step("7. Concurrent calls share one fetch");
  const slow = {
    tenantId: "00000000-0000-0000-0000-000000000001",
    clientId: "00000000-0000-0000-0000-000000000002",
    clientSecret: "placeholder-slow-secret",
  };
  const before = calls.length;
  const five = Promise.all(
    Array.from({ length: 5 }, () => resolveAzureToken(slow)),
  );
  await Bun.sleep(50);
  for (const release of slowAnswers) release();
  checkEqual(
    "five tokens",
    await five,
    Array.from({ length: 5 }, () => "eyJ.shared"),
  );
  checkEqual("one request", calls.length - before, 1);

  step("8. A federated token file, read again for every new token");
  const dir = mkdtempSync(join(tmpdir(), "bun-jobs-cloud-tokens-"));
  try {
    const tokenFile = join(dir, "azure-identity-token");
    const federated = {
      tenantId: "00000000-0000-0000-0000-000000000001",
      clientId: "00000000-0000-0000-0000-000000000003",
      federatedTokenFile: tokenFile,
    };
    writeFileSync(tokenFile, "placeholder-projected-token-1\n");
    checkEqual("a token", await resolveAzureToken(federated), "eyJ.federated");
    // The platform rotates the file.
    writeFileSync(tokenFile, "placeholder-projected-token-2\n");
    await resolveAzureToken(federated);
    checkEqual("the file was read each time, trimmed", assertions, [
      "placeholder-projected-token-1",
      "placeholder-projected-token-2",
    ]);

    step("9. A user-assigned managed identity, by its client id");
    checkEqual(
      "the token",
      await resolveAzureToken({
        managedIdentity: { clientId: "00000000-0000-0000-0000-000000000004" },
      }),
      "eyJ.from-managed-identity",
    );
    checkEqual(
      "asked for that identity",
      identities.at(-1),
      "00000000-0000-0000-0000-000000000004",
    );

    step("10. IMDS, where the platform sets no identity endpoint");
    delete process.env.IDENTITY_ENDPOINT;
    delete process.env.IDENTITY_HEADER;
    // IMDS sits at 169.254.169.254, a link-local address: here the call is
    // routed to the stand-in, which answers as IMDS does.
    const realFetch = globalThis.fetch;
    globalThis.fetch = Object.assign(
      (input: Request | string | URL, init?: RequestInit) => {
        const request =
          input instanceof Request
            ? new Request(input, init)
            : new Request(input.toString(), init);
        const url = new URL(request.url);
        return url.hostname === "169.254.169.254"
          ? realFetch(
              new Request(`${origin}${url.pathname}${url.search}`, request),
            )
          : realFetch(request);
      },
      { preconnect: realFetch.preconnect },
    );
    try {
      checkEqual(
        "the token, with Metadata: true",
        await resolveAzureToken({ managedIdentity: true }),
        "eyJ.from-imds",
      );
      checkEqual("the system-assigned identity", identities.at(-1), null);
    } finally {
      globalThis.fetch = realFetch;
    }

    step("11. GOOGLE_APPLICATION_CREDENTIALS: a service-account key file only");
    const userFile = join(dir, "application_default_credentials.json");
    writeFileSync(
      userFile,
      JSON.stringify({
        type: "authorized_user",
        client_id: "placeholder.apps.googleusercontent.com",
        client_secret: "placeholder-user-secret",
        refresh_token: "placeholder-refresh-token",
      }),
    );
    process.env.GOOGLE_APPLICATION_CREDENTIALS = userFile;
    const userRefused = await resolveGoogleToken().catch(
      (error: unknown) => error,
    );
    show("error", (userRefused as Error).message);
    checkEqual(
      "a user's authorized_user file is refused",
      [(userRefused as ProviderError).kind, (userRefused as Error).message],
      [
        "auth",
        'GOOGLE_APPLICATION_CREDENTIALS holds an "authorized_user" credential: only a service-account key is supported',
      ],
    );
    check(
      "without its secrets",
      !(userRefused as Error).message.includes("placeholder-user-secret") &&
        !(userRefused as Error).message.includes("placeholder-refresh-token"),
    );
    const keyFile = join(dir, "summoner-key.json");
    writeFileSync(keyFile, JSON.stringify(key));
    process.env.GOOGLE_APPLICATION_CREDENTIALS = keyFile;
    checkEqual(
      "a service-account key file gives a token",
      await resolveGoogleToken(),
      "ya29.from-key",
    );

    step("12. A function as the source: called each time");
    let asked = 0;
    const own = () => {
      asked += 1;
      return Promise.resolve(`ya29.own-${asked}`);
    };
    checkEqual(
      "its tokens, uncached",
      [await resolveGoogleToken(own), await resolveGoogleToken(own)],
      ["ya29.own-1", "ya29.own-2"],
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
} finally {
  await server.stop(true);
}

summary();
