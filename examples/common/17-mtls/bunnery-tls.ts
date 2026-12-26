/**
 * The `bunnery-tls` command: a local CA and certificates for development,
 * run as a reader would (`bunx bunnery-tls …`), and what it writes checked.
 *
 * ```bash
 * bun 17-mtls/bunnery-tls.ts
 * ```
 *
 * - **`ca`** writes `ca.pem` and `ca.key` (`--name` sets its common name,
 *   `--days` its lifetime, 10 years by default) and never overwrites them.
 * - **`server`** and **`client`** issue from that CA: repeated `--dns`,
 *   `--ip` and `--uri` become the certificate's subject alternative names,
 *   `--name` its common name (required for a client), `--days` its lifetime
 *   (365 by default), and `--ca` names another CA's `ca.pem` (its key
 *   beside it). Each prints the thumbprint in the `x5t#S256` form
 *   `requireClientCertificate()` and @bunnery/security take. Keys are
 *   written with mode 0600, and an existing certificate is never replaced.
 * - **`crl`** writes a revocation list for `--revoke <cert.pem>` (repeated).
 * - **Exit status**: `0`, `1` when `openssl` refuses (a CA that exists
 *   already), `2` for a usage error (a missing `--out`, `--name` or
 *   `--revoke`, a bad `--days`, no CA yet).
 * - It never touches the system trust store: the handshake below trusts the
 *   CA for one connection only. Skips visibly without `openssl`.
 */
import { X509Certificate } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { thumbprintOf } from "@bunnery/common/mtls";
import { check, checkEqual, summary } from "../shared/check";
import { show, step, title } from "../shared/console";

if (Bun.which("openssl") === null) {
  console.log("skipped: bunnery-tls needs the openssl command on PATH");
  process.exit(0);
}

title("bunnery-tls: a development CA and certificates");

const out = await mkdtemp(join(tmpdir(), "bun-common-example-tls-"));
const other = await mkdtemp(join(tmpdir(), "bun-common-example-tls-other-"));

/** Runs `bunx bunnery-tls <args>`: its status and what it printed. */
function tls(...args: string[]): { status: number; text: string } {
  const run = Bun.spawnSync({
    cmd: [process.execPath, "x", "bunnery-tls", ...args],
    stdout: "pipe",
    stderr: "pipe",
  });
  return {
    status: run.exitCode,
    text: `${run.stdout.toString()}${run.stderr.toString()}`.trim(),
  };
}

/** The certificate a path holds. */
const certificate = (path: string) => new X509Certificate(readFileSync(path));

/** Whole days a certificate is valid for. */
const lifetime = (cert: X509Certificate) =>
  Math.round(
    (Date.parse(cert.validTo) - Date.parse(cert.validFrom)) / 86_400_000,
  );

/** The thumbprint a command printed. */
const printed = (text: string) => /x5t#S256\): (\S+)/.exec(text)?.[1] ?? "none";

try {
  /* ---------------------------------------------------------------- */
  step("ca: a CA, never overwritten");
  const ca = tls(
    "ca",
    "--out",
    out,
    "--name",
    "Example dev CA",
    "--days",
    "30",
  );
  show("bunnery-tls ca", ca.text);
  const caCert = certificate(join(out, "ca.pem"));
  checkEqual(
    "written: its name, 30 days, a CA, its key 0600",
    [
      ca.status,
      caCert.subject,
      lifetime(caCert),
      caCert.ca,
      statSync(join(out, "ca.key")).mode & 0o777,
    ],
    [0, "CN=Example dev CA", 30, true, 0o600],
  );
  const again = tls("ca", "--out", out);
  checkEqual(
    "a second ca in the same folder: exit 1, the CA kept",
    [again.status, certificate(join(out, "ca.pem")).fingerprint256],
    [1, caCert.fingerprint256],
  );

  /* ---------------------------------------------------------------- */
  step("server: repeated --dns and --ip");
  const server = tls(
    "server",
    "--out",
    out,
    "--name",
    "api.example.test",
    "--dns",
    "localhost",
    "--dns",
    "api.example.test",
    "--ip",
    "127.0.0.1",
    "--days",
    "7",
  );
  show("bunnery-tls server", server.text);
  const serverCert = certificate(join(out, "api.example.test.pem"));
  checkEqual(
    "its names, 7 days, issued by the CA",
    [
      server.status,
      serverCert.subjectAltName,
      lifetime(serverCert),
      serverCert.checkIssued(caCert),
    ],
    [0, "DNS:localhost, DNS:api.example.test, IP Address:127.0.0.1", 7, true],
  );
  checkEqual(
    "the printed thumbprint is the certificate's",
    printed(server.text),
    thumbprintOf(readFileSync(join(out, "api.example.test.pem"), "utf8")),
  );
  const reissue = tls("server", "--out", out, "--name", "api.example.test");
  checkEqual("issued again: exit 1, the certificate kept", reissue.status, 1);

  /* ---------------------------------------------------------------- */
  step("client: --name and repeated --uri");
  const client = tls(
    "client",
    "--out",
    out,
    "--name",
    "billing-api",
    "--uri",
    "spiffe://example.test/ns/dev/sa/billing-api",
    "--uri",
    "urn:example:billing",
  );
  const clientCert = certificate(join(out, "billing-api.pem"));
  checkEqual(
    "its URIs, a year by default",
    [client.status, clientCert.subjectAltName, lifetime(clientCert)],
    [
      0,
      "URI:spiffe://example.test/ns/dev/sa/billing-api, URI:urn:example:billing",
      365,
    ],
  );

  /* ---------------------------------------------------------------- */
  step("--ca: issuing from another folder's CA");
  tls("ca", "--out", other, "--name", "Partner dev CA");
  const partner = tls(
    "client",
    "--out",
    out,
    "--name",
    "partner",
    "--ca",
    join(other, "ca.pem"),
  );
  checkEqual(
    "issued by that CA, not this folder's",
    [
      partner.status,
      certificate(join(out, "partner.pem")).checkIssued(
        certificate(join(other, "ca.pem")),
      ),
      certificate(join(out, "partner.pem")).checkIssued(caCert),
    ],
    [0, true, false],
  );

  /* ---------------------------------------------------------------- */
  step("crl: a revocation list");
  const crl = tls(
    "crl",
    "--out",
    out,
    "--revoke",
    join(out, "billing-api.pem"),
  );
  show("bunnery-tls crl", crl.text);
  const listed = Bun.spawnSync({
    cmd: ["openssl", "crl", "-in", join(out, "ca.crl"), "-noout", "-text"],
  }).stdout.toString();
  check(
    "written, and lists billing-api's serial",
    crl.status === 0 && listed.includes(clientCert.serialNumber),
    listed,
  );

  /* ---------------------------------------------------------------- */
  step("usage errors: exit 2");
  const empty = await mkdtemp(join(tmpdir(), "bun-common-example-tls-none-"));
  const usage = {
    "no --out": tls("ca").status,
    "a client with no --name": tls("client", "--out", out).status,
    "--days that is not whole": tls("server", "--out", out, "--days", "1.5")
      .status,
    "crl with no --revoke": tls("crl", "--out", out).status,
    "no CA yet": tls("server", "--out", empty).status,
    "an unknown command": tls("root", "--out", out).status,
  };
  await rm(empty, { recursive: true, force: true });
  show("exit statuses", usage);
  check(
    "each one 2",
    Object.values(usage).every((status) => status === 2),
    usage,
  );
  checkEqual("--help: exit 0", tls("--help").status, 0);

  /* ---------------------------------------------------------------- */
  step("a handshake with what it wrote, the CA trusted for this call only");
  const listener = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    tls: {
      cert: Bun.file(join(out, "api.example.test.pem")),
      key: Bun.file(join(out, "api.example.test.key")),
    },
    fetch: () => new Response("hello over TLS"),
  });
  try {
    const answer = await fetch(`https://127.0.0.1:${listener.port}/`, {
      tls: { ca: readFileSync(join(out, "ca.pem"), "utf8") },
    });
    checkEqual(
      "the server certificate verifies for 127.0.0.1",
      [answer.status, await answer.text()],
      [200, "hello over TLS"],
    );
  } finally {
    await listener.stop(true);
  }
} finally {
  await rm(out, { recursive: true, force: true });
  await rm(other, { recursive: true, force: true });
}

summary();
