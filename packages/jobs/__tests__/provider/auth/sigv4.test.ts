// SigV4 against AWS's published signing test suite (aws-c-auth's v4 vectors,
// header signing, the normalised ones: every service but S3). Each vector is
// checked step by step through signParts, and the ones a Request can carry
// end to end through signAwsRequest.
import { describe, expect, test } from "bun:test";
import vectors from "./fixtures/sigv4-vectors.json";
import {
  amzDate,
  canonicalPath,
  canonicalQuery,
  EMPTY_SHA256,
  sha256Hex,
  signAwsRequest,
  signParts,
  uriEncode,
} from "../../../lib/provider/auth/sigv4";

type Vector = (typeof vectors.vectors)[number];

/** The vector's headers, one entry per name, a repeated header's values joined with "," as SigV4 does. */
function headersOf(vector: Vector): Map<string, string> {
  const headers = new Map<string, string>();
  for (const [name, value] of vector.headers) {
    const lower = name.toLowerCase();
    if (lower === "host") continue;
    const before = headers.get(lower);
    headers.set(lower, before === undefined ? value : `${before},${value}`);
  }
  return headers;
}

async function partsOf(vector: Vector) {
  const headers = headersOf(vector);
  const payloadHash =
    vector.body === "" ? EMPTY_SHA256 : await sha256Hex(vector.body);
  if (vector.signBody) headers.set("x-amz-content-sha256", payloadHash);
  const query = vector.target.indexOf("?");
  return {
    method: vector.method,
    host: "example.amazonaws.com",
    path: query === -1 ? vector.target : vector.target.slice(0, query),
    search: query === -1 ? "" : vector.target.slice(query),
    headers,
    payloadHash,
  };
}

const optionsOf = (vector: Vector) => ({
  credentials: vector.credentials,
  region: vector.region,
  service: vector.service,
  now: Date.parse(vector.timestamp),
});

describe("SigV4 against AWS's test suite", () => {
  test("the fixture holds the vectors, and says why the others are left out", () => {
    expect(vectors.vectors.length).toBe(29);
    expect(Object.keys(vectors.skipped).length).toBe(9);
  });

  for (const vector of vectors.vectors) {
    test(`${vector.name}: canonical request, string to sign, signature`, async () => {
      const signed = await signParts(await partsOf(vector), optionsOf(vector));
      expect(signed.canonicalRequest).toBe(vector.canonicalRequest);
      expect(signed.stringToSign).toBe(vector.stringToSign);
      expect(signed.signature).toBe(vector.signature);
    });
  }

  // A Request carries a vector whole when its target is already as it goes on
  // the wire: URL encodes a raw space or non-ASCII character first.
  const wireValid = vectors.vectors.filter((vector) => {
    const url = URL.parse(`https://example.amazonaws.com${vector.target}`);
    return url !== null && `${url.pathname}${url.search}` === vector.target;
  });

  test("most vectors go through a Request unchanged", () => {
    expect(wireValid.length).toBeGreaterThanOrEqual(20);
  });

  for (const vector of wireValid) {
    test(`${vector.name}: signAwsRequest signs the Request the same`, async () => {
      const parts = await partsOf(vector);
      const request = new Request(
        `https://example.amazonaws.com${vector.target}`,
        {
          method: vector.method,
          headers: [...parts.headers],
          ...(vector.body === "" ? {} : { body: vector.body }),
        },
      );
      const signed = await signAwsRequest(request, optionsOf(vector));
      expect(signed.headers.get("authorization")).toEndWith(
        `Signature=${vector.signature}`,
      );
      expect(signed.headers.get("x-amz-date")).toBe(
        amzDate(Date.parse(vector.timestamp)),
      );
      expect(request.bodyUsed).toBe(false);
      if (vector.body !== "") expect(await signed.text()).toBe(vector.body);
    });
  }
});

describe("SigV4's pieces", () => {
  test("UriEncode escapes what encodeURIComponent leaves, and only the unreserved stay", () => {
    expect(uriEncode("!'()*")).toBe("%21%27%28%29%2A");
    expect(uriEncode("-._~AZaz09")).toBe("-._~AZaz09");
    expect(uriEncode(" /+=")).toBe("%20%2F%2B%3D");
  });

  test("a path on the wire is encoded once more: a space reaches the canonical path as %2520", async () => {
    const request = new Request(
      "https://ecs.eu-west-1.amazonaws.com/example space/",
      { method: "GET" },
    );
    expect(new URL(request.url).pathname).toBe("/example%20space/");
    expect(canonicalPath(new URL(request.url).pathname)).toBe(
      "/example%2520space/",
    );
    const signed = await signParts(
      {
        method: "GET",
        host: "h",
        path: "/example%20space/",
        search: "",
        headers: [],
        payloadHash: EMPTY_SHA256,
      },
      {
        credentials: { accessKeyId: "AKIDEXAMPLE", secretAccessKey: "secret" },
        region: "us-east-1",
        service: "lambda",
        now: 0,
      },
    );
    expect(signed.canonicalRequest.split("\n")[1]).toBe("/example%2520space/");
  });

  test("a query keeps an empty value, sorts by name then value, and decodes before encoding", () => {
    expect(canonicalQuery("?b=2&a=&a=1&c")).toBe("a=&a=1&b=2&c=");
    expect(canonicalQuery("?%E1%88%B4=x&k=a%20b")).toBe("%E1%88%B4=x&k=a%20b");
    expect(canonicalQuery("")).toBe("");
  });

  test("the client's own headers are not signed", async () => {
    const signed = await signAwsRequest(
      new Request("https://lambda.eu-west-1.amazonaws.com/x", {
        headers: {
          "user-agent": "agent/1",
          "x-amzn-trace-id": "t",
          "content-type": "application/json",
        },
      }),
      {
        credentials: { accessKeyId: "AKIDEXAMPLE", secretAccessKey: "secret" },
        region: "eu-west-1",
        service: "lambda",
        now: 0,
      },
    );
    expect(signed.headers.get("authorization")).toContain(
      "SignedHeaders=content-type;host;x-amz-date,",
    );
    expect(signed.headers.get("user-agent")).toBe("agent/1");
  });

  test("temporary credentials send their session token, and sign it", async () => {
    const signed = await signAwsRequest(
      new Request("https://sts.amazonaws.com/"),
      {
        credentials: {
          accessKeyId: "ASIAEXAMPLE",
          secretAccessKey: "secret",
          sessionToken: "token-not-a-real-secret",
        },
        region: "us-east-1",
        service: "sts",
        now: 0,
      },
    );
    expect(signed.headers.get("x-amz-security-token")).toBe(
      "token-not-a-real-secret",
    );
    expect(signed.headers.get("authorization")).toContain(
      "SignedHeaders=host;x-amz-date;x-amz-security-token,",
    );
    expect(signed.headers.get("authorization")).not.toContain("secret,");
  });

  test("the date is the signing time in x-amz-date's form", () => {
    expect(amzDate(Date.parse("2015-08-30T12:36:00Z"))).toBe(
      "20150830T123600Z",
    );
  });
});
