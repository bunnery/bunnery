// The AWS credential chain against a fake world: each source, their order,
// the cache and its refresh, AssumeRole, and STS's errors.
import { describe, expect, test } from "bun:test";
import {
  credentialResolver,
  REFRESH_BEFORE_MS,
  resolveAwsCredentials,
} from "../../../lib/provider/auth/aws-credentials";
import type { CredentialWorld } from "../../../lib/provider/auth/aws-credentials";
import { ProviderError } from "../../../lib/provider/errors";

const SECRET = "secret-not-a-real-key";

interface Seen {
  method: string;
  url: string;
  headers: Headers;
  body: string;
}

function world(
  env: Record<string, string>,
  answer: (request: Seen) => Response | Promise<Response>,
  files: Record<string, string> = {},
) {
  const seen: Seen[] = [];
  let now = Date.parse("2026-12-26T10:00:00Z");
  const fake: CredentialWorld = {
    env,
    fetch: async (request) => {
      const entry = {
        method: request.method,
        url: request.url,
        headers: request.headers,
        body: request.body === null ? "" : await request.text(),
      };
      seen.push(entry);
      return answer(entry);
    },
    readFile: (path) => {
      const text = files[path];
      return text === undefined
        ? Promise.reject(new Error(`no file ${path}`))
        : Promise.resolve(text);
    },
    now: () => now,
  };
  return { fake, seen, advance: (ms: number) => (now += ms), now: () => now };
}

const offline = () => {
  throw new TypeError("fetch failed");
};

function stsXml(action: string, expiration = "2026-12-26T11:00:00Z"): Response {
  return new Response(
    `<${action}Response><${action}Result><Credentials><AccessKeyId>ASIATEMP</AccessKeyId><SecretAccessKey>${SECRET}&amp;x</SecretAccessKey><SessionToken>token-1</SessionToken><Expiration>${expiration}</Expiration></Credentials></${action}Result></${action}Response>`,
  );
}

async function rejection(promise: Promise<unknown>): Promise<ProviderError> {
  const error = await promise.then(
    () => undefined,
    (thrown: unknown) => thrown,
  );
  expect(error).toBeInstanceOf(ProviderError);
  return error as ProviderError;
}

describe("the default chain", () => {
  test("the environment's keys come first, with a session token when set", async () => {
    const { fake, seen } = world(
      {
        AWS_ACCESS_KEY_ID: "AKIDENV",
        AWS_SECRET_ACCESS_KEY: SECRET,
        AWS_SESSION_TOKEN: "t",
        AWS_ROLE_ARN: "arn:x",
        AWS_WEB_IDENTITY_TOKEN_FILE: "/t",
      },
      offline,
    );
    expect(await credentialResolver(fake)()).toEqual({
      accessKeyId: "AKIDENV",
      secretAccessKey: SECRET,
      sessionToken: "t",
    });
    expect(seen).toHaveLength(0);
  });

  test("a web identity is exchanged with STS, unsigned, at the region's endpoint", async () => {
    const { fake, seen } = world(
      {
        AWS_ROLE_ARN: "arn:aws:iam::1:role/r",
        AWS_WEB_IDENTITY_TOKEN_FILE: "/var/token",
        AWS_REGION: "eu-west-1",
        AWS_CONTAINER_CREDENTIALS_RELATIVE_URI: "/v2/c",
      },
      () => stsXml("AssumeRoleWithWebIdentity"),
      { "/var/token": "oidc-token\n" },
    );
    const credentials = await credentialResolver(fake)();
    expect(credentials).toEqual({
      accessKeyId: "ASIATEMP",
      secretAccessKey: `${SECRET}&x`,
      sessionToken: "token-1",
      expiresAt: Date.parse("2026-12-26T11:00:00Z"),
    });
    expect(seen).toHaveLength(1);
    expect(seen[0].url).toBe("https://sts.eu-west-1.amazonaws.com/");
    expect(seen[0].headers.get("authorization")).toBeNull();
    const body = new URLSearchParams(seen[0].body);
    expect(body.get("Action")).toBe("AssumeRoleWithWebIdentity");
    expect(body.get("WebIdentityToken")).toBe("oidc-token");
    expect(body.get("RoleSessionName")).toBe("bunnery-jobs");
  });

  test("an ECS task role is read from the container endpoint's relative URI", async () => {
    const { fake, seen } = world(
      { AWS_CONTAINER_CREDENTIALS_RELATIVE_URI: "/v2/credentials/abc" },
      () =>
        Response.json({
          AccessKeyId: "ASIAECS",
          SecretAccessKey: SECRET,
          Token: "tok",
          Expiration: "2026-12-26T16:00:00Z",
        }),
    );
    const credentials = await credentialResolver(fake)();
    expect(credentials.accessKeyId).toBe("ASIAECS");
    expect(credentials.sessionToken).toBe("tok");
    expect(seen[0].url).toBe("http://169.254.170.2/v2/credentials/abc");
  });

  test("EKS Pod Identity sends the token file's token to the full URI", async () => {
    const { fake, seen } = world(
      {
        AWS_CONTAINER_CREDENTIALS_FULL_URI:
          "http://169.254.170.23/v1/credentials",
        AWS_CONTAINER_AUTHORIZATION_TOKEN_FILE: "/pod/token",
      },
      () =>
        Response.json({
          AccessKeyId: "ASIAPOD",
          SecretAccessKey: SECRET,
          Token: "tok",
        }),
      { "/pod/token": "pod-token\n" },
    );
    expect((await credentialResolver(fake)()).accessKeyId).toBe("ASIAPOD");
    expect(seen[0].url).toBe("http://169.254.170.23/v1/credentials");
    expect(seen[0].headers.get("authorization")).toBe("pod-token");
  });

  test("EC2's instance profile through IMDSv2: a token, the role, its credentials", async () => {
    const { fake, seen } = world(
      { AWS_EC2_METADATA_SERVICE_ENDPOINT: "http://127.0.0.1:1/" },
      (request) => {
        if (request.method === "PUT") return new Response("imds-token");
        if (request.url.endsWith("/security-credentials/"))
          return new Response("jobs-role\n");
        return Response.json({
          Code: "Success",
          AccessKeyId: "ASIAEC2",
          SecretAccessKey: SECRET,
          Token: "tok",
          Expiration: "2026-12-26T16:00:00Z",
        });
      },
    );
    expect((await credentialResolver(fake)()).accessKeyId).toBe("ASIAEC2");
    expect(seen.map((request) => `${request.method} ${request.url}`)).toEqual([
      "PUT http://127.0.0.1:1/latest/api/token",
      "GET http://127.0.0.1:1/latest/meta-data/iam/security-credentials/",
      "GET http://127.0.0.1:1/latest/meta-data/iam/security-credentials/jobs-role",
    ]);
    expect(seen[0].headers.get("x-aws-ec2-metadata-token-ttl-seconds")).toBe(
      "21600",
    );
    expect(seen[1].headers.get("x-aws-ec2-metadata-token")).toBe("imds-token");
  });

  test("with nothing configured and no IMDS, it fails with auth and names what to set", async () => {
    const { fake } = world({}, offline);
    const error = await rejection(credentialResolver(fake)());
    expect(error.kind).toBe("auth");
    expect(error.message).toContain("AWS_ACCESS_KEY_ID");
  });

  test("AWS_EC2_METADATA_DISABLED skips IMDS without a request", async () => {
    const { fake, seen } = world(
      { AWS_EC2_METADATA_DISABLED: "true" },
      () => new Response("x"),
    );
    await rejection(credentialResolver(fake)());
    expect(seen).toHaveLength(0);
  });

  test("temporary credentials are cached, shared in flight, and refreshed five minutes before they expire", async () => {
    let calls = 0;
    const { fake, advance } = world(
      { AWS_CONTAINER_CREDENTIALS_RELATIVE_URI: "/c" },
      () => {
        calls++;
        return Response.json({
          AccessKeyId: `ASIA${calls}`,
          SecretAccessKey: SECRET,
          Token: "t",
          Expiration: "2026-12-26T11:00:00Z",
        });
      },
    );
    const resolve = credentialResolver(fake);
    const [first, second] = await Promise.all([resolve(), resolve()]);
    expect(first).toBe(second);
    expect(calls).toBe(1);
    advance(60 * 60_000 - REFRESH_BEFORE_MS - 1);
    expect((await resolve()).accessKeyId).toBe("ASIA1");
    advance(2);
    expect((await resolve()).accessKeyId).toBe("ASIA2");
    expect(calls).toBe(2);
  });

  test("a failed resolution is not cached", async () => {
    let fail = true;
    const { fake } = world(
      { AWS_CONTAINER_CREDENTIALS_RELATIVE_URI: "/c" },
      () =>
        fail
          ? new Response("no", { status: 500 })
          : Response.json({ AccessKeyId: "ASIAOK", SecretAccessKey: SECRET }),
    );
    const resolve = credentialResolver(fake);
    expect((await rejection(resolve())).status).toBe(500);
    fail = false;
    expect((await resolve()).accessKeyId).toBe("ASIAOK");
  });
});

describe("other sources", () => {
  test("fixed credentials are returned as given, and refused without a secret", async () => {
    const { fake } = world({}, offline);
    const resolve = credentialResolver(fake);
    const fixed = { accessKeyId: "AKID", secretAccessKey: SECRET };
    expect(await resolve(fixed)).toBe(fixed);
    expect(
      (await rejection(resolve({ accessKeyId: "AKID", secretAccessKey: "" })))
        .kind,
    ).toBe("auth");
  });

  test("a function is called each time", async () => {
    const { fake } = world({}, offline);
    let calls = 0;
    const source = () => ({
      accessKeyId: `AKID${++calls}`,
      secretAccessKey: SECRET,
    });
    const resolve = credentialResolver(fake);
    await resolve(source);
    expect((await resolve(source)).accessKeyId).toBe("AKID2");
  });

  test("assumeRole signs AssumeRole with the base credentials, sends the external id, and caches by source", async () => {
    const { fake, seen } = world({}, () => stsXml("AssumeRole"));
    const resolve = credentialResolver(fake);
    const source = {
      assumeRole: {
        roleArn: "arn:aws:iam::2:role/summoner",
        externalId: "ext-1",
        credentials: { accessKeyId: "AKIDBASE", secretAccessKey: SECRET },
      },
    };
    expect((await resolve(source)).accessKeyId).toBe("ASIATEMP");
    await resolve(source);
    expect(seen).toHaveLength(1);
    expect(seen[0].url).toBe("https://sts.amazonaws.com/");
    expect(seen[0].headers.get("authorization")).toContain(
      "Credential=AKIDBASE/20261226/us-east-1/sts/aws4_request",
    );
    const body = new URLSearchParams(seen[0].body);
    expect(body.get("Action")).toBe("AssumeRole");
    expect(body.get("ExternalId")).toBe("ext-1");
    expect(body.get("RoleArn")).toBe("arn:aws:iam::2:role/summoner");
  });

  test("STS's refusal is auth with its code; its throttling is throttled; neither carries a secret", async () => {
    const refusal = `<ErrorResponse><Error><Code>AccessDenied</Code><Message>not authorized</Message></Error></ErrorResponse>`;
    const throttle = `<ErrorResponse><Error><Code>Throttling</Code></Error></ErrorResponse>`;
    const source = {
      assumeRole: {
        roleArn: "arn:r",
        credentials: { accessKeyId: "AKID", secretAccessKey: SECRET },
      },
    };
    const denied = await rejection(
      credentialResolver(
        world({}, () => new Response(refusal, { status: 403 })).fake,
      )(source),
    );
    expect([denied.kind, denied.platformCode, denied.status]).toEqual([
      "auth",
      "AccessDenied",
      403,
    ]);
    const slowed = await rejection(
      credentialResolver(
        world({}, () => new Response(throttle, { status: 400 })).fake,
      )(source),
    );
    expect(slowed.kind).toBe("throttled");
    for (const error of [denied, slowed])
      expect(
        JSON.stringify({ ...error, message: error.message }),
      ).not.toContain(SECRET);
  });
});

test("resolveAwsCredentials reads the process's environment", async () => {
  const before = { ...process.env };
  try {
    process.env.AWS_ACCESS_KEY_ID = "AKIDPROCESS";
    process.env.AWS_SECRET_ACCESS_KEY = SECRET;
    expect((await resolveAwsCredentials()).accessKeyId).toBe("AKIDPROCESS");
    expect(
      await resolveAwsCredentials({ accessKeyId: "A", secretAccessKey: "B" }),
    ).toEqual({ accessKeyId: "A", secretAccessKey: "B" });
  } finally {
    for (const key of ["AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY"]) {
      if (before[key] === undefined) delete process.env[key];
      else process.env[key] = before[key];
    }
  }
});
