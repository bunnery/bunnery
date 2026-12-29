import type { CredentialWorld } from "../../../lib/provider/auth/aws-credentials";
import { describe, expect, it } from "bun:test";
import {
  AZURE_RESOURCE,
  azureTokenResolver,
} from "../../../lib/provider/auth/azure-token";
import { ProviderError } from "../../../lib/provider/errors";

/** A request the fake world received, with its body read. */
interface Seen {
  readonly url: string;
  readonly method: string;
  readonly headers: Headers;
  readonly body: string;
}

/** A world whose fetch answers from `answer`, recording every request. */
function world(
  answer: (request: Request) => Response | Promise<Response>,
  options: {
    env?: Record<string, string>;
    files?: Record<string, string>;
  } = {},
) {
  const requests: Seen[] = [];
  const files = { ...options.files };
  let now = 1_800_000_000_000;
  const w: CredentialWorld = {
    env: options.env ?? {},
    fetch: async (request) => {
      requests.push({
        url: request.url,
        method: request.method,
        headers: request.headers,
        body: await request.text(),
      });
      return answer(request);
    },
    readFile: async (path) => {
      const text = files[path];
      if (text === undefined) throw new Error(`ENOENT ${path}`);
      return text;
    },
    now: () => now,
  };
  return {
    world: w,
    requests,
    files,
    advance: (ms: number) => {
      now += ms;
    },
  };
}

/** Entra ID's answer with a token for `seconds`. */
function entraAnswer(token: string, seconds = 3599): Response {
  return Response.json({
    token_type: "Bearer",
    expires_in: seconds,
    access_token: token,
  });
}

/** The form a token request posted. */
function form(request: Seen | undefined): Record<string, string> {
  return Object.fromEntries(new URLSearchParams(request?.body ?? ""));
}

/** The ProviderError a promise rejects with. */
async function refusal(promise: Promise<unknown>): Promise<ProviderError> {
  const error = await promise.then(
    () => undefined,
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(ProviderError);
  return error as ProviderError;
}

const SECRET = {
  tenantId: "00000000-0000-0000-0000-000000000001",
  clientId: "00000000-0000-0000-0000-000000000002",
  clientSecret: "placeholder-client-secret",
};

describe("Azure tokens from a client secret", () => {
  it("posts a client-credentials grant for Resource Manager to the tenant's endpoint", async () => {
    const t = world(() => entraAnswer("eyJ.secret"));
    expect(await azureTokenResolver(t.world)(SECRET)).toBe("eyJ.secret");
    const request = t.requests[0];
    expect(request?.method).toBe("POST");
    expect(request?.url).toBe(
      "https://login.microsoftonline.com/00000000-0000-0000-0000-000000000001/oauth2/v2.0/token",
    );
    expect(form(request)).toEqual({
      grant_type: "client_credentials",
      scope: "https://management.azure.com/.default",
      client_id: SECRET.clientId,
      client_secret: SECRET.clientSecret,
    });
  });

  it("honours AZURE_AUTHORITY_HOST", async () => {
    const t = world(() => entraAnswer("eyJ.gov"), {
      env: { AZURE_AUTHORITY_HOST: "https://login.microsoftonline.us/" },
    });
    await azureTokenResolver(t.world)(SECRET);
    expect(t.requests[0]?.url).toStartWith(
      "https://login.microsoftonline.us/0000",
    );
  });

  it("caches per source until five minutes before expiry", async () => {
    let n = 0;
    const t = world(() => entraAnswer(`eyJ.${++n}`, 3600));
    const resolve = azureTokenResolver(t.world);
    expect(await resolve(SECRET)).toBe("eyJ.1");
    t.advance(54 * 60_000);
    expect(await resolve(SECRET)).toBe("eyJ.1");
    t.advance(2 * 60_000);
    expect(await resolve(SECRET)).toBe("eyJ.2");
  });

  it("maps Entra ID's refusals without echoing the secret", async () => {
    const t = world(() =>
      Response.json(
        {
          error: "invalid_client",
          error_description: "AADSTS7000215: Invalid client secret",
        },
        { status: 401 },
      ),
    );
    const error = await refusal(azureTokenResolver(t.world)(SECRET));
    expect({
      kind: error.kind,
      message: error.message,
      code: error.platformCode,
    }).toEqual({
      kind: "auth",
      message: "Entra ID answered 401 (invalid_client)",
      code: "invalid_client",
    });
    expect(error.message).not.toContain(SECRET.clientSecret);
    const busy = world(() => new Response("", { status: 429 }));
    expect((await refusal(azureTokenResolver(busy.world)(SECRET))).kind).toBe(
      "throttled",
    );
    const down = world(() => new Response("", { status: 503 }));
    expect((await refusal(azureTokenResolver(down.world)(SECRET))).kind).toBe(
      "transient",
    );
  });
});

describe("Azure tokens from a federated token file", () => {
  it("sends the file's token as the client assertion, read again for each new token", async () => {
    let n = 0;
    const t = world(() => entraAnswer(`eyJ.${++n}`, 600), {
      files: {
        "/var/run/secrets/azure/tokens/azure-identity-token": "first.jwt\n",
      },
    });
    const resolve = azureTokenResolver(t.world);
    const source = {
      tenantId: SECRET.tenantId,
      clientId: SECRET.clientId,
      federatedTokenFile: "/var/run/secrets/azure/tokens/azure-identity-token",
    };
    expect(await resolve(source)).toBe("eyJ.1");
    expect(form(t.requests[0])).toEqual({
      grant_type: "client_credentials",
      scope: "https://management.azure.com/.default",
      client_id: SECRET.clientId,
      client_assertion_type:
        "urn:ietf:params:oauth:client-assertion-type:jwt-bearer",
      client_assertion: "first.jwt",
    });
    t.files["/var/run/secrets/azure/tokens/azure-identity-token"] =
      "rotated.jwt";
    t.advance(6 * 60_000);
    expect(await resolve(source)).toBe("eyJ.2");
    expect(form(t.requests[1]).client_assertion).toBe("rotated.jwt");
  });

  it("names the file it could not read", async () => {
    const t = world(() => entraAnswer("never"));
    const error = await refusal(
      azureTokenResolver(t.world)({
        tenantId: "t",
        clientId: "c",
        federatedTokenFile: "/missing/token",
      }),
    );
    expect(error.message).toBe(
      "the federated token file /missing/token could not be read",
    );
    expect(t.requests).toHaveLength(0);
  });
});

describe("Azure tokens from a managed identity", () => {
  it("uses the platform's identity endpoint and header when set, with expires_on", async () => {
    const t = world(
      () =>
        Response.json({
          access_token: "eyJ.aca",
          expires_on: "1800003600",
          resource: AZURE_RESOURCE,
          token_type: "Bearer",
        }),
      {
        env: {
          IDENTITY_ENDPOINT: "http://localhost:42356/msi/token",
          IDENTITY_HEADER: "placeholder-identity-header",
        },
      },
    );
    const resolve = azureTokenResolver(t.world);
    expect(
      await resolve({ managedIdentity: { clientId: "user-assigned-id" } }),
    ).toBe("eyJ.aca");
    const url = new URL(t.requests[0]?.url ?? "");
    expect(`${url.origin}${url.pathname}`).toBe(
      "http://localhost:42356/msi/token",
    );
    expect(Object.fromEntries(url.searchParams)).toEqual({
      resource: "https://management.azure.com/",
      "api-version": "2019-08-01",
      client_id: "user-assigned-id",
    });
    expect(t.requests[0]?.headers.get("x-identity-header")).toBe(
      "placeholder-identity-header",
    );
  });

  it("falls back to IMDS, with Metadata: true", async () => {
    const t = world(() =>
      Response.json({
        access_token: "eyJ.vm",
        expires_in: "86399",
        expires_on: "1800086399",
      }),
    );
    expect(await azureTokenResolver(t.world)({ managedIdentity: true })).toBe(
      "eyJ.vm",
    );
    const url = new URL(t.requests[0]?.url ?? "");
    expect(`${url.origin}${url.pathname}`).toBe(
      "http://169.254.169.254/metadata/identity/oauth2/token",
    );
    expect(url.searchParams.get("api-version")).toBe("2018-02-01");
    expect(url.searchParams.get("resource")).toBe(
      "https://management.azure.com/",
    );
    expect(t.requests[0]?.headers.get("metadata")).toBe("true");
  });

  it("fails an explicit managed identity that is absent", async () => {
    const t = world(() => {
      throw new TypeError("connect ETIMEDOUT");
    });
    const error = await refusal(
      azureTokenResolver(t.world)({ managedIdentity: true }),
    );
    expect(error.message).toBe(
      "Azure's instance metadata service did not answer",
    );
  });
});

describe("Azure tokens from the default chain", () => {
  it("takes the client secret from the environment first", async () => {
    const t = world(() => entraAnswer("eyJ.env"), {
      env: {
        AZURE_TENANT_ID: SECRET.tenantId,
        AZURE_CLIENT_ID: SECRET.clientId,
        AZURE_CLIENT_SECRET: SECRET.clientSecret,
        AZURE_FEDERATED_TOKEN_FILE: "/never/read",
        IDENTITY_ENDPOINT: "http://localhost:1/never",
        IDENTITY_HEADER: "never",
      },
    });
    expect(await azureTokenResolver(t.world)()).toBe("eyJ.env");
    expect(form(t.requests[0]).client_secret).toBe(SECRET.clientSecret);
    expect(t.requests).toHaveLength(1);
  });

  it("then a federated token file, then a managed identity", async () => {
    const federated = world(() => entraAnswer("eyJ.wi"), {
      env: {
        AZURE_TENANT_ID: SECRET.tenantId,
        AZURE_CLIENT_ID: SECRET.clientId,
        AZURE_FEDERATED_TOKEN_FILE: "/token",
      },
      files: { "/token": "wi.jwt" },
    });
    expect(await azureTokenResolver(federated.world)()).toBe("eyJ.wi");
    expect(form(federated.requests[0]).client_assertion).toBe("wi.jwt");

    const managed = world(
      () => Response.json({ access_token: "eyJ.mi", expires_in: 3600 }),
      {
        env: { AZURE_CLIENT_ID: "user-assigned-id" },
      },
    );
    expect(await azureTokenResolver(managed.world)()).toBe("eyJ.mi");
    expect(
      new URL(managed.requests[0]?.url ?? "").searchParams.get("client_id"),
    ).toBe("user-assigned-id");
  });

  it("says what to set when nothing answers", async () => {
    const t = world(() => {
      throw new TypeError("connect EHOSTUNREACH 169.254.169.254:80");
    });
    const error = await refusal(azureTokenResolver(t.world)());
    expect(error.kind).toBe("auth");
    expect(error.message).toBe(
      "no Azure credentials found: set AZURE_TENANT_ID, AZURE_CLIENT_ID and AZURE_CLIENT_SECRET (or AZURE_FEDERATED_TOKEN_FILE), run with a managed identity, or pass credentials",
    );
  });
});
