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
 * published test vector, and the requests go to a local stand-in.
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
 * - **A failure is a `ProviderError` of kind `auth`**, naming what to set,
 *   never a secret.
 */
import {
  resolveAwsCredentials,
  signAwsRequest,
} from "@bunnery/jobs/provider/auth";
import { ProviderError } from "@bunnery/jobs/provider";
import process from "node:process";
import { check, checkEqual, summary } from "../shared/check";
import { show, step, title } from "../shared/console";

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

summary();
