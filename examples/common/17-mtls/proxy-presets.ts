/**
 * A client certificate forwarded by the proxy that did the handshake:
 * `forwardedClientCertificate({ from, proxies })`, one format per proxy, and
 * the checks around it. `clientCertificate(req)` gives the handler a
 * certificate it may believe, or `undefined`.
 *
 * ```bash
 * bun 17-mtls/proxy-presets.ts
 * ```
 *
 * - Each preset reads its proxy's header: `rfc9440` and `cloudflare`
 *   (`Client-Cert`), `envoy` (`X-Forwarded-Client-Cert`), `aws-alb`,
 *   `gcp` and `nginx` (each with the header that says the proxy verified
 *   it), `traefik`; or `{ header, thumbprint: true }`, or
 *   `{ header, parse }` with a reader of your own.
 * - The header is believed only from a peer in `proxies`, matched against
 *   the socket's address. From any other peer every header the format
 *   reads is removed before the handler, so nothing downstream sees a
 *   forged one.
 * - A malformed value from a trusted proxy answers `400`
 *   `client-certificate-malformed`: a proxy sending garbage is a
 *   misconfiguration, and silence would hide it.
 * - `verify: { ca }` checks the certificate here too: a foreign CA's is
 *   refused with the same `400`, and `aws-alb` reads the passthrough header only with it.
 * - The certificates are made at start by `testCa()`, with `openssl`.
 */
import { Buffer } from "node:buffer";
import { X509Certificate } from "node:crypto";
import { BunHttpAdapter } from "@bunnery/common";
import {
  clientCertificate,
  forwardedClientCertificate,
} from "@bunnery/common/mtls";
import type { ForwardedClientCertificateOptions } from "@bunnery/common/mtls";
import { testCa } from "@bunnery/common/mtls/testing";
import { checkEqual, summary } from "../shared/check";
import { show, step, title } from "../shared/console";

title("Client certificates from a proxy: the presets and their checks");

const ca = testCa();
const foreign = testCa({ name: "Foreign CA" });
const client = ca.client("billing-api", {
  uris: ["spiffe://example.test/billing-api"],
});
const stranger = foreign.client("stranger");

/** The client certificate's DER, base64. */
const der = Buffer.from(new X509Certificate(client.cert).raw).toString(
  "base64",
);
/** RFC 9440's form: base64 DER between colons. */
const sfBinary = `:${der}:`;
/** The PEM, URL-encoded, as nginx, Envoy and the AWS load balancer send it. */
const urlPem = encodeURIComponent(client.cert);

const PROXY = "10.0.0.4";

/** An app behind `options`; GET /whoami answers what clientCertificate() saw. */
function behind(options: ForwardedClientCertificateOptions) {
  const app = new BunHttpAdapter(0, { logger: () => {} });
  app.use(forwardedClientCertificate(options));
  app.get("/whoami", (req, res) => {
    const cert = clientCertificate(req);
    res.json({
      thumbprint: cert?.thumbprint ?? null,
      uris: cert?.uris ?? [],
      // What a handler would see if it read the header itself.
      leftover: Object.keys(Object.fromEntries(req.request.headers)).filter(
        (name) => name.includes("cert") || name.includes("ssl"),
      ),
    });
  });
  return app;
}

/** GET /whoami from `peer` with `headers`: the status and the answer. */
async function whoami(
  app: BunHttpAdapter,
  headers: Record<string, string>,
  peer = PROXY,
) {
  const response = await app.fetch("/whoami", {
    remoteAddress: peer,
    headers,
  });
  const body = (await response.json()) as {
    thumbprint?: string | null;
    leftover?: string[];
    code?: string;
  };
  return { status: response.status, ...body };
}

step("Each proxy's format gives the same certificate");
const presets: [
  ForwardedClientCertificateOptions["from"],
  Record<string, string>,
][] = [
  ["rfc9440", { "client-cert": sfBinary }],
  ["cloudflare", { "client-cert": sfBinary }],
  [
    "envoy",
    { "x-forwarded-client-cert": `By=spiffe://proxy;Cert="${urlPem}"` },
  ],
  ["aws-alb", { "x-amzn-mtls-clientcert-leaf": urlPem }],
  ["gcp", { "client-cert": sfBinary, "x-client-cert-chain-verified": "true" }],
  ["nginx", { "x-ssl-client-cert": urlPem, "x-ssl-client-verify": "SUCCESS" }],
  ["traefik", { "x-forwarded-tls-client-cert": der }],
  [
    { header: "x-client-thumbprint", thumbprint: true },
    { "x-client-thumbprint": client.thumbprint },
  ],
  [
    {
      header: "x-my-cert",
      parse: (value) => new X509Certificate(Buffer.from(value, "base64")),
    },
    { "x-my-cert": der },
  ],
];
for (const [from, headers] of presets) {
  const name = typeof from === "string" ? from : `{ header: "${from.header}" }`;
  const seen = await whoami(behind({ from, proxies: [PROXY] }), headers);
  checkEqual(
    `${name}: the client's thumbprint`,
    seen.thumbprint,
    client.thumbprint,
  );
}

step("A preset with a verified flag needs the flag");
checkEqual(
  "nginx without SUCCESS: no certificate",
  (
    await whoami(behind({ from: "nginx", proxies: [PROXY] }), {
      "x-ssl-client-cert": urlPem,
      "x-ssl-client-verify": "FAILED:certificate has expired",
    })
  ).thumbprint,
  null,
);
checkEqual(
  "gcp without the verified header: no certificate",
  (
    await whoami(behind({ from: "gcp", proxies: [PROXY] }), {
      "client-cert": sfBinary,
    })
  ).thumbprint,
  null,
);
checkEqual(
  "nginx with its headers renamed (header, verifiedHeader)",
  (
    await whoami(
      behind({
        from: "nginx",
        proxies: [PROXY],
        header: "x-client-pem",
        verifiedHeader: "x-client-ok",
      }),
      { "x-client-pem": urlPem, "x-client-ok": "SUCCESS" },
    )
  ).thumbprint,
  client.thumbprint,
);

step("Only a listed proxy is believed; from anyone else the header is removed");
const rfc = behind({ from: "rfc9440", proxies: ["10.0.0.0/8"] });
checkEqual(
  "from 10.0.0.4, inside 10.0.0.0/8: believed",
  (await whoami(rfc, { "client-cert": sfBinary })).thumbprint,
  client.thumbprint,
);
checkEqual(
  "from an IPv4-mapped ::ffff:10.0.0.4: believed, as IPv4",
  (await whoami(rfc, { "client-cert": sfBinary }, "::ffff:10.0.0.4"))
    .thumbprint,
  client.thumbprint,
);
const forged = await whoami(rfc, { "client-cert": sfBinary }, "198.51.100.9");
show("from 198.51.100.9", forged);
checkEqual(
  "from a client directly: no certificate, and the header is gone",
  [forged.thumbprint, forged.leftover],
  [null, []],
);

step("A malformed value from a trusted proxy is a 400, not silence");
for (const [from, headers] of [
  ["rfc9440", { "client-cert": "not-structured" }],
  ["envoy", { "x-forwarded-client-cert": 'Cert="%%%"' }],
  ["traefik", { "x-forwarded-tls-client-cert": "@@@" }],
] as const) {
  const refused = await whoami(behind({ from, proxies: [PROXY] }), headers);
  checkEqual(
    `${from}: 400 client-certificate-malformed`,
    [refused.status, refused.code],
    [400, "client-certificate-malformed"],
  );
}
const throwing = await whoami(
  behind({
    from: {
      header: "x-my-cert",
      parse: () => {
        throw new Error("unreadable");
      },
    },
    proxies: [PROXY],
  }),
  { "x-my-cert": "anything" },
);
checkEqual("a parse function that throws: 400", throwing.status, 400);

step("verify: { ca } — the certificate is checked here as well");
const strangerDer = `:${Buffer.from(new X509Certificate(stranger.cert).raw).toString("base64")}:`;
const verifying = behind({
  from: "rfc9440",
  proxies: [PROXY],
  verify: { ca: ca.cert },
});
checkEqual(
  "our CA's client: believed",
  (await whoami(verifying, { "client-cert": sfBinary })).thumbprint,
  client.thumbprint,
);
const refusedForeign = await whoami(verifying, { "client-cert": strangerDer });
show("a foreign CA's client, forwarded", refusedForeign);
checkEqual(
  "a foreign CA's client, forwarded by the proxy: 400, as a value that does not verify",
  [refusedForeign.status, refusedForeign.code],
  [400, "client-certificate-malformed"],
);
checkEqual(
  "without verify, the proxy's word is taken for it",
  (
    await whoami(behind({ from: "rfc9440", proxies: [PROXY] }), {
      "client-cert": strangerDer,
    })
  ).thumbprint,
  stranger.thumbprint,
);
const alb = behind({
  from: "aws-alb",
  proxies: [PROXY],
  verify: { ca: ca.cert },
});
checkEqual(
  "aws-alb with verify reads the passthrough header's chain",
  (await whoami(alb, { "x-amzn-mtls-clientcert": urlPem })).thumbprint,
  client.thumbprint,
);
checkEqual(
  "aws-alb without verify ignores it",
  (
    await whoami(behind({ from: "aws-alb", proxies: [PROXY] }), {
      "x-amzn-mtls-clientcert": urlPem,
    })
  ).thumbprint,
  null,
);

ca.cleanup();
foreign.cleanup();
summary();
