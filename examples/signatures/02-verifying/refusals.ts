/**
 * Every reason `verifyRequestSignature()` refuses a request, its options,
 * and reading the signature base when a signature does not verify.
 *
 * ```bash
 * bun 02-verifying/refusals.ts
 * ```
 *
 * - It answers `{ ok: false, code, detail }` and never throws for what a
 *   client sent. The checks run in a fixed order: `signature-missing`,
 *   `-malformed`, `-components`, `-algorithm`, `-window`, `-unknown-key`,
 *   `-invalid`, `-digest`. The signature is checked before the body is
 *   hashed, so a forgery costs no hash.
 * - A request may carry several signatures, each with its own `tag`: the
 *   server picks one with `tag`, and without one the request must carry
 *   exactly one.
 * - `components` asks for more to be covered, `maxLifetime` (300 s) bounds
 *   `expires - created`, `skew` (30 s) is how far the clocks may differ, and
 *   `now` sets the server's clock.
 * - On `signature-invalid`, `result.base` is the base the server built.
 *   Printed beside the client's, the line that differs says what was signed
 *   differently: here the URL, checked behind a proxy against the internal
 *   one.
 */
import { createPublicKey } from "node:crypto";
import type { JsonWebKey } from "node:crypto";
import { signatureBase, signRequest } from "@bunnery/signatures";
import type { SignRequestOptions } from "@bunnery/signatures";
import { verifyRequestSignature } from "@bunnery/signatures/server";
import type { VerifyRequestSignatureOptions } from "@bunnery/signatures/server";
import { check, checkEqual, summary } from "../shared/check";
import { show, step, title } from "../shared/console";

title("why a signed request is refused");

const keys = (await crypto.subtle.generateKey({ name: "Ed25519" }, false, [
  "sign",
  "verify",
])) as CryptoKeyPair;
const publicKey = createPublicKey({
  key: (await crypto.subtle.exportKey("jwk", keys.publicKey)) as JsonWebKey,
  format: "jwk",
});

const URL_SIGNED = "https://api.example.com/orders";
const body = '{"item":"bread","quantity":2}';

/** A request signed with the partner's key and `options`. */
const signed = (
  options: Partial<SignRequestOptions> = {},
  request = new Request(URL_SIGNED, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body,
  }),
) =>
  signRequest(request, {
    alg: "ed25519",
    key: keys.privateKey,
    keyId: "partner-1",
    ...options,
  });

/** The server's check, with the URL and body as given. */
async function verify(
  request: Request,
  options: Partial<VerifyRequestSignatureOptions> = {},
  { url = request.url, bytes }: { url?: string; bytes?: Uint8Array } = {},
) {
  return verifyRequestSignature(
    {
      method: request.method,
      url,
      headers: request.headers,
      body: bytes ?? new Uint8Array(await request.clone().arrayBuffer()),
    },
    {
      alg: "ed25519",
      keys: (keyId) => (keyId === "partner-1" ? publicKey : undefined),
      ...options,
    },
  );
}

/** A copy of `request` with `name` set to `value`. */
const withHeader = (request: Request, name: string, value: string) => {
  const headers = new Headers(request.headers);
  headers.set(name, value);
  return new Request(request, { headers });
};

/* ------------------------------------------------------------------ */
step("each refusal, in the order the checks run");
const good = await signed();
checkEqual("a good one: accepted", (await verify(good)).ok, true);

const unsigned = new Request(URL_SIGNED, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body,
});
checkEqual(
  "no Signature-Input: missing",
  (await verify(unsigned)).code,
  "signature-missing",
);
checkEqual(
  "a field that does not parse: malformed",
  (await verify(withHeader(good, "signature-input", "sig1=(oops"))).code,
  "signature-malformed",
);
checkEqual(
  "authorization asked for and not covered: components",
  (await verify(good, { components: ["authorization"] })).code,
  "signature-components",
);
const input = good.headers.get("signature-input") ?? "";
checkEqual(
  'an alg parameter of "rsa-v1_5-sha256": algorithm',
  (
    await verify(
      withHeader(good, "signature-input", `${input};alg="rsa-v1_5-sha256"`),
    )
  ).code,
  "signature-algorithm",
);
checkEqual(
  "checked ten minutes later: window",
  (await verify(good, { now: Date.now() + 10 * 60_000 })).code,
  "signature-window",
);
checkEqual(
  "a key id the server does not know: unknown-key",
  (await verify(await signed({ keyId: "partner-9" }))).code,
  "signature-unknown-key",
);
const other = (await crypto.subtle.generateKey({ name: "Ed25519" }, false, [
  "sign",
  "verify",
])) as CryptoKeyPair;
checkEqual(
  "signed with another key under the same id: invalid",
  (await verify(await signed({ key: other.privateKey }))).code,
  "signature-invalid",
);
const changed = new TextEncoder().encode('{"item":"bread","quantity":200}');
const digest = await verify(good, {}, { bytes: changed });
show("the body changed on the way", digest);
checkEqual(
  "the body changed on the way: digest",
  digest.code,
  "signature-digest",
);

/* ------------------------------------------------------------------ */
step("several signatures, picked by tag");
const twice = await signed(
  { label: "gateway", tag: "gateway" },
  await signed({ tag: "partner" }),
);
show("Signature-Input", twice.headers.get("signature-input"));
checkEqual(
  "without a tag, two signatures: malformed",
  (await verify(twice)).code,
  "signature-malformed",
);
checkEqual(
  'tag: "partner" picks the partner\'s',
  (await verify(twice, { tag: "partner" })).ok,
  true,
);
checkEqual(
  "a tag no signature has: missing",
  (await verify(twice, { tag: "billing" })).code,
  "signature-missing",
);

/* ------------------------------------------------------------------ */
step("maxLifetime, skew and now");
const long = await signed({ lifetime: 300 });
checkEqual(
  "300 seconds against maxLifetime 120: window",
  (await verify(long, { maxLifetime: 120 })).code,
  "signature-window",
);
const ahead = await signed({ now: Date.now() + 20_000 });
checkEqual(
  "a client clock 20 s ahead, within the 30 s skew: accepted",
  (await verify(ahead)).ok,
  true,
);
checkEqual(
  "the same, with skew 5: window",
  (await verify(ahead, { skew: 5 })).code,
  "signature-window",
);
const yesterday = Date.now() - 86_400_000;
const old = await signed({ now: yesterday });
checkEqual(
  "signed yesterday, checked with yesterday's clock: accepted",
  (await verify(old, { now: yesterday + 5_000 })).ok,
  true,
);

/* ------------------------------------------------------------------ */
step("signature-invalid: compare the bases");
const behindProxy = await verify(
  good,
  {},
  { url: "http://10.0.0.5:3000/orders" },
);
checkEqual(
  "checked against the internal URL: invalid",
  behindProxy.code,
  "signature-invalid",
);
const parsed = good.headers.get("signature-input") ?? "";
const params = parsed.slice(parsed.indexOf("=") + 1);
const clientBase = signatureBase(good, {
  components: ["@method", "@target-uri", "content-digest", "content-type"],
  params: Object.fromEntries(
    [...params.matchAll(/;(\w+)=("([^"]*)"|\d+)/g)].map(
      ([, name, raw, text]) => [name, text ?? Number(raw)],
    ),
  ),
});
const serverLines = (behindProxy.base ?? "").split("\n");
const clientLines = clientBase.split("\n");
const differs = serverLines.filter((line, i) => line !== clientLines[i]);
show("the server's base", behindProxy.base);
show("the lines that differ", differs);
checkEqual("one line differs: the URL", differs, [
  '"@target-uri": http://10.0.0.5:3000/orders',
]);
check(
  "the client signed the public URL",
  clientLines.includes(`"@target-uri": ${URL_SIGNED}`),
  clientLines,
);
checkEqual(
  "checked against the public URL instead: accepted",
  (await verify(good, {}, { url: URL_SIGNED })).ok,
  true,
);

summary();
