/**
 * Signing AWS calls with no SDK: `signAwsRequest` (Signature Version 4 over
 * a `Request`) and `resolveAwsCredentials` (AWS's credential chain), from
 * `@bunnery/jobs/provider/auth`. A compute provider for an AWS service
 * signs its platform calls with these.
 *
 * ```bash
 * bun 02-queues/aws-signing.ts
 * ```
 *
 * ```ts
 * const request = await signAwsRequest(
 *   new Request("https://ecs.eu-west-1.amazonaws.com/", { method: "POST", headers, body }),
 *   { credentials: await resolveAwsCredentials(), region: "eu-west-1", service: "ecs" },
 * );
 * ```
 *
 * Nothing here reaches AWS: the signature is checked against AWS's own
 * published test vector, and the requests go to a local stand-in. The chain
 * reads the process's environment and caches what it finds for the process,
 * so each of its sources is resolved in a fresh process
 * (`02-queues/helpers/resolve-aws-credentials.ts`), whose `fetch` sends STS's
 * fixed address to the stand-in.
 *
 * The points that are easy to get wrong:
 *
 * - **It answers a signed copy.** The request given is left unread, so its
 *   body can still be used; send the copy.
 * - **Temporary credentials add a header.** A role's session token goes in
 *   `x-amz-security-token`, and is signed.
 * - **The client's own headers are not signed** (`user-agent` and the like),
 *   since the HTTP client may change them on the way.
 * - **The chain reads the environment first**: `AWS_ACCESS_KEY_ID` and
 *   `AWS_SECRET_ACCESS_KEY` win over a role, as in the AWS SDKs.
 * - **Then a web identity, the container endpoint and IMDSv2**, in that
 *   order, as the AWS SDKs read them.
 * - **Temporary credentials are cached and shared**, and fetched again once
 *   less than five minutes remain. A function source is called every time,
 *   so it caches its own.
 * - **`{ assumeRole }` signs STS `AssumeRole` with the base credentials**,
 *   and STS throttling is a `ProviderError` of kind `throttled`, not `auth`.
 * - **A failure is a `ProviderError` of kind `auth`**, naming what to set,
 *   never a secret.
 */
import {
  resolveAwsCredentials,
  signAwsRequest,
} from "@bunnery/jobs/provider/auth";
import { ProviderError } from "@bunnery/jobs/provider";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { check, checkEqual, summary } from "../shared/check";
import { show, step, title } from "../shared/console";

/** The process each chain source is resolved in. */
const CHAIN_HELPER = join(
  import.meta.dir,
  "helpers/resolve-aws-credentials.ts",
);

title("Signing AWS calls: signAwsRequest and resolveAwsCredentials");

step("AWS's own test vector: the same request gives AWS's signature");
// `get-vanilla`, from AWS's SigV4 test suite: these credentials and this
// instant are the suite's, not real ones.
const vector = await signAwsRequest(
  new Request("https://example.amazonaws.com/"),
  {
    credentials: {
      accessKeyId: "AKIDEXAMPLE",
      secretAccessKey: "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY",
    },
    region: "us-east-1",
    service: "service",
    now: Date.parse("2015-08-30T12:36:00Z"),
  },
);
show("authorization", vector.headers.get("authorization"));
checkEqual(
  "the signature is the one AWS publishes",
  vector.headers.get("authorization"),
  "AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20150830/us-east-1/service/aws4_request, SignedHeaders=host;x-amz-date, Signature=5fa00fa31553b73ebf1942676e86291e8372ff2a2260956d9b8aae1d763fbf31",
);
checkEqual(
  "x-amz-date is the signing time",
  vector.headers.get("x-amz-date"),
  "20150830T123600Z",
);

step("A call with a body, sent to a local stand-in for ECS");
const seen: {
  authorization: string | null;
  token: string | null;
  body: string;
}[] = [];
const server = Bun.serve({
  port: 0,
  async fetch(request) {
    seen.push({
      authorization: request.headers.get("authorization"),
      token: request.headers.get("x-amz-security-token"),
      body: await request.text(),
    });
    return Response.json({ tasks: [] });
  },
});
try {
  const body = JSON.stringify({ cluster: "jobs", taskDefinition: "worker:3" });
  const original = new Request(`http://127.0.0.1:${server.port}/`, {
    method: "POST",
    headers: {
      "content-type": "application/x-amz-json-1.1",
      "x-amz-target": "AmazonEC2ContainerServiceV20141113.RunTask",
      "user-agent": "example/1.0",
    },
    body,
  });
  const signed = await signAwsRequest(original, {
    credentials: {
      accessKeyId: "ASIAEXAMPLE",
      secretAccessKey: "secret-not-a-real-key",
      sessionToken: "session-token-not-a-real-one",
    },
    region: "eu-west-1",
    service: "ecs",
  });
  await fetch(signed);
  const [received] = seen;
  show(
    "signed headers",
    received?.authorization?.match(/SignedHeaders=([^,]+)/)?.[1],
  );
  checkEqual(
    "the request's own headers are signed, the user agent is not",
    received?.authorization?.match(/SignedHeaders=([^,]+)/)?.[1],
    "content-type;host;x-amz-date;x-amz-security-token;x-amz-target",
  );
  checkEqual(
    "a role's session token is sent",
    received?.token,
    "session-token-not-a-real-one",
  );
  checkEqual("the body arrives as it was", received?.body, body);
  check("the request given is left unread", !original.bodyUsed);
} finally {
  await server.stop(true);
}

step("The credential chain reads the environment first");
const saved = {
  id: process.env.AWS_ACCESS_KEY_ID,
  secret: process.env.AWS_SECRET_ACCESS_KEY,
};
try {
  process.env.AWS_ACCESS_KEY_ID = "AKIDFROMENV";
  process.env.AWS_SECRET_ACCESS_KEY = "secret-not-a-real-key";
  const fromEnv = await resolveAwsCredentials();
  show("access key", fromEnv.accessKeyId);
  checkEqual(
    "the environment's keys are found",
    fromEnv.accessKeyId,
    "AKIDFROMENV",
  );
} finally {
  for (const [name, value] of [
    ["AWS_ACCESS_KEY_ID", saved.id],
    ["AWS_SECRET_ACCESS_KEY", saved.secret],
  ] as const) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
}

step("Fixed credentials are used as given; ones without a secret are refused");
const fixed = {
  accessKeyId: "AKIDFIXED",
  secretAccessKey: "secret-not-a-real-key",
};
checkEqual(
  "fixed credentials come back as given",
  await resolveAwsCredentials(fixed),
  fixed,
);
const refused = await resolveAwsCredentials({
  accessKeyId: "AKIDFIXED",
  secretAccessKey: "",
}).then(
  () => undefined,
  (error: unknown) => error,
);
show("refused", refused instanceof Error ? refused.message : refused);
check(
  "a source without a secret is a ProviderError of kind auth",
  refused instanceof ProviderError && refused.kind === "auth",
);

step("A function source is called each time credentials are needed");
let asked = 0;
const fromFunction = () => {
  asked += 1;
  return { accessKeyId: "AKIDFROMFUNCTION", secretAccessKey: "placeholder" };
};
await resolveAwsCredentials(fromFunction);
await resolveAwsCredentials(fromFunction);
checkEqual("called twice for two resolutions: it caches its own", asked, 2);

/* ------------------------------------------------------------------ */
/* The chain's other sources, and STS, against a local stand-in        */
/* ------------------------------------------------------------------ */

/** What the stand-in was asked, in order: `<what> <detail>`. */
const asks: string[] = [];
/** What each STS call carried. */
const stsCalls: { params: URLSearchParams; authorization: string | null }[] =
  [];
/** How far ahead the container endpoint's credentials expire, in ms. */
let containerExpiresIn = 3_600_000;

/** An STS answer's XML, as STS writes it. */
const stsXml = (action: string, keyId: string) =>
  `<${action}Response><${action}Result><Credentials>` +
  `<AccessKeyId>${keyId}</AccessKeyId>` +
  "<SecretAccessKey>placeholder-not-a-secret</SecretAccessKey>" +
  `<SessionToken>session-from-${action}</SessionToken>` +
  `<Expiration>${new Date(Date.now() + 3_600_000).toISOString()}</Expiration>` +
  `</Credentials></${action}Result></${action}Response>`;

// One stand-in for the container credentials endpoint, IMDS and STS.
const standIn = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  async fetch(request) {
    const { pathname } = new URL(request.url);
    if (pathname === "/container/credentials") {
      asks.push(`container ${request.headers.get("authorization")}`);
      return Response.json({
        AccessKeyId: "ASIAFROMCONTAINER",
        SecretAccessKey: "placeholder-not-a-secret",
        Token: "session-from-the-task-role",
        Expiration: new Date(Date.now() + containerExpiresIn).toISOString(),
      });
    }
    if (pathname === "/imds/latest/api/token" && request.method === "PUT") {
      asks.push("imds token");
      return new Response("imds-session-placeholder");
    }
    if (
      pathname.startsWith("/imds/latest/meta-data/iam/security-credentials/")
    ) {
      const role = pathname.split("/").at(-1);
      asks.push(
        `imds ${role || "roles"} ${request.headers.get("x-aws-ec2-metadata-token")}`,
      );
      return role === ""
        ? new Response("jobs-instance-role\n")
        : Response.json({
            Code: "Success",
            AccessKeyId: "ASIAFROMIMDS",
            SecretAccessKey: "placeholder-not-a-secret",
            Token: "session-from-the-instance-profile",
            Expiration: new Date(Date.now() + 3_600_000).toISOString(),
          });
    }
    if (pathname === "/aws/sts.eu-west-1.amazonaws.com/") {
      const params = new URLSearchParams(await request.text());
      stsCalls.push({
        params,
        authorization: request.headers.get("authorization"),
      });
      const action = params.get("Action")!;
      asks.push(`sts ${action}`);
      if (params.get("RoleArn")?.endsWith("/throttled")) {
        return new Response(
          "<ErrorResponse><Error><Code>Throttling</Code><Message>Rate exceeded</Message></Error></ErrorResponse>",
          { status: 400, headers: { "content-type": "text/xml" } },
        );
      }
      return new Response(
        stsXml(
          action,
          action === "AssumeRole" ? "ASIAASSUMEDROLE" : "ASIAWEBIDENTITY",
        ),
        { headers: { "content-type": "text/xml" } },
      );
    }
    return new Response("not found", { status: 404 });
  },
});
const STAND_IN = `http://127.0.0.1:${standIn.port}`;
const scratch = mkdtempSync(join(tmpdir(), "examples-aws-chain-"));

/**
 * Resolves credentials in a fresh process with `env` as its AWS environment
 * (none of this process's `AWS_*` variables reach it), answering a line per
 * call.
 */
async function resolveIn(
  env: Record<string, string>,
  options: { source?: unknown; calls?: number; concurrent?: boolean } = {},
): Promise<Record<string, unknown>[]> {
  const inherited = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !name.startsWith("AWS_")),
  );
  const child = Bun.spawn({
    cmd: [process.execPath, CHAIN_HELPER],
    env: {
      ...inherited,
      AWS_REGION: "eu-west-1",
      AWS_EC2_METADATA_DISABLED: "true",
      STAND_IN,
      CALLS: String(options.calls ?? 1),
      ...(options.concurrent === true ? { CONCURRENT: "1" } : {}),
      ...(options.source === undefined
        ? {}
        : { SOURCE: JSON.stringify(options.source) }),
      ...env,
    },
    stdout: "pipe",
    stderr: "inherit",
  });
  const output = await new Response(child.stdout).text();
  if ((await child.exited) !== 0) {
    throw new Error(`the resolving process exited ${child.exitCode}`);
  }
  return output
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line) as Record<string, unknown>);
}

try {
  step("The container endpoint (an ECS task role, EKS Pod Identity)");
  asks.length = 0;
  const [container] = await resolveIn({
    AWS_CONTAINER_CREDENTIALS_FULL_URI: `${STAND_IN}/container/credentials`,
    AWS_CONTAINER_AUTHORIZATION_TOKEN: "placeholder-container-token",
  });
  show("found", container);
  checkEqual(
    "its credentials, with their session token",
    [container?.accessKeyId, container?.sessionToken],
    ["ASIAFROMCONTAINER", "session-from-the-task-role"],
  );
  checkEqual("asked once, with the authorization token", asks, [
    "container placeholder-container-token",
  ]);

  step("Temporary credentials are cached, and refreshed before they expire");
  asks.length = 0;
  const containerEnv = {
    AWS_CONTAINER_CREDENTIALS_FULL_URI: `${STAND_IN}/container/credentials`,
  };
  await resolveIn(containerEnv, { calls: 3 });
  checkEqual("good for an hour: three calls, one fetch", asks.length, 1);
  asks.length = 0;
  await resolveIn(containerEnv, { calls: 3, concurrent: true });
  checkEqual("three at once share one fetch", asks.length, 1);
  asks.length = 0;
  containerExpiresIn = 4 * 60_000;
  await resolveIn(containerEnv, { calls: 3 });
  checkEqual(
    "four minutes left, inside the five-minute margin: fetched each time",
    asks.length,
    3,
  );
  containerExpiresIn = 3_600_000;

  step("IMDSv2: a session token first, then the instance's role");
  asks.length = 0;
  const [instance] = await resolveIn({
    AWS_EC2_METADATA_DISABLED: "false",
    AWS_EC2_METADATA_SERVICE_ENDPOINT: `${STAND_IN}/imds`,
  });
  checkEqual(
    "the instance profile's credentials",
    instance?.accessKeyId,
    "ASIAFROMIMDS",
  );
  checkEqual("every read carries the session token", asks, [
    "imds token",
    "imds roles imds-session-placeholder",
    "imds jobs-instance-role imds-session-placeholder",
  ]);

  step("A web identity (EKS IRSA): an unsigned AssumeRoleWithWebIdentity");
  const tokenFile = join(scratch, "web-identity-token");
  await Bun.write(tokenFile, "placeholder-web-identity-token\n");
  stsCalls.length = 0;
  const [identity] = await resolveIn({
    AWS_WEB_IDENTITY_TOKEN_FILE: tokenFile,
    AWS_ROLE_ARN: "arn:aws:iam::000000000000:role/jobs-worker",
  });
  const webCall = stsCalls[0];
  checkEqual("STS's credentials", identity?.accessKeyId, "ASIAWEBIDENTITY");
  checkEqual(
    "the token file's contents and the role, unsigned",
    [
      webCall?.params.get("WebIdentityToken"),
      webCall?.params.get("RoleArn"),
      webCall?.authorization,
    ],
    [
      "placeholder-web-identity-token",
      "arn:aws:iam::000000000000:role/jobs-worker",
      null,
    ],
  );
  checkEqual(
    "the web identity wins over the container endpoint",
    (
      await resolveIn({
        AWS_WEB_IDENTITY_TOKEN_FILE: tokenFile,
        AWS_ROLE_ARN: "arn:aws:iam::000000000000:role/jobs-worker",
        ...containerEnv,
      })
    )[0]?.accessKeyId,
    "ASIAWEBIDENTITY",
  );

  step("{ assumeRole }: STS AssumeRole, signed with the base credentials");
  stsCalls.length = 0;
  const [assumed] = await resolveIn(
    {},
    {
      source: {
        assumeRole: {
          roleArn: "arn:aws:iam::111111111111:role/jobs-summoner",
          externalId: "placeholder-external-id",
          credentials: {
            accessKeyId: "AKIDBASEPLACEHOLDER",
            secretAccessKey: "placeholder-not-a-secret",
          },
        },
      },
      calls: 2,
    },
  );
  const assumeCall = stsCalls[0];
  checkEqual(
    "the role's credentials, asked once for two calls",
    [assumed?.accessKeyId, stsCalls.length],
    ["ASIAASSUMEDROLE", 1],
  );
  checkEqual(
    "the role, its external id and the default session name",
    [
      assumeCall?.params.get("RoleArn"),
      assumeCall?.params.get("ExternalId"),
      assumeCall?.params.get("RoleSessionName"),
    ],
    [
      "arn:aws:iam::111111111111:role/jobs-summoner",
      "placeholder-external-id",
      "bunnery-jobs",
    ],
  );
  check(
    "signed for STS in the region with the base key",
    /^AWS4-HMAC-SHA256 Credential=AKIDBASEPLACEHOLDER\/\d{8}\/eu-west-1\/sts\/aws4_request, /.test(
      assumeCall?.authorization ?? "",
    ),
  );

  step(
    "STS throttling is a ProviderError of kind throttled; no source is auth",
  );
  const [throttled] = await resolveIn(
    {},
    {
      source: {
        assumeRole: {
          roleArn: "arn:aws:iam::111111111111:role/throttled",
          credentials: {
            accessKeyId: "AKIDBASEPLACEHOLDER",
            secretAccessKey: "placeholder-not-a-secret",
          },
        },
      },
    },
  );
  show("throttled", throttled);
  checkEqual("throttled, naming STS's code", throttled, {
    kind: "throttled",
    message: "STS AssumeRole failed with 400 (Throttling)",
  });
  const [nothing] = await resolveIn({});
  checkEqual("nothing in the chain: auth", nothing?.kind, "auth");
  check(
    "and the message says what to set",
    String(nothing?.message).startsWith(
      "no AWS credentials found: set AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY",
    ),
  );
} finally {
  await standIn.stop(true);
  rmSync(scratch, { recursive: true, force: true });
}

summary();
