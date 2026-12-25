/**
 * The signing side in a browser bundle: the root entry and `./client` on
 * WebCrypto, with no `node:*`.
 *
 * ```bash
 * bun 05-fields/browser-bundle.ts
 * ```
 *
 * - A page that signs its calls bundles `signRequest` (or `signRequests`
 *   for @bunnery/client) from the browser-safe entries. `Bun.build` with
 *   `target: "browser"` builds one here, and the example checks that nothing
 *   in it names a `node:` module or the server's verifier.
 * - The package declares `"sideEffects": false`, so a page that only
 *   digests a body carries a few hundred bytes, not the signer.
 * - The built bundle is then loaded and run, as a page would run it, and
 *   the request it signs is checked by `verifyRequestSignature()`.
 */
import { createPublicKey } from "node:crypto";
import type { JsonWebKey } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { verifyRequestSignature } from "@bunnery/signatures/server";
import { check, checkEqual, summary } from "../shared/check";
import { show, step, title } from "../shared/console";

title("signing in a browser bundle");

// Beside this file, so the bundler finds the packages as an app's build would;
// removed at the end.
const dir = mkdtempSync(join(import.meta.dir, "bundle-"));

/** Bundles `source` for the browser and answers its code. */
async function bundle(name: string, source: string) {
  const entry = join(dir, `${name}.ts`);
  writeFileSync(entry, source);
  const result = await Bun.build({
    entrypoints: [entry],
    target: "browser",
    minify: true,
    outdir: join(dir, "out"),
    naming: `${name}.js`,
  });
  if (!result.success)
    throw new AggregateError(result.logs, "the build failed");
  const output = result.outputs[0];
  if (output === undefined) throw new Error("the build wrote nothing");
  return { code: await output.text(), path: output.path };
}

try {
  /* ---------------------------------------------------------------- */
  step("a page that signs its calls");
  const page = await bundle(
    "page",
    [
      'import { signRequest } from "@bunnery/signatures";',
      'import { signRequests } from "@bunnery/signatures/client";',
      "export { signRequest, signRequests };",
    ].join("\n"),
  );
  show("its size", `${page.code.length} bytes`);
  check("no node: module in it", !/["']node:/.test(page.code));
  check("no verifier in it", !page.code.includes("verifyRequestSignature"));

  /* ---------------------------------------------------------------- */
  step("a page that only digests a body");
  const digestOnly = await bundle(
    "digest",
    [
      'import { contentDigest } from "@bunnery/signatures";',
      "export { contentDigest };",
    ].join("\n"),
  );
  show("its size", `${digestOnly.code.length} bytes`);
  check("under 1 KB", digestOnly.code.length < 1024, digestOnly.code.length);
  check(
    "smaller than the signer's",
    digestOnly.code.length < page.code.length,
    { digest: digestOnly.code.length, signer: page.code.length },
  );

  /* ---------------------------------------------------------------- */
  step("the bundle signs, and the server accepts it");
  const { signRequest } = (await import(
    page.path
  )) as typeof import("@bunnery/signatures");
  const keys = (await crypto.subtle.generateKey({ name: "Ed25519" }, false, [
    "sign",
    "verify",
  ])) as CryptoKeyPair;
  const signed = await signRequest(
    new Request("https://api.example.com/notes", {
      method: "POST",
      headers: { "content-type": "text/plain" },
      body: "signed in the page",
    }),
    { alg: "ed25519", key: keys.privateKey, keyId: "browser-1" },
  );
  const publicKey = createPublicKey({
    key: (await crypto.subtle.exportKey("jwk", keys.publicKey)) as JsonWebKey,
    format: "jwk",
  });
  const result = verifyRequestSignature(
    {
      method: signed.method,
      url: signed.url,
      headers: signed.headers,
      body: new Uint8Array(await signed.arrayBuffer()),
    },
    { alg: "ed25519", keys: () => publicKey },
  );
  show("the server's answer", result);
  checkEqual("accepted", result.ok, true);
} finally {
  rmSync(dir, { recursive: true, force: true });
}

summary();
