/**
 * The pieces under a signature: the signature base, `Signature-Input`,
 * `Content-Digest` and JWK thumbprints.
 *
 * ```bash
 * bun 05-fields/base-and-fields.ts
 * ```
 *
 * - `signatureBase(message, { components, params })` is the text that is
 *   signed, one line per component and then `@signature-params`. Signer and
 *   verifier must build the same text byte for byte, so printing it on both
 *   sides is how to find what differs. It throws for a covered field the
 *   request lacks, a component listed twice, and a value that is not
 *   printable ASCII, so a value cannot forge a line.
 * - `parseSignatureInput()` reads the field, by label, keeping its
 *   parameters in the order sent; it answers `undefined` for one it cannot
 *   read. `serializeSignatureInput()` writes one member, and throws a
 *   `TypeError` for what the field cannot hold.
 * - `contentDigest(body, "sha-256" | "sha-512")` is the field's value, of the
 *   bytes as sent; other algorithms are refused. `verifyContentDigest()` is
 *   the server's check.
 * - `jwkThumbprint(jwk)` is RFC 7638's thumbprint: only the required members
 *   count, so the public and private halves give the same value, and hashing
 *   `JSON.stringify(jwk)` yourself gives another.
 */
import {
  contentDigest,
  jwkThumbprint,
  parseSignatureInput,
  serializeSignatureInput,
  signatureBase,
} from "@bunnery/signatures";
import { verifyContentDigest } from "@bunnery/signatures/server";
import { check, checkEqual, checkRejects, summary } from "../shared/check";
import { show, step, title } from "../shared/console";

title("the signature base, Signature-Input, Content-Digest and thumbprints");

/* ------------------------------------------------------------------ */
step("the signature base");
const request = new Request("https://API.example.com:443/orders?page=2", {
  method: "POST",
  headers: { "content-type": "application/json", "x-tenant": "north" },
});
request.headers.append("x-tenant", "south");
const base = signatureBase(request, {
  components: [
    "@method",
    "@authority",
    "@path",
    "@query",
    "content-type",
    "x-tenant",
  ],
  params: { created: 1_700_000_000, keyid: "k1" },
});
show("the base", `\n${base}`);
checkEqual("one line per component, then the parameters", base.split("\n"), [
  '"@method": POST',
  '"@authority": api.example.com',
  '"@path": /orders',
  '"@query": ?page=2',
  '"content-type": application/json',
  '"x-tenant": north, south',
  '"@signature-params": ("@method" "@authority" "@path" "@query" "content-type" "x-tenant");created=1700000000;keyid="k1"',
]);
await checkRejects(
  "a covered field the request lacks",
  () => signatureBase(request, { components: ["authorization"], params: {} }),
  { message: /authorization/ },
);
await checkRejects("a component listed twice", () =>
  signatureBase(request, { components: ["@method", "@method"], params: {} }),
);
const sneaky = new Request("https://api.example.com/orders", {
  headers: { "x-note": "fine\u00E9" },
});
await checkRejects("a value that is not printable ASCII", () =>
  signatureBase(sneaky, { components: ["x-note"], params: {} }),
);

/* ------------------------------------------------------------------ */
step("reading and writing Signature-Input");
const field =
  'sig1=("@method" "@target-uri");keyid="k1";created=1700000000;tag="partner", proxy=("@authority");created=1700000001;keyid="edge"';
const inputs = parseSignatureInput(field);
show("labels, in the order sent", [...(inputs?.keys() ?? [])]);
checkEqual("two signatures", [...(inputs?.keys() ?? [])], ["sig1", "proxy"]);
checkEqual("sig1's parameters", inputs?.get("sig1")?.params, {
  keyid: "k1",
  created: 1_700_000_000,
  tag: "partner",
});
checkEqual(
  "its value keeps the order sent: keyid before created",
  inputs?.get("sig1")?.value,
  '("@method" "@target-uri");keyid="k1";created=1700000000;tag="partner"',
);
checkEqual(
  "a field that does not parse: undefined",
  parseSignatureInput("sig1=(oops"),
  undefined,
);
checkEqual(
  "a component with a parameter is not supported: undefined",
  parseSignatureInput('sig1=("content-type";sf);created=1'),
  undefined,
);
checkEqual(
  "writing one member, parameters in the order given",
  serializeSignatureInput({
    components: ["@method", "@target-uri"],
    params: { created: 1_700_000_000, keyid: "k1" },
  }),
  '("@method" "@target-uri");created=1700000000;keyid="k1"',
);
await checkRejects(
  "a component name in capitals",
  () => serializeSignatureInput({ components: ["Content-Type"], params: {} }),
  { name: "TypeError" },
);
await checkRejects(
  "a time that is not whole seconds",
  () =>
    serializeSignatureInput({
      components: ["@method"],
      params: { created: 1.5 },
    }),
  { name: "TypeError" },
);

/* ------------------------------------------------------------------ */
step("Content-Digest");
const body = '{"hello": "world"}\n';
const sha256 = await contentDigest(body);
show("sha-256", sha256);
checkEqual(
  "RFC 9530's example body",
  sha256,
  "sha-256=:RK/0qy18MlBSVnWgjwz6lZEWjP/lF5HF9bvEF8FabDg=:",
);
const sha512 = await contentDigest(new TextEncoder().encode(body), "sha-512");
check("sha-512 too", sha512.startsWith("sha-512=:"), sha512);
await checkRejects("md5 is refused", () =>
  contentDigest(body, "md5" as "sha-256"),
);
const bytes = new TextEncoder().encode(body);
checkEqual(
  "the server's check: it matches",
  verifyContentDigest(sha256, bytes),
  true,
);
checkEqual(
  "both algorithms listed: each must match",
  verifyContentDigest(`${sha256}, ${sha512}`, bytes),
  true,
);
checkEqual(
  "a changed body: no",
  verifyContentDigest(sha256, new TextEncoder().encode('{"hello": "there"}\n')),
  false,
);
checkEqual(
  "only an algorithm it does not read: no",
  verifyContentDigest("md5=:AAAA:", bytes),
  false,
);

/* ------------------------------------------------------------------ */
step("JWK thumbprints");
/** RFC 7638's example key. */
const rfcKey = {
  kty: "RSA",
  n: "0vx7agoebGcQSuuPiLJXZptN9nndrQmbXEps2aiAFbWhM78LhWx4cbbfAAtVT86zwu1RK7aPFFxuhDR1L6tSoc_BJECPebWKRXjBZCiFV4n3oknjhMstn64tZ_2W-5JsGY4Hc5n9yBXArwl93lqt7_RN5w6Cf0h4QyQ5v-65YGjQR0_FDW2QvzqY368QQMicAtaSqzs8KJZgnYb9c7d0zgdAZHzu6qMQvRL5hajrn1n91CbOpbISD08qNLyrdkt-bFTWhAI4vMQFh6WeZu0fM4lFd2NcRwr3XPksINHaQ-G_xBniIqbw0Ls1jF44-csFCur-kEgU8awapJzKnqDKgw",
  e: "AQAB",
  alg: "RS256",
  kid: "2011-04-29",
};
const thumbprint = await jwkThumbprint(rfcKey);
show("RFC 7638's key", thumbprint);
checkEqual(
  "RFC 7638's answer",
  thumbprint,
  "NzbLsXh8uDCcd-6MNwXF4W_7noWXFZAfHkxZsRGC9Xs",
);
const naive = new Uint8Array(
  await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(JSON.stringify(rfcKey)),
  ),
).toBase64({ alphabet: "base64url", omitPadding: true });
check(
  "hashing JSON.stringify(jwk) gives another value",
  naive !== thumbprint,
  naive,
);
const pair = (await crypto.subtle.generateKey({ name: "Ed25519" }, true, [
  "sign",
  "verify",
])) as CryptoKeyPair;
const publicJwk = await crypto.subtle.exportKey("jwk", pair.publicKey);
const privateJwk = await crypto.subtle.exportKey("jwk", pair.privateKey);
checkEqual(
  "an Ed25519 key's public and private halves: the same thumbprint",
  await jwkThumbprint(privateJwk),
  await jwkThumbprint(publicJwk),
);

summary();
