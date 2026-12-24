# mTLS: client certificates in, client certificates out

**Status: researched 2026-12-23; every proposal accepted by the user on
2026-12-24 (§10); built, and landing as one pull request per part.** Its
probes and their outputs are in [`evidence/`](evidence/README.md).

**Sub-plans:**

- [`partner-verification.md`](partner-verification.md): verifying partners
  and clients as a built-in middleware (four settings per client, a fixed
  order of checks, overlap rotation, a trusted-proxy list, a production
  floor). Plan only; its open questions are the user's.

**Marks**, as the repository's plans use them:

- **[M]** measured here, by a probe in [`evidence/`](evidence/README.md) (output pasted).
- **[V]** verified in a document or in source (link or path given).
- **[R]** reported by a production integration's experience: an application
  that verifies partners' client certificates on Bun 1.5.0 canary with
  NestJS on @bunnery/nest. Nothing from it is measured here unless also
  marked [M].
- **[U]** untested.

Bun under test: `1.5.0+9749a871a`, Linux x86_64. Every probe binds port 0,
runs in a few seconds and stops its own servers.

---

## 1. Summary

mTLS has two halves.

- **The server's half:** require a client certificate, verify it, and know
  **who** it was.
- **The client's half:** present a certificate on outbound calls, and trust a
  private CA without dropping the public ones.

On Bun the client's half works today with `fetch(url, { tls: { cert, key, ca } })`
[M]. The server's half is split in two:

- `Bun.serve` **verifies** the client certificate at the handshake
  (`requestCert`, `rejectUnauthorized`, `ca`, and `crl`, which works though
  Bun's types do not declare it) [M].
- But a `Bun.serve` handler **cannot see which certificate it was**: there is
  no accessor on the request or the server [M], and Bun declined to add one
  (oven-sh/bun#14097, closed 2026-12-05, pointing at `node:https` instead) [V].
- `node:https` in Bun does expose it: `req.socket.getPeerCertificate()` gives
  the subject, the SANs, `fingerprint256` and the raw DER [M].

So on `Bun.serve`, "mTLS" means *some* certificate from the trusted CA, not
an identity.

The plan builds one boundary that every mode shares: **a verified client
certificate identity, or nothing**. Three sources feed it, in this order of
importance:

1. **Behind a proxy or gateway** (the common production shape, and the only
   one on a PaaS). The proxy terminates mTLS and forwards the certificate or
   its thumbprint in a header. bunnery believes that header **only from a
   trusted proxy's socket address**, using the trust-proxy matcher it already
   has. A production integration runs exactly this [R].
2. **Direct, verify-only, on `Bun.serve`.** Bun refuses unauthorised clients
   at the handshake, and the request is marked "verified by the listener's
   CA, identity unknown". This is enough when the CA itself is the identity:
   one private CA per calling system.
3. **Direct, with identity**, through a `node:https` front that verifies the
   certificate and hands each request to the router's socket-free `fetch()`
   with the identity attached. It works [M] but has costs: no WebSockets, and
   an unmeasured speed against `Bun.serve`. It ships as an opt-in until Bun
   gives `Bun.serve` an accessor.

Around that boundary:

- **Configuration checks** that refuse the combinations that verify nothing.
  `requestCert: true` with `rejectUnauthorized: false` admits a client with no
  certificate [M].
- **Thumbprint helpers** that normalise hex, colon-hex, base64 and base64url
  into one form [R].
- **Outbound helpers** that add a private CA to the system roots instead of
  replacing them [M].
- **@bunnery/security's service identity** taking a certificate thumbprint as
  a verifier.
- Optionally, an **RFC 8705 token-binding check** [R].
- A **dev CLI** that makes a local CA and certificates.

---

## 2. What exists today

### 2.1 In the repository

| What | Where | Note |
|---|---|---|
| Trust-proxy foundation (Express 5's `trust proxy`, ported) | `packages/common/lib/trustProxy.ts` (`TrustProxyOption`, `compileTrustProxy`, `behindCloudflare`, …) | The matcher a forwarded-certificate header needs. Hop 0 is the socket peer. |
| `Bun.serve` options passthrough | `packages/common/lib/BunHttpAdapter.ts:525` (`server` option), `:2246` (`setListenOptions` merges them) | `tls` already reaches `Bun.serve` untouched; nothing checks it. |
| Socket-free pipeline with a named peer | `packages/common/lib/BunRouter.ts:725` (`FetchInit.remoteAddress`), `:9218` (`fetch`) | What a `node:https` front would call. |
| Service identity (token verifiers, SHA-256 stored) | `packages/security/lib/policy/types.ts:155-188` (`ServiceIdentity`, `ServiceIdentityPolicy`), `packages/security/lib/engine/identity.ts` (`verifyToken`, constant time) | The natural place for a certificate verifier. |
| Agent HTTP hook | `packages/security/lib/agent/connect.ts:214` (`fetch?:`) | An app can wrap `fetch` with `tls` today; there is no first-class option. |
| Control-plane mTLS design | `docs/plans/bun-security/control-plane.md` §7.1 item 2; `README.md` D18 and `:1662` ("mTLS is a later follow-up") | The certificate fingerprint bound to the agent key, in addition to signed requests. |
| Remote transports' TLS design | `docs/plans/worker-runtimes/remote-transports.md:1478` and `:1765-1771` (`cert`/`key`/`ca`/`serverName` on the executor's options) | mTLS over `Bun.listen` measured there. |
| Earlier TLS evidence | `docs/plans/worker-runtimes/evidence/remote-transports/bun-transports.md` §4.9 and §4.10; `spikes/tls.ts` | `Bun.listen`'s socket has `getPeerCertificate()`, and a client without a certificate completes its side, then is closed: TLS 1.3 post-handshake rejection. |

Nothing in `packages/*/lib` reads a client certificate, a forwarded
certificate header, or `x-forwarded-client-cert` (grep, 2026-12-23).

### 2.2 In Bun 1.5.0 (probes)

Certificates for the probes: a P-256 test CA; a server certificate for
`localhost`/`127.0.0.1`; two client certificates (`billing-api` with a SPIFFE
URI SAN, `orders-api`); one from an untrusted CA (`rogue`); one with only
`serverAuth`; a CRL revoking `billing-api`. The commands are at the end of
this file (§13).

**Probe 01: `Bun.serve` with client certificates** ([`evidence/01-serve-mtls.ts`](evidence/01-serve-mtls.ts)) [M]:

```
Server methods: address,closeIdleConnections,development,fetch,hostname,id,pendingRequests,pendingWebSockets,port,protocol,publish,ref,reload,requestIP,stop,subscriberCount,timeout,unref,upgrade,url
== A requestCert:true rejectUnauthorized:true ca:[ca]
  with trusted client cert: status=200 body=ok handlerSaw={"requestIP":{"address":"127.0.0.1","family":"IPv4","port":60114},"serverHasPeerCert":"undefined","serverHasPeerCertificate":"undefined","reqKeysWithTlsOrCert":[],"headerCert":null}
  no client cert: fetch threw EPROTO EPROTO: The TLS handshake failed. Does the server speak TLS on this port?
  cert from untrusted CA: fetch threw ECONNRESET ...
  serverAuth-only cert (wrong EKU): fetch threw ECONNRESET ...
== B requestCert:true rejectUnauthorized:false ca:[ca]
  with trusted client cert: status=200 ...
  no client cert: status=200 ...
  cert from untrusted CA: status=200 ...
  serverAuth-only cert (wrong EKU): status=200 ...
== C requestCert:true, no ca (Mozilla roots)
  with trusted client cert: fetch threw ECONNRESET ...
  no client cert: fetch threw EPROTO ...
  ...
== D ca only, requestCert unset
  (every client: status=200)
```

What it shows:

- **A** enforces: no certificate, a foreign CA and a wrong EKU are refused at
  the handshake, before any handler runs.
- **B** verifies nothing **and tells the handler nothing**, so it cannot be
  told apart from an anonymous client.
- **C** trusts the public roots: our private client certificate is refused.
  A client certificate from any publicly trusted CA would presumably pass
  [U].
- **D** never asks for a certificate.
- In every case the handler has no way to know which certificate was used.

**Probe 02: `node:https`** ([`evidence/02-node-https-mtls.ts`](evidence/02-node-https-mtls.ts)) [M]:

```
== node:https requestCert:true rejectUnauthorized:true
  trusted client cert: 200 {"authorized":true,"authorizationError":"null","subject":{"CN":"billing-api","O":"Probe"},"subjectaltname":"URI:spiffe://example.test/ns/prod/sa/billing-api, DNS:billing.internal","fingerprint256":"08:2E:B4:...:A5:DB","serialNumber":"400B10...07C5","hasRaw":true,"protocol":"TLSv1.3"}
  no client cert: threw EPROTO ...
  untrusted CA cert: threw ECONNRESET ...
== node:https requestCert:true rejectUnauthorized:false
  trusted client cert: 200 {"authorized":true,...}
  no client cert: 200 {"authorized":false,"authorizationError":"UNABLE_TO_GET_ISSUER_CERT",...}
  untrusted CA cert: 200 {"authorized":false,"authorizationError":"UNABLE_TO_VERIFY_LEAF_SIGNATURE","subject":{"CN":"rogue",...}}
```

`node:https` is the one Bun server that tells the handler who the client
was. It also reports `authorized` and `authorizationError`, so a soft mode is
possible: ask for a certificate, and let the route decide. That uses the fix
for oven-sh/bun#16834 / #37251 (`req.socket` was a plain `Socket`, closed
2026-08-13) [V], so it needs a Bun that has the fix. The users' floor is 1.4.2;
whether 1.4.2 has it is [U] (§10, Q8).

**Probe 03/07: rotation with `server.reload()`** ([`evidence/03-reload-crl.ts`](evidence/03-reload-crl.ts), [`evidence/07-reload-crl.ts`](evidence/07-reload-crl.ts)) [M]:

```
== reload
  before reload, client(ca) : threw ECONNRESET
  before reload, rogue(ca2) : 200 v1
  reload({ tls }) did not throw
  after reload, client(ca)  : threw ECONNRESET
  after reload, rogue(ca2)  : 200 v2
---
before reload, revoked client: 200 v1
after reload({ tls: { crl } }), revoked client: 200 v2
after reload, unrevoked client2: 200 v2
```

`reload()` swaps the handler and silently keeps the old TLS settings: the
certificate, the CA and the CRL. Bun's docs say only `fetch`, `error`,
`routes` and `websocket` reload. oven-sh/bun#43815 (open, filed on 1.4.2)
reports that the call is silent and that there is no in-process way to
rotate. I added the 1.5.0 reproduction and the CRL case there:
https://github.com/oven-sh/bun/issues/43815#issuecomment-7990962381.

**Rotating a certificate, a CA or a CRL on `Bun.serve` therefore needs a new
listener.** The 1.4.2 report measured that cost; I did not.

**Probe 04: revocation with `crl`** ([`evidence/04-crl-control.ts`](evidence/04-crl-control.ts)) [M], with
its negative control:

```
== Bun.serve crl=false
  revoked   (client) : 200
  unrevoked (client2): 200
== Bun.serve crl=true
  revoked   (client) : threw ECONNRESET
  unrevoked (client2): 200
== node:https crl=false / crl=true: the same
```

`crl` works on both servers, though `bun-types` 1.4.3's `TLSOptions` does not
declare it (`node_modules/bun-types/bun.d.ts:4753-4800`), so it is passed
untyped. A CRL is fixed at listen time (above).

**OCSP:**

- Server-side OCSP checking of client certificates: Bun exposes no option
  [U, not found in `bun-types`].
- OCSP stapling of the server's own certificate: not looked into [U].

Revocation is therefore:

- a CRL at listen time, plus a new listener when it changes; or
- the thumbprint registry (§4.4), where deleting a thumbprint revokes it on
  the next request. The integration uses that [R].

**Probe 05: the fetch connection pool and X.509 parsing** ([`evidence/05-fetch-pool-and-x509.ts`](evidence/05-fetch-pool-and-x509.ts)) [M]:

```
== (a) fetch pool with two client certs, keepalive on
  asked as client  -> server saw billing-api port=43232
  asked as client2 -> server saw orders-api port=43234
  asked as client  -> server saw billing-api port=43232
  asked as client2 -> server saw orders-api port=43234
== (b) X509Certificate on a forwarded PEM
{ subject: "CN=billing-api\nO=Probe", subjectAltName: "URI:spiffe://example.test/ns/prod/sa/billing-api, DNS:billing.internal",
  fingerprint256: "08:2E:...:A5:DB", serialNumber: "400B...07C5", validFrom: "...", validTo: "...",
  keyUsage: [ "1.3.6.1.5.5.7.3.2" ], checkIssued_ca: true, verify_caKey: true,
  checkIssued_other: false, verify_otherKey: false, rogueVerifiedByCa: false }
  xfcc Hash matches parsed cert: true
  ~34.5 µs per parse+fingerprint (2000 iterations, rough)
```

- Bun's fetch pool keys connections by the TLS options. A request with
  certificate B never rides a connection opened with certificate A, so one
  process can hold several outbound identities safely.
- `node:crypto`'s `X509Certificate` covers what proxy mode needs: subject,
  SANs, thumbprint, validity, issuer check and signature check.
- Parsing costs tens of microseconds, so a forwarded certificate should be
  parsed once per distinct header value (a bounded map), not once per
  request (§9).

**Probe 06: outbound trust, replace or add** ([`evidence/06-fetch-ca-replace-or-add.ts`](evidence/06-fetch-ca-replace-or-add.ts), against a public site) [M]:

```
tls.rootCertificates: 118 entries
  no tls option                     : 200
  tls.ca = [our CA] only            : threw UNABLE_TO_GET_ISSUER_CERT_LOCALLY unable to get local issuer certificate
  tls.ca = our CA string            : threw UNABLE_TO_GET_ISSUER_CERT_LOCALLY unable to get local issuer certificate
  tls.ca = [...rootCertificates, CA]: 200
```

A bare `ca` **replaces** the trusted roots. Adding a private CA means passing
`[...tls.rootCertificates, extra]`. The integration does exactly that, on
purpose [R]; this settles the "replace or add?" question it left open.

**Probe 10: small capability checks** ([`evidence/10-misc.ts`](evidence/10-misc.ts)) [M]:

```
https.Server#setSecureContext: function
tls.Server#setSecureContext: function
Uint8Array.fromBase64: function  fromHex: function  toBase64: function
x5t#S256 of probe client cert: CC60__qPq8xqEm_2DIxw7bpyjcgphI3r7K3_DlM8pds
Bun.randomUUIDv7: function 01a2a2b5-edee-7408-9a7b-713fadc48ff9
```

**Probe 11: `setSecureContext()` on `node:https`** ([`evidence/11-setsecurecontext.ts`](evidence/11-setsecurecontext.ts)) [M]:

```
before: client(ca) threw ECONNRESET  rogue(ca2) 200
after setSecureContext({ ca: ca }): client(ca) 200  rogue(ca2) threw ECONNRESET
```

Unlike `Bun.serve`'s `reload()`, the `node:https` front can rotate its own
certificate and the trusted client CA in place. CRL rotation through it was
not tried [U].

**Probe 09: a `node:https` front over `router.fetch()`** ([`evidence/09-node-https-front.ts`](evidence/09-node-https-front.ts)) [M]:

```
200 {"viaWeakMap":null,"viaHeader":"08:2E:B4:...:A5:DB","ip":"127.0.0.1","body":{"hello":"world"}}
```

- The front verifies the certificate, strips a client-supplied copy of the
  identity header, sets its own, and calls `router.fetch(request, { remoteAddress })`.
- The handler saw the real thumbprint, not the spoofed value the client sent,
  plus the peer address and the parsed body.
- A `WeakMap` keyed by the `Request` did **not** reach the handler
  (`req.webRequest()` is another object). So without a header the identity
  needs a seam in @bunnery/common (§4.3).

### 2.3 Other Bun issues worth knowing

- **oven-sh/bun#37196** (open): a per-`serverName` `requestCert` is skipped
  when the client sends no SNI, and the `Host` header then reaches the
  protected virtual host. **Never** rely on a per-SNI client-certificate
  policy on `Bun.serve`; put mTLS on the whole listener [V].
- **oven-sh/bun#43846** (closed): a per-`serverName` entry was dropped when
  its hostname was already taken [V].
- **oven-sh/bun#40308** (closed): `checkServerIdentity` on fetch disables
  keep-alive pooling. A pinning helper should prefer `ca` with `serverName`
  over `checkServerIdentity` on hot paths [V].
- **HTTP/3 fetch** does not accept a per-request `tls.ca`. Client
  certificates over h3 were never tried
  (`bun-transports.md` §6.9) [V from earlier evidence; U for certs].

---

## 3. Research: how others do it

### 3.1 Proxies and gateways that forward the client certificate [V]

| Source | Header(s) | Encoding | Sets only when verified? |
|---|---|---|---|
| **RFC 9440** (standard) | `Client-Cert`, `Client-Cert-Chain` | Structured Field Byte Sequence: base64 DER between colons (`:MIIB…:`); the chain is a list, without the leaf | Yes: the proxy validates first, and must strip incoming copies. Producing and consuming must be opt-in. Responses that depend on the certificate need `Vary: Client-Cert` or no caching. https://www.rfc-editor.org/rfc/rfc9440.html |
| **Envoy** | `x-forwarded-client-cert` (XFCC) | `By=…;Hash=<hex sha256>;Cert="<url-encoded PEM>";Chain=…;Subject="…";URI=…;DNS=…`; elements comma-separated, values quoted when they contain `,;=`, `\"` escaped; or a JSON format | Removed unless `forward_client_cert_details` is set; `SANITIZE_SET` is the mode to use. https://www.envoyproxy.io/docs/envoy/latest/configuration/http/http_conn_man/headers#x-forwarded-client-cert |
| **AWS ALB** | verify mode: `X-Amzn-Mtls-Clientcert-Leaf` (URL-encoded PEM), `-Serial-Number` (hex), `-Issuer`, `-Subject` (RFC 2253), `-Validity`; passthrough: `X-Amzn-Mtls-Clientcert` (whole chain, unverified) | URL-encoded PEM, `+=/` kept | Verify mode only. Passthrough sends the chain **unverified**, so the app must verify. https://docs.aws.amazon.com/elasticloadbalancing/latest/application/mutual-authentication.html |
| **Google Cloud LB** | custom headers from variables: `{client_cert_present}`, `{client_cert_chain_verified}`, `{client_cert_sha256_fingerprint}` (**base64**, not hex), `{client_cert_spiffe_id}`, `{client_cert_leaf}` (RFC 9440 form), … | per variable | The app must check `chain_verified`. Configured headers overwrite client-sent ones of the same name. https://docs.cloud.google.com/load-balancing/docs/https/custom-headers |
| **Cloudflare** | legacy: `Cf-Client-Cert-Der-Base64`, `Cf-Client-Cert-Sha256`; recommended: RFC 9440 headers set by a transform rule "only when verified and not revoked" | base64 DER / hex sha256 | Cloudflare's own pages disagree on whether the legacy headers come on every request or only the first of a connection, so do not rely on them [V, conflict noted]. https://developers.cloudflare.com/ssl/client-certificates/forward-a-client-certificate/ |
| **nginx** | whatever the config sets: `$ssl_client_escaped_cert` (URL-encoded PEM), `$ssl_client_verify` (`SUCCESS`/`FAILED:…`/`NONE`), `$ssl_client_fingerprint` (**SHA-1**) | per variable | The app must check `verify`, and should not use the SHA-1 fingerprint as an identity. https://nginx.org/en/docs/http/ngx_http_ssl_module.html#variables |
| **Traefik** | `X-Forwarded-Tls-Client-Cert` (base64 DER, no PEM armour, comma-separated chain), `X-Forwarded-Tls-Client-Cert-Info` | | `passTLSClientCert` middleware. https://doc.traefik.io/traefik/middlewares/http/passtlsclientcert/ [V by name; format details from memory, re-check before implementing] |

Four thumbprint encodings turn up: hex, colon-hex, base64 and base64url. The
integration saw all of them [R], and the table confirms it: Envoy hex,
GCP base64, RFC 8705 base64url. One normaliser is needed.

### 3.2 Identity

The usual identity fields are:

- the leaf certificate's **SHA-256 thumbprint**, which pins one certificate;
- the **URI SAN**, such as a SPIFFE ID (`spiffe://trust-domain/…`), which
  names a workload across renewals;
- the **subject CN**, the legacy choice.

The integration stores thumbprints, not certificates [R]:

- the SHA-256 of the DER, as unpadded base64url, 43 characters;
- the same value RFC 8705's `cnf.x5t#S256` uses.

Rotation registers the new thumbprint beside the old one before the switch,
and retires the old one after [R].

SPIFFE IDs survive renewal, so nothing has to be registered again, but they
need a CA that only issues the right names. Both have their place, so the plan
supports matching either (§4.4).

### 3.3 Token binding (RFC 8705)

OAuth 2.0 mutual-TLS client authentication and certificate-bound access tokens
(https://www.rfc-editor.org/rfc/rfc8705):

- a token issued over mTLS carries `cnf: { "x5t#S256": <base64url SHA-256 of the DER> }`;
- the resource server compares it with the connection's certificate;
- on a mismatch it answers 401.

The integration does this per call [R]. It is the one check that stops a
stolen bearer token from being used without the private key.

### 3.4 What a production integration learned [R]

The points below are reported, not measured here. The parts this plan tested
are marked.

- **Mode:** in production Bun does not terminate mTLS. A gateway does the
  handshake and forwards the verified certificate's SHA-256 thumbprint in a
  header. Direct `Bun.serve` mTLS was planned there and never tested; probes
  01 and 02 settle it here [M]: no identity on `Bun.serve`, full identity on
  `node:https`.
- **Trusting the header:**
  - only when the real socket peer is in a trusted-proxy list;
  - never via `X-Forwarded-For`;
  - `::ffff:`-mapped IPv4 normalised;
  - the value checked against `/^[A-Za-z0-9_-]{43}$/`;
  - from anyone else, the header ignored.
- **Docker:** to the container, the gateway appears as the Docker bridge
  network's gateway address, not loopback. The fix is a fixed subnet and
  trusting that address.
- **The gateway must overwrite, not append to,** both the certificate header
  and `X-Forwarded-For`.
- **Missing intermediate:** a server sent its leaf without the intermediate.
  Browsers coped, but curl and server-to-server clients failed with "unable
  to get local issuer certificate (20)" / "unable to verify the first
  certificate (21)".
  - The fix is to serve the full chain.
  - A client-side extra CA can add a missing intermediate.
  - Diagnose with `openssl s_client -showcerts` and the AIA "CA Issuers" URL.
- **Extra CA PEMs** are validated with `X509Certificate` before saving.
- **An "off" mode** exists for development and tests only, with a start-up
  guard refusing it in production.
- **Revocation** is deleting the thumbprint, effective on the next call.
  Lookups are cached for 30 s, with cache-tag invalidation across instances.
- **Rotation** runs as in §3.2. Bound tokens then fail on their next use, and
  the partner fetches new ones.
- **Certificates** last 12 months or less. There is no hot reload of the
  server's own certificates and no expiry monitoring yet.
- **mTLS protects one hop.** Webhooks and queued messages also carry RFC 9421
  HTTP Message Signatures with `Content-Digest`.
- **Tests:**
  - Integration tests run the real pipeline in gateway mode, with fake
    thumbprints in the header and the test client as the trusted proxy.
  - Covered: no or unregistered certificate → 401; a token used with another
    certificate → refused; a spoofed header from an untrusted address →
    refused.
  - A throwaway test CA with real handshakes was planned, not done. This
    plan's probes are that.
- **Design advice** (untested there): build around a "verified thumbprint or
  nothing" boundary shared by gateway and direct modes; a fetch helper that
  appends CAs to the roots with optional `{ cert, key }`; an RFC 8705 helper;
  reuse the trust-proxy foundation. This plan follows all four.

### 3.5 Prior art in other frameworks [V]

- **Node:** `req.socket.getPeerCertificate()` plus `authorized`. This is what
  `node:https` in Bun gives [M].
- **Fastify, Express:** nothing built in; they read the Node socket.
- **Go:** `r.TLS.PeerCertificates` and `VerifiedChains`.
- **ASP.NET Core:** `AddCertificateForwarding` reads a configured header
  (default `X-ARR-ClientCert`) and parses it into the same object as a direct
  connection, which is the "one boundary" design.
  https://learn.microsoft.com/aspnet/core/security/authentication/certauth
- **mkcert:** the dev-CA ergonomics to copy. One command makes a local CA and
  installs it; another issues leaf certificates. https://github.com/FiloSottile/mkcert

---

## 4. Proposed design

Every public name below is a proposal; §10 lists them as questions.

### 4.1 The listener: `mtls()` options that cannot verify nothing

A builder in @bunnery/common that returns `Bun.serve`'s `tls` object, checked:

```ts
import { mtls } from "@bunnery/common/mtls";

const adapter = new BunHttpAdapter(0, {
  server: {
    tls: mtls({
      cert: Bun.file("server-fullchain.pem"),
      key: Bun.file("server.key"),
      clientCa: Bun.file("clients-ca.pem"),   // required: the CA (or CAs) client certificates must chain to
      crl: Bun.file("clients.crl"),           // optional
    }),
  },
});
```

It returns `{ cert, key, ca: clientCa, requestCert: true, rejectUnauthorized: true, crl? }`
and refuses, with @bunnery/common's `ConfigError`:

- no `clientCa`, which would mean the public roots (probe 01 C);
- an attempt to set `rejectUnauthorized: false` (probe 01 B). A soft mode is
  only possible on the `node:https` front, §4.3;
- an array of per-`serverName` entries with client-certificate policy
  (oven-sh/bun#37196).

It warns, once, at setup:

- when `cert` holds a single certificate whose issuer is not itself, which is
  the missing-intermediate pitfall [R]. Checked with `X509Certificate` on the
  PEM blocks;
- when a client CA expires within 30 days.

The same check is exported as `checkMtlsTls(tls)`, and is reused wherever a
`tls` object claims client certificates.

Requests on such a listener are marked "verified by the listener"
(`source: "listener"`, thumbprint unknown, §4.2). This needs the adapter to
know its listener asked for certificates, which it reads from its own
`server.tls` at `listen()`, once.

### 4.2 The boundary: one verified identity, or nothing

```ts
/** A client certificate the app may believe: verified by this process, or by a trusted proxy. */
export interface ClientCertificate {
  /** Who verified it. */
  readonly source: "listener" | "front" | "proxy";
  /** SHA-256 of the DER, base64url, unpadded (43 characters), as RFC 8705's x5t#S256. Undefined when the listener verified it but could not say which (Bun.serve). */
  readonly thumbprint: string | undefined;
  /** The parsed leaf, when the certificate itself is known (the front, or a proxy that forwards it). */
  readonly certificate: X509Certificate | undefined;
  /** URI SANs (SPIFFE IDs among them), DNS SANs and the subject, read from `certificate` once. */
  readonly uris: readonly string[];
  readonly dnsNames: readonly string[];
  readonly subject: string | undefined;
}
```

Read through a function rather than a new `BunRequest` member. That keeps
@bunnery/common's request type unchanged and the code in one subpath:

```ts
import { clientCertificate } from "@bunnery/common/mtls";
const cert = clientCertificate(req);   // ClientCertificate | undefined
```

Alternatives: `req.clientCertificate`, a getter on `BunRequest` (Q2). With a
function, a request not covered by a source answers `undefined`, never an
unverified value.

### 4.3 The three sources

**(a) Proxy mode: `forwardedClientCertificate()`**, a middleware in
@bunnery/common:

```ts
import { forwardedClientCertificate } from "@bunnery/common/mtls";

app.use(forwardedClientCertificate({
  from: "rfc9440",                       // or "envoy", "aws-alb", "gcp", "cloudflare", "nginx", "traefik", or { header, parse }
  proxies: ["10.0.0.0/8", "172.18.0.1"], // the proxies allowed to set it: matched against the SOCKET PEER only
  // gcp/nginx only: the header that says the proxy verified the chain
  // verifiedHeader: "x-client-cert-verified",
}));
```

- **`proxies`** is compiled once with `compileTrustProxy`, but matched
  against **hop 0, the socket peer, only**: never an `X-Forwarded-For` entry
  [R].
  - The socket address is normalised first, so `::ffff:10.0.0.4` matches
    `10.0.0.4` [R].
  - It does not default to the adapter's `trustProxy`. Trusting a proxy for
    the client's address and trusting it to vouch for a certificate are two
    decisions (Q3).
- **From anyone else**, the header is **deleted from the request** before
  any later middleware or handler sees it, not just ignored. This is RFC
  9440's "strip", done at the origin too, so nothing downstream can read a
  forged value by accident.
- **Each preset reads its proxy's format** (§3.1):
  - `rfc9440`: the SF byte sequence, through `Uint8Array.fromBase64`, then
    `X509Certificate`.
  - `envoy`: the XFCC element the nearest proxy added; its `Hash` checked
    against the parsed `Cert` when both are present.
  - `aws-alb`: `X-Amzn-Mtls-Clientcert-Leaf`, verify mode. Passthrough's
    chain is **refused** unless `verify: { ca }` is given, in which case it is
    verified here with `X509Certificate.verify`.
  - `gcp`: the certificate header, plus the verified header, which must read
    `true`.
  - `nginx`: `$ssl_client_escaped_cert`, plus `$ssl_client_verify`, which
    must be `SUCCESS`. Its SHA-1 fingerprint is never used.
  - `cloudflare`: RFC 9440, via the transform rule, recommended; the legacy
    `Cf-` headers accepted only on request.
- **Thumbprint-only proxies** (a header carrying just the SHA-256, as the
  integration runs it [R]) take `from: { header, thumbprint: true }`. The
  value is normalised (§4.5) and must then match `/^[A-Za-z0-9_-]{43}$/`.
- **A malformed header** from a trusted proxy is a 400 problem+json
  (`client-certificate-malformed`), not a pass-through. A trusted proxy
  sending garbage is a misconfiguration, and silence would hide it (Q4).
- **No header** from a trusted proxy means no certificate (`undefined`). The
  route decides with §4.4's guard.

**(b) Direct, verify-only:** §4.1's listener. `clientCertificate(req)` is
`{ source: "listener", thumbprint: undefined, … }`.

- Enough when the CA itself is the identity, for example one private CA for
  the control plane's agents.
- `requireClientCertificate({ thumbprints })` (§4.4) refuses such a request,
  because it cannot match a thumbprint: no silent pass.

**(c) Direct, with identity: `serveMtls()`**, a `node:https` front. Opt-in,
with its limits documented:

```ts
import { serveMtls } from "@bunnery/common/mtls";

const server = await serveMtls(adapter, {
  port: 8443,
  tls: { cert, key, clientCa, crl },     // checked like mtls()
  mode: "require",                       // or "request": ask, let routes decide (node:https rejectUnauthorized:false + authorized)
});
```

- It verifies the certificate, then hands each request to `adapter.fetch()`
  with the peer address and the certificate.
- That needs a **new `FetchInit` member** in @bunnery/common
  (`clientCertificate?: X509Certificate | Uint8Array`, beside
  `remoteAddress`). Probe 09 shows a `WeakMap` keyed by the `Request` does not
  survive.
- A header is the fallback that works without a seam (probe 09), but it
  needs a per-process secret so it cannot be forged through another route
  (Q5).
- **Limits:**
  - no WebSockets: `fetch()` is socket-free and an upgrade cannot succeed;
  - no HTTP/2;
  - request and response bodies cross the `IncomingMessage` → `Request` and
    `Response` → `ServerResponse` boundary, streamed rather than buffered
    (the probe buffered; the real front pipes);
  - its speed against `Bun.serve` is **unmeasured**, and measuring it is a
    speed comparison, which needs the maintainer's yes (Q6).
- **Rotation in place works here**, where it cannot on `Bun.serve`:
  `server.setSecureContext()` on a `node:https` server in Bun swapped the
  trusted client CA without a restart. The old CA's client was refused and
  the new one's admitted (probe 11) [M]. So `serveMtls()` can offer
  `reload(tls)` honestly.
- It is retired when `Bun.serve` gets an accessor (oven-sh/bun#14097 asks
  for a concrete use case, Q9).

### 4.4 Authorising by certificate

```ts
import { requireClientCertificate } from "@bunnery/common/mtls";

router.post("/partner/orders",
  requireClientCertificate({
    // any of: thumbprints (rotation = two entries), URI SANs (SPIFFE IDs), or a function
    thumbprints: () => registry.current(),   // sync Set, or async with the app's own cache
    uris: ["spiffe://example.test/ns/prod/sa/billing-api"],
  }),
  handler);
```

- No certificate, or one that matches nothing: **401** problem+json, with a
  `code` the client acts on (`client-certificate-required`,
  `client-certificate-unknown`).
- A listener-verified request without a thumbprint fails a `thumbprints`
  match, as above.
- Thumbprint lookups are Set lookups. A thumbprint is not a secret, so no
  constant-time compare is needed.

**@bunnery/security:** `ServiceIdentity` gains a certificate verifier beside
its token verifiers, so a sibling service can be recognised by its
certificate. It is exempt from lists and bans as today
(`policy/types.ts:155`):

```ts
{ id: "billing-api", certificate: ["x5t#S256:CC60__qPq8xqEm_2DIxw7bpyjcgphI3r7K3_DlM8pds"], exempt: ["lists"] }
```

`engine/identity.ts` reads `clientCertificate(req)` once per request when the
policy has a certificate verifier; otherwise it reads nothing. Its name, and
whether a certificate alone or certificate plus token is the default, is Q10.

**The control plane** (`control-plane.md` §7.1, item 2) binds an agent key to
a certificate thumbprint: an agent's signed request must also arrive with the
registered certificate.

**RFC 8705 token binding**, as a helper, not a policy:

```ts
import { certificateBound } from "@bunnery/common/mtls";
if (!certificateBound(claims.cnf, clientCertificate(req))) return res.status(401)…
```

Whether it lives in @bunnery/common, @bunnery/auth (better-auth's JWT or OAuth
plugins) or both is Q11. better-auth's support for issuing
certificate-bound tokens is [U].

### 4.5 Thumbprints, one format

```ts
normalizeThumbprint("08:2E:B4:…:A5:DB")    // → "CC60__qPq8xqEm_2DIxw7bpyjcgphI3r7K3_DlM8pds" (43-char base64url, probe 10); also takes hex, base64, base64url, and "sha256:"/"x5t#S256:" prefixes
thumbprintOf(certificate | pemOrDer)      // the SHA-256 of the DER, base64url
```

- 64 hex digits (with or without colons) or 43/44 base64(url) characters;
  anything else throws.
- Uses `Uint8Array.fromHex` / `fromBase64` / `toBase64({ alphabet: "base64url", omitPadding: true })`,
  which are native, rather than hand-written code. They are present on 1.5.0
  (probe 10) [M]; on the users' floor, 1.4.2, they are [U].

### 4.6 Outbound: presenting a certificate, trusting a private CA

- **`withRoots(extraPem)`** returns `[...tls.rootCertificates, ...extra]`, so
  a private CA is **added** to the public roots (probe 06). Each PEM is
  validated with `X509Certificate` first [R], and the copy of the roots is
  made once, not per call (§9).
- **@bunnery/client** passes a `tls` object to `fetch`: a client option and
  a per-route option.
  - Bun-only, typed as Bun's `fetch` `tls`. The client stays browser-safe: it
    forwards the object and imports nothing, and in a browser the option is
    refused at `createClient()`.
  - Today the client takes a `fetch?: (request: Request) => Promise<Response>`
    option (`packages/client/lib/types.ts:1066`), so an app can already write
    `fetch: (r) => fetch(r, { tls })` [V]. The named option makes that one
    line, typed, and per route.
- **@bunnery/security's agent** (`connect.ts`): a `tls` option beside
  `fetch`, for the control-plane hop.
- **@bunnery/jobs' remote executor:** the `cert`/`key`/`ca`/`serverName`
  already specified in `remote-transports.md:1765-1771`, on the same
  `withRoots` helper.
- **One process, several identities** is safe: Bun pools connections per TLS
  options (probe 05a).

### 4.7 Rotation of the server's own certificate

`Bun.serve` cannot rotate in place (probe 03, oven-sh/bun#43815). Offer
`rotateListener(adapter, newTls)`:

- start a second listener on the same port with `reusePort`;
- stop the old one gracefully;
- linux only. `reusePort` is ignored on macOS (Bun docs) [V], where it means
  a brief gap.

Whether this is worth shipping, against documenting "restart the process"
(which every PaaS does on deploy anyway), is Q12. The measured cost of
rebinding is in #43815's report, not re-measured here.

Expiry monitoring: `mtls()` logs a warning 30 days before the server or client
CA certificate expires. Whether to also expose `certificateExpiry()` for
health checks is Q12.

### 4.8 Development: a local CA and certificates

A CLI, in the shape of mkcert and of @bunnery/encryption's
`bunnery-encryption keygen`:

```
bunnery-tls ca      --out ./certs                       # ca.pem, ca.key (P-256, 10 years), never overwritten
bunnery-tls server  --out ./certs --dns localhost --ip 127.0.0.1
bunnery-tls client  --out ./certs --name billing-api --uri spiffe://example.test/ns/dev/sa/billing-api
bunnery-tls crl     --out ./certs --revoke ./certs/billing-api.pem
```

- It prints each certificate's thumbprint in the one format, ready for a
  registry or a policy.
- It writes keys with mode 0600.
- It never touches the system trust store, unlike `mkcert -install`. Adding
  the CA to `NODE_EXTRA_CA_CERTS` or a browser is the user's call (Q13).

**How it makes certificates** (Q13): neither Bun nor Node can create an X.509
certificate (`X509Certificate` is read-only) [V]. The options:

- **(a) Shell out to `openssl`**, as the probes do. No dependency, and it is
  present on most machines, but not all, and not on Windows by default.
- **(b) A small DER builder** in the package: ASN.1 for a v3 certificate with
  SANs, EKU and basic constraints, signed with `node:crypto`'s `sign`, plus a
  CRL. Roughly 400–600 lines, and the same tests against `openssl x509 -text`.
- **(c) A dependency** such as `@peculiar/x509`. The dependency policy argues
  against it.

The test kit (`@bunnery/common/mtls/testing`?) uses the same code to make a
throwaway CA for tests with real handshakes, which the integration planned
but never wrote [R].

---

## 5. Which package, and why

| Part | Proposed home | Why | Alternatives |
|---|---|---|---|
| `mtls()`, `checkMtlsTls()`, `clientCertificate()`, `forwardedClientCertificate()`, `requireClientCertificate()`, thumbprint helpers, `serveMtls()` | **@bunnery/common**, new subpath `./mtls` | It is the HTTP layer, owns `trustProxy.ts`, `FetchInit` and the adapters, and @bunnery/nest's adapter extends it, so Nest gets it for free. A subpath keeps it out of apps that do not use it. | A new **@bunnery/tls** package with all of it plus the CLI (one place for certificates; one more package to publish). Q1. |
| Certificate service identity | **@bunnery/security** (`ServiceIdentity`, `engine/identity.ts`) | It owns service identity and the engine. | — |
| Outbound `tls` option | **@bunnery/client**; @bunnery/security agent; @bunnery/jobs remote executor | Each owns its outbound calls | — |
| `withRoots()` | @bunnery/common `./mtls` (server-side apps), with @bunnery/client calling it only by the app's hand | @bunnery/client must not import `node:tls` | — |
| RFC 8705 helper | @bunnery/common `./mtls` | Small, depends on nothing | @bunnery/auth. Q11. |
| CLI | @bunnery/common `bin` (`bunnery-tls`) | Beside the code it shares with the test kit | @bunnery/tls. Q1/Q13. |
| Nest | @bunnery/nest: a `@ClientCertificate()` parameter decorator and a guard over `requireClientCertificate` | Nest reads it after its guards | Q2. |

---

## 6. PR breakdown (small, ordered)

1. **PR-T1: thumbprints and `mtls()` checks** (@bunnery/common `./mtls`).
   - `normalizeThumbprint`, `thumbprintOf`, `mtls()`, `checkMtlsTls()`, the
     missing-intermediate and expiry warnings.
   - No request path yet.
   - Adds the subpath, its `exports` entry, `consumer-check.json` row, tree
     shaking row, `messages.test.ts` coverage.
2. **PR-T2: proxy mode.** `forwardedClientCertificate()`, the presets,
   `clientCertificate()`, `requireClientCertificate()`, problem+json codes.
3. **PR-T3: listener mode.** The adapter records that its listener verifies
   client certificates (`source: "listener"`). Tests with real handshakes on
   a throwaway CA.
4. **PR-T4: the test kit and the CLI** (whichever of §4.8's options is
   chosen): `bunnery-tls` and `./mtls/testing`'s `testCa()`.
5. **PR-T5: outbound.**
   - `withRoots()`;
   - @bunnery/client `tls` option;
   - @bunnery/security agent `tls`;
   - @bunnery/jobs remote executor TLS options (as specified in its plan).
6. **PR-T6: @bunnery/security certificate service identity.** Then the
   control plane's certificate-to-agent-key binding.
7. **PR-T7: Nest.** `@ClientCertificate()`, a guard, and the `./mtls` re-use
   in @bunnery/nest's adapter (its `listen` path).
8. **PR-T8: `serveMtls()` front.** `FetchInit.clientCertificate` seam;
   opt-in; documented limits. Only if Q6 says yes.
9. **PR-T9: rotation helper and RFC 8705 helper**, if Q11/Q12 say yes.

Docs land with each PR (§8), not after.

---

## 7. Tests (with negative controls)

All of these use a throwaway CA made per test file (the test kit, PR-T4), on
port 0.

- **Listener (`mtls()`):**
  - trusted certificate → 200;
  - none, foreign CA, wrong EKU, revoked (with `crl`) → refused at the
    handshake;
  - *negative control:* the same with `rejectUnauthorized: false` built by
    hand (not through `mtls()`) → 200 for an anonymous client, which proves
    the test can see the difference;
  - `mtls()` refusing `rejectUnauthorized: false`, a missing `clientCa`, and
    a per-SNI array.
- **Proxy mode:**
  - From a trusted peer, a header from each preset → the identity. The
    presets' fixtures are made from the test CA's certificate, so a parser
    bug cannot hide behind a hand-written fixture.
  - The same header from an untrusted peer: `clientCertificate(req)` is
    `undefined` **and `req.getHeader(name)` is `null`** in the handler.
  - *Negative control:* a build of the middleware that skips the deletion →
    the handler sees the forged header, and the test fails.
  - A trusted peer that is the second `X-Forwarded-For` entry, not the
    socket → not trusted.
  - A `::ffff:`-mapped socket address → matched as IPv4.
  - Malformed values → 400.
  - GCP/nginx without the verified flag → no identity.
  - Thumbprint-only header: each of the four encodings → the same
    normalised value; a 42-character value → refused.
  - Every probe in [`evidence/`](evidence/README.md) that asserts a Bun behaviour becomes a test
    or a `docs/bun-bugs/` reproduction (§11).
- **`requireClientCertificate()`:**
  - match by thumbprint (two during rotation), by URI SAN, by function;
  - no certificate → 401 `client-certificate-required`;
  - unknown → 401 `client-certificate-unknown`;
  - a listener-verified request without a thumbprint against `thumbprints` →
    401, with the negative control that a `uris`-only rule cannot pass it
    either.
- **Outbound:**
  - `withRoots` reaches a server signed by the private CA **and** keeps the
    public roots. The test runs a second local server signed by a second
    "public" test CA passed in as the roots, so it needs no network; probe 06
    used the network.
  - Two identities in one process reach the server as two certificates
    (probe 05a as a test).
- **@bunnery/security:**
  - a service certificate exempts as configured;
  - the token verifier still works beside it;
  - with no certificate verifier in the policy, `clientCertificate()` is
    never called (a spy). That is the "costs nothing when unused" control.
- **`serveMtls()`:**
  - identity reaches the handler;
  - a client-sent identity header is overwritten;
  - WebSocket upgrade → refused with a clear error;
  - soft mode (`"request"`): an anonymous client reaches the route, which
    sees `undefined`.
- **Messages:** every new `ConfigError` and problem `detail` checked by
  `messages.test.ts`, which has no plan citations.

---

## 8. Docs to update

- **@bunnery/common README:** a new `## Client certificates (mTLS)` section,
  covering the three modes, the proxy presets table, the limits on
  `Bun.serve` (no identity; no rotation without a new listener), and
  `withRoots`.
- **@bunnery/security README:** certificate service identity.
- **@bunnery/client README:** the `tls` option (Bun only).
- **@bunnery/nest README:** `@ClientCertificate()` and the guard.
- **Site:**
  - a guide, `content/common/mtls.mdx`, with each step's files in
    `examples/docs/common/mtls/` and runnable with the CLI's certificates;
  - a section page per package that states the old behaviour, if any.
- **Skill:** `bun scripts/build-skill.ts`, plus Pitfalls in the hand-written
  part:
  - `Bun.serve` cannot tell you which certificate;
  - a bare `ca` replaces the roots;
  - `requestCert` alone verifies nothing;
  - `reload()` does not rotate TLS;
  - never a per-SNI client-certificate policy.
- **`docs/bun-bugs/`:** an entry for #43815 (with probe 03/07 as its
  reproduction) and one for #37196, since the plan works around both.
- **examples:** `examples/common/` gets an mTLS example (gateway mode, with
  the test kit's certificates), and `examples/security/` the certificate
  service identity.

---

## 9. JIT and AOT

- **Setup, once:**
  - the trusted-proxy matcher compiled (`compileTrustProxy`);
  - the preset's parser chosen;
  - header names lower-cased;
  - the allowed thumbprints, when static, put in a `Set`;
  - `withRoots`' copy of `tls.rootCertificates` made.
- **Per request, proxy mode:**
  - one header read;
  - one socket-peer match;
  - parsing by plain string scanning (no regular expression built per
    request);
  - `Uint8Array.fromBase64` for RFC 9440;
  - a bounded `Map` from the header value to the parsed `ClientCertificate`,
    because `X509Certificate` costs tens of µs (probe 05b) and the same
    client sends the same header on every request. The map is capped (say
    1,024 entries, least recently used) so a flood of distinct values cannot
    grow it. Its hit path is one `Map.get`.
- **Per request, listener mode:** a constant object; no parsing.
- **Fixed shape:** `ClientCertificate` objects are one shape: every member
  present, `undefined` when unknown.
- **No BigInt, no hand-written base64, no `delete` on hot objects.** The
  header removal is `Headers.delete`, on the request's headers, once.
- **Check with `bun check --aot --explain`** on a driver that sets up
  `forwardedClientCertificate` and serves one request at the top level.
  `./mtls` goes in `REQUEST_ENTRIES` of `scripts/aot-explain.ts`. Any
  JIT-against-compiled measurement needs the maintainer's yes.

---

## 10. Open questions for the maintainer

**Decided 2026-12-24: every proposal below was accepted by the user.**
Where a question listed options without a proposal, the first-listed
option was taken. Two items need a separate yes and were not done: Q6's
speed comparison and Q9's comment on Bun's repository.

| Q | Decision |
|---|---|
| 1 | A `./mtls` subpath of @bunnery/common (and `./mtls/testing` for the test CA). |
| 2 | `clientCertificate(req)`, no change to `BunRequest`; Nest's `@ClientCertificate()` in @bunnery/nest's `./mtls`. |
| 3 | `forwardedClientCertificate({ proxies })` has its own list, matched against the socket peer only. |
| 4 | 400, `client-certificate-malformed`. |
| 5 | `FetchInit.clientCertificate` (an `X509Certificate` or DER bytes). |
| 6 | `serveMtls()` ships. **The speed comparison against `Bun.serve` was not run: it waits for the user's yes.** |
| 7 | `serveMtls()` exposes `reload(tls)` over `setSecureContext()`. |
| 8 | Refuse an older Bun (first option). Measured while building: `node:https`'s `getPeerCertificate()` returns no subject and no `raw` on 1.4.2, 1.4.3 and 1.4.4, and does on 1.4.6-canary.1 and 1.5.0 (1.4.5 measured too: still missing). So `serveMtls()` throws a `ConfigError` at start below 1.5.0, the first stable release with it; everything else in `./mtls` works on 1.4.2. |
| 9 | **Not done: commenting on oven-sh/bun#14097 waits for the user's yes.** |
| 10 | The verifier is `certificate` (first option), in the `x5t#S256:<43>` format (proposed); a certificate alone identifies a service by default (first option). |
| 11 | `certificateBound()` in @bunnery/common (first option). |
| 12 | Ship `rotateListener()` and `certificateExpiry()` (first option). |
| 13 | `openssl` shell-out (proposed), named `bunnery-tls` (first option), never touching the system trust store (proposed). |
| 14 | The proposed names: `mtls`, `checkMtlsTls`, `clientCertificate`, `forwardedClientCertificate`, `requireClientCertificate`, `ClientCertificate`, `normalizeThumbprint`, `thumbprintOf`, `withRoots`, `serveMtls`, `certificateBound`; the three problem codes; the presets `rfc9440`, `envoy`, `aws-alb`, `gcp`, `nginx`, `cloudflare`, `traefik`. |
| 15 | RFC 9421 message signing is a follow-up, not built here. |

**Names added while building, beyond the list above, provisional until
the user confirms them:** `requireClientCertificate`'s `match` option;
`forwardedClientCertificate`'s `header`, `verifiedHeader`, `verify` and
`cacheSize` options and its `{ header, thumbprint: true }` and
`{ header, parse }` forms; `certificateExpiry`'s fields (`subject`,
`thumbprint`, `validTo`, `daysLeft`); `rotateListener`; `testCa` and its
methods (`server`, `client`, `intermediate`, `revoke`, `cleanup`); the
`bunnery-tls` subcommands (`ca`, `server`, `client`, `crl`); and the names
the outbound, @bunnery/security and @bunnery/nest parts add (listed in the
build report). The questions as they were asked follow.


1. **Where does it live?** A `./mtls` subpath of @bunnery/common (proposed),
   or a new `@bunnery/tls` package holding the server pieces, the outbound
   helper, the test kit and the CLI?
2. **How a handler reads it:** `clientCertificate(req)` (proposed, no change
   to `BunRequest`), or a `req.clientCertificate` getter. For Nest: a
   `@ClientCertificate()` parameter decorator.
3. **Proxy trust:** should `forwardedClientCertificate({ proxies })` be its
   own list (proposed: vouching for a certificate is a different decision
   from vouching for an address), or default to the adapter's `trustProxy`?
4. **A malformed header from a trusted proxy:** 400 (proposed) or treat as
   "no certificate"?
5. **The direct-with-identity front (`serveMtls()`):** the identity travels
   by a new `FetchInit.clientCertificate` member (proposed) or by a header
   protected with a per-process secret?
6. **Ship `serveMtls()` at all** before Bun adds an accessor, and if so, may
   it be measured against `Bun.serve` (a speed comparison, which needs your
   yes)?
7. **Rotation on the front:** `setSecureContext()` works in Bun (probe 11)
   [M]. Should `serveMtls()` expose `reload(tls)` on that basis, making the
   front the recommended direct mode when certificates rotate often?
8. **The users' floor (1.4.2)** and `node:https`'s `getPeerCertificate()`
   (the fix for #16834/#37251 landed in 2026-08). Should `serveMtls()` refuse
   an older Bun, or should the floor move?
9. **oven-sh/bun#14097:** should I comment with this use case (a per-request
    certificate identity on `Bun.serve`, with probe 01 and 09 as evidence)?
    Bun asked for one when closing it. It is an enhancement request on Bun's
    repo, which the standing instruction (bugs only) does not cover.
10. **@bunnery/security:**
    - the name of the certificate verifier (`certificate`, `certificates`,
      `x5t`);
    - its value format (`"x5t#S256:<43>"` as proposed, or `"sha256:<hex>"`
      to match the token verifiers);
    - whether a service must present both a token and a certificate when
      both are configured.
11. **RFC 8705:** a helper in @bunnery/common, in @bunnery/auth, or not at
    all?
12. **Rotation and expiry:** ship `rotateListener()` (linux `reusePort`) and
    a `certificateExpiry()` health helper, or document "restart to rotate"
    and a log warning only?
13. **The dev CLI:**
    - `openssl` shell-out (a), our own DER builder (b), or a dependency (c);
    - its name (`bunnery-tls`, `bunnery mtls`, or a subcommand of an
      existing bin);
    - whether it may ever touch the system trust store (proposed: never).
14. **The public names:**
    - `mtls`, `checkMtlsTls`, `clientCertificate`,
      `forwardedClientCertificate` (or `trustClientCertificateHeader`,
      `clientCertificateFrom`), `requireClientCertificate`;
    - `ClientCertificate`, `normalizeThumbprint`, `thumbprintOf`,
      `withRoots` (or `addRootCertificates`), `serveMtls`, `certificateBound`;
    - the problem codes `client-certificate-required`,
      `client-certificate-unknown`, `client-certificate-malformed`;
    - the preset names.
15. **HTTP Message Signatures (RFC 9421) with `Content-Digest`:** the
    integration pairs them with mTLS, for webhooks and queued messages
    beyond one hop [R]. A follow-up plan, or out of scope?

---

## 11. Risks

- **Believing a header.** The whole proxy mode rests on the peer check and on
  the proxy overwriting (not appending to) the header [R].
  - Mitigation: the header is deleted from untrusted peers, presets for the
    exact formats, the docs' deployment checklist (overwrite both headers;
    the Docker bridge gateway address [R]), and the RFC 9440 opt-in default
    (nothing is believed until configured).
- **Listener mode reads as identity when it is not.**
  - Mitigation: `thumbprint: undefined`, and `requireClientCertificate` with
    `thumbprints` refuses it.
- **Per-SNI policy bypass in Bun** (#37196).
  - Mitigation: `mtls()` refuses per-SNI policies, and the docs say why.
- **Rotation needs a new listener** (#43815).
  - Mitigation: documented, the optional helper, an expiry warning.
- **`node:https` front:** speed unknown, no WebSockets, and fixes for
  `node:https` TLS are recent, so the floor matters.
- **Caching:** a response that depends on the certificate must not be shared.
  `cacheResponse()` should refuse to store (or add `Vary`) when
  `clientCertificate(req)` was read. Track whether it was read in the
  request's state (a follow-up check with @bunnery/cache's refuse-to-store
  rules).
- **Shared fixtures:** the tests make a CA per file. A shared committed CA
  would be a secret-scanning hit, so never commit one.

---

## 12. Sources

- Bun: `node_modules/bun-types/docs/runtime/http/tls.mdx`,
  `docs/guides/http/tls.mdx`, `docs/runtime/networking/fetch.mdx` (TLS
  section), `bun.d.ts:4753-4800` (`TLSOptions`, 1.4.3 types).
- Bun issues:
  - https://github.com/oven-sh/bun/issues/14097
  - https://github.com/oven-sh/bun/issues/16834
  - https://github.com/oven-sh/bun/issues/37251
  - https://github.com/oven-sh/bun/issues/43815 (comment added 2026-12-23)
  - https://github.com/oven-sh/bun/issues/37196
  - https://github.com/oven-sh/bun/issues/43846
  - https://github.com/oven-sh/bun/issues/40308
- RFC 9440: https://www.rfc-editor.org/rfc/rfc9440.html
- RFC 8705: https://www.rfc-editor.org/rfc/rfc8705
- Envoy XFCC: https://www.envoyproxy.io/docs/envoy/latest/configuration/http/http_conn_man/headers#x-forwarded-client-cert
- AWS ALB mTLS: https://docs.aws.amazon.com/elasticloadbalancing/latest/application/mutual-authentication.html
- Google Cloud LB headers: https://docs.cloud.google.com/load-balancing/docs/https/custom-headers
- Cloudflare: https://developers.cloudflare.com/ssl/client-certificates/forward-a-client-certificate/
- nginx: https://nginx.org/en/docs/http/ngx_http_ssl_module.html#variables
- Traefik: https://doc.traefik.io/traefik/middlewares/http/passtlsclientcert/
- ASP.NET Core certificate forwarding: https://learn.microsoft.com/aspnet/core/security/authentication/certauth
- mkcert: https://github.com/FiloSottile/mkcert
- A production integration's experience (anonymised notes relayed by the
  coordinator, 2026-12-23).

---

## 13. Reproducing the probes

The probes read their certificates from `../_scratch/bunnery/mtls-probes/certs/`,
beside the checkout and outside the repository (`MTLS_PROBE_CERTS` names
another folder). Make them there:

```bash
# from the checkout's root:
mkdir -p ../_scratch/bunnery/mtls-probes/certs && cd ../_scratch/bunnery/mtls-probes/certs
# the commands that made them:
openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes -keyout ca.key -out ca.pem -days 2 \
  -subj "/CN=Probe Test CA" -addext "basicConstraints=critical,CA:TRUE" -addext "keyUsage=critical,keyCertSign,cRLSign"
# ca2 the same with CN=Other CA; leaves: req -newkey … then x509 -req -CA … -extfile with
#   server:  subjectAltName=DNS:localhost,IP:127.0.0.1  extendedKeyUsage=serverAuth
#   client:  subjectAltName=URI:spiffe://example.test/ns/prod/sa/billing-api,DNS:billing.internal  extendedKeyUsage=clientAuth
#   client2: subjectAltName=URI:spiffe://example.test/ns/prod/sa/orders-api  extendedKeyUsage=clientAuth
#   rogue (signed by ca2), serverAsClient (serverAuth only)
# CRL revoking client.pem: openssl ca -config ca.cnf -revoke client.pem; openssl ca -config ca.cnf -gencrl -out ca.crl
cd - && for p in docs/plans/mtls/evidence/[01]*.ts; do timeout 60 bun "$p"; done   # outputs saved beside each as *.out
```

The certificates live for 1–2 days and are test-only. Never copy them into
the repository.
