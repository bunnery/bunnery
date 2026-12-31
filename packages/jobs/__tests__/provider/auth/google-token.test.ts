import type { CredentialWorld } from "../../../lib/provider/auth/aws-credentials";
import type { GoogleServiceAccountKey } from "../../../lib/provider/auth/google-token";
import { describe, expect, it } from "bun:test";
import { ProviderError } from "../../../lib/provider/errors";
import {
  GOOGLE_SCOPE,
  googleTokenResolver,
} from "../../../lib/provider/auth/google-token";

/**
 * The PEM label of a PKCS #8 private key. The armour lines are built from it
 * at run time, so this file holds no key block.
 */
const LABEL = "PRIVATE KEY";

/** `body` between the armour lines of a PKCS #8 key. */
function armour(body: string): string {
  return `-----BEGIN ${LABEL}-----\n${body}\n-----END ${LABEL}-----\n`;
}

/** An RSA key pair generated for the run, which stands in for a service account's. */
const PAIR = crypto.subtle.generateKey(
  {
    name: "RSASSA-PKCS1-v1_5",
    modulusLength: 2048,
    publicExponent: new Uint8Array([1, 0, 1]),
    hash: "SHA-256",
  },
  true,
  ["sign", "verify"],
);

/** The key as PKCS #8 PEM, as a key file holds it. */
async function pem(): Promise<string> {
  const der = new Uint8Array(
    await crypto.subtle.exportKey("pkcs8", (await PAIR).privateKey),
  );
  return armour(der.toBase64().replace(/.{64}/g, "$&\n").trimEnd());
}

/** A key file's fields. */
async function keyFile(tokenUri?: string): Promise<GoogleServiceAccountKey> {
  return {
    type: "service_account",
    client_email: "summoner@demo-project.iam.gserviceaccount.com",
    private_key: await pem(),
    ...(tokenUri === undefined ? {} : { token_uri: tokenUri }),
  };
}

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
      const text = options.files?.[path];
      if (text === undefined) throw new Error(`ENOENT ${path}`);
      return text;
    },
    now: () => now,
  };
  return {
    world: w,
    requests,
    advance: (ms: number) => {
      now += ms;
    },
  };
}

/** Google's answer with a token for `seconds`. */
function tokenAnswer(token: string, seconds = 3599): Response {
  return Response.json({
    access_token: token,
    expires_in: seconds,
    token_type: "Bearer",
  });
}

/** The claims of a JWT bearer assertion in a token request's body. */
async function assertionClaims(
  request: Seen,
): Promise<Record<string, unknown>> {
  const form = new URLSearchParams(request.body);
  expect(form.get("grant_type")).toBe(
    "urn:ietf:params:oauth:grant-type:jwt-bearer",
  );
  const [header, payload, signature] = (form.get("assertion") ?? "").split(".");
  const { publicKey } = await PAIR;
  const verified = await crypto.subtle.verify(
    "RSASSA-PKCS1-v1_5",
    publicKey,
    Uint8Array.fromBase64(signature ?? "", { alphabet: "base64url" }),
    new TextEncoder().encode(`${header}.${payload}`),
  );
  expect(verified, "the assertion's signature").toBe(true);
  return JSON.parse(
    new TextDecoder().decode(
      Uint8Array.fromBase64(payload ?? "", { alphabet: "base64url" }),
    ),
  ) as Record<string, unknown>;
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

describe("Google tokens from a service-account key", () => {
  it("signs a JWT bearer grant to the key's token_uri and returns the token", async () => {
    const t = world(() => tokenAnswer("ya29.first"));
    const resolve = googleTokenResolver(t.world);
    const key = await keyFile("https://oauth2.example.test/token");
    expect(await resolve(key)).toBe("ya29.first");
    expect(t.requests).toHaveLength(1);
    const request = t.requests[0];
    expect(request.method).toBe("POST");
    expect(request.url).toBe("https://oauth2.example.test/token");
    expect(request.headers.get("content-type")).toBe(
      "application/x-www-form-urlencoded",
    );
    const claims = await assertionClaims(request);
    expect(claims).toEqual({
      iss: "summoner@demo-project.iam.gserviceaccount.com",
      scope: GOOGLE_SCOPE,
      aud: "https://oauth2.example.test/token",
      iat: 1_800_000_000,
      exp: 1_800_003_600,
    });
  });

  it("defaults the token endpoint to oauth2.googleapis.com", async () => {
    const t = world(() => tokenAnswer("ya29.x"));
    await googleTokenResolver(t.world)(await keyFile());
    expect(t.requests[0]?.url).toBe("https://oauth2.googleapis.com/token");
  });

  it("caches the token until five minutes before it expires, sharing one fetch", async () => {
    let n = 0;
    const t = world(() => tokenAnswer(`ya29.${++n}`, 3600));
    const resolve = googleTokenResolver(t.world);
    const key = await keyFile();
    const [a, b] = await Promise.all([resolve(key), resolve(key)]);
    expect([a, b]).toEqual(["ya29.1", "ya29.1"]);
    t.advance(54 * 60_000);
    expect(await resolve(key)).toBe("ya29.1");
    t.advance(2 * 60_000);
    expect(await resolve(key)).toBe("ya29.2");
    expect(t.requests).toHaveLength(2);
  });

  it("maps the endpoint's refusals: 400 auth with its code, 429 throttled, 503 transient", async () => {
    const answers = [
      Response.json(
        { error: "invalid_grant", error_description: "Invalid JWT" },
        { status: 400 },
      ),
      Response.json({ error: "rate_limit_exceeded" }, { status: 429 }),
      new Response("unavailable", { status: 503 }),
      Response.json({ token_type: "Bearer" }),
    ];
    const expected = [
      [
        "auth",
        "Google's token endpoint answered 400 (invalid_grant)",
        "invalid_grant",
      ],
      [
        "throttled",
        "Google's token endpoint answered 429 (rate_limit_exceeded)",
        "rate_limit_exceeded",
      ],
      ["transient", "Google's token endpoint answered 503", undefined],
      [
        "auth",
        "Google's token endpoint answered without an access token",
        undefined,
      ],
    ] as const;
    for (const [i, answer] of answers.entries()) {
      const t = world(() => answer);
      const error = await refusal(
        googleTokenResolver(t.world)(await keyFile()),
      );
      const [kind, message, code] = expected[i];
      expect({
        kind: error.kind,
        message: error.message,
        code: error.platformCode,
      }).toEqual({
        kind,
        message,
        code,
      });
    }
  });

  it("refuses an unreadable private key without echoing it", async () => {
    const t = world(() => tokenAnswer("never"));
    const key = {
      client_email: "summoner@demo-project.iam.gserviceaccount.com",
      private_key: armour("AAAAplantedAAAA"),
    };
    const error = await refusal(googleTokenResolver(t.world)(key));
    expect(error.kind).toBe("auth");
    expect(error.message).toBe(
      "the service-account key for summoner@demo-project.iam.gserviceaccount.com has an unreadable private_key: The private key could not be read as an RSA key",
    );
    expect(error.message).not.toContain("planted");
    expect(t.requests).toHaveLength(0);
  });
});

describe("Google tokens from the default chain", () => {
  it("reads GOOGLE_APPLICATION_CREDENTIALS first", async () => {
    const t = world(() => tokenAnswer("ya29.file"), {
      env: { GOOGLE_APPLICATION_CREDENTIALS: "/keys/summoner.json" },
      files: { "/keys/summoner.json": JSON.stringify(await keyFile()) },
    });
    expect(await googleTokenResolver(t.world)()).toBe("ya29.file");
    expect(t.requests[0]?.url).toBe("https://oauth2.googleapis.com/token");
  });

  it("refuses a credential file that is not a service-account key, naming its type", async () => {
    const t = world(() => tokenAnswer("never"), {
      env: { GOOGLE_APPLICATION_CREDENTIALS: "/keys/user.json" },
      files: {
        "/keys/user.json": JSON.stringify({
          type: "authorized_user",
          client_id: "x",
        }),
      },
    });
    const error = await refusal(googleTokenResolver(t.world)());
    expect(error.message).toBe(
      'GOOGLE_APPLICATION_CREDENTIALS holds an "authorized_user" credential: only a service-account key is supported',
    );
  });

  it("falls back to the metadata server, with Metadata-Flavor and GCE_METADATA_HOST", async () => {
    const t = world(() => tokenAnswer("ya29.metadata"), {
      env: { GCE_METADATA_HOST: "169.254.169.254:8080" },
    });
    expect(await googleTokenResolver(t.world)()).toBe("ya29.metadata");
    const request = t.requests[0];
    expect(request.url).toBe(
      "http://169.254.169.254:8080/computeMetadata/v1/instance/service-accounts/default/token",
    );
    expect(request.headers.get("metadata-flavor")).toBe("Google");
  });

  it("says what to set when nothing answers", async () => {
    const t = world(() => {
      throw new TypeError("getaddrinfo ENOTFOUND metadata.google.internal");
    });
    const error = await refusal(googleTokenResolver(t.world)());
    expect(error.kind).toBe("auth");
    expect(error.message).toBe(
      "no Google credentials found: set GOOGLE_APPLICATION_CREDENTIALS to a service-account key, run on Google Cloud, or pass credentials",
    );
    expect(t.requests[0]?.url).toBe(
      "http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token",
    );
  });

  it("asks the metadata server alone for { metadata: true }, and fails when it is absent", async () => {
    const t = world(
      () => {
        throw new TypeError("unreachable");
      },
      {
        env: { GOOGLE_APPLICATION_CREDENTIALS: "/never/read.json" },
      },
    );
    const error = await refusal(
      googleTokenResolver(t.world)({ metadata: true }),
    );
    expect(error.message).toBe("Google's metadata server did not answer");
  });

  it("calls a function source each time", async () => {
    let n = 0;
    const t = world(() => tokenAnswer("never"));
    const resolve = googleTokenResolver(t.world);
    const source = () => `token-${++n}`;
    expect([await resolve(source), await resolve(source)]).toEqual([
      "token-1",
      "token-2",
    ]);
    expect(t.requests).toHaveLength(0);
  });
});
