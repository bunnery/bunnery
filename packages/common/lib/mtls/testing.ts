/**
 * `@bunnery/common/mtls/testing`: a throwaway certificate authority for
 * tests that make real TLS handshakes. Made with the `openssl` command, in a
 * fresh directory under the OS temporary directory, never committed and never
 * added to any trust store.
 *
 * ```ts
 * const ca = testCa();
 * const server = ca.server({ dns: ["localhost"], ips: ["127.0.0.1"] });
 * const client = ca.client("billing-api", { uris: ["spiffe://example.test/billing-api"] });
 * // … Bun.serve({ tls: mtls({ cert: server.cert, key: server.key, clientCa: ca.cert }) })
 * ca.cleanup();
 * ```
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { issueCertificate, makeCa, makeCrl } from "./openssl";
import type { CertificateOptions, IssuedCertificate } from "./openssl";

export type { CertificateOptions, IssuedCertificate } from "./openssl";

/** Options of {@link testCa}. */
export interface TestCaOptions {
  /** The CA's common name. Default `"Test CA"`. */
  readonly name?: string;
  /** The directory to write in. Default: a fresh one under the OS temporary directory. */
  readonly dir?: string;
  /** Days of validity of the CA and of what it issues by default. Default `90`, past the 30 days {@link mtls} warns about. */
  readonly days?: number;
}

/** Leaf options without the name, which the methods take first. */
export type LeafOptions = Omit<CertificateOptions, "name">;

/** A throwaway CA and the certificates it issues; see {@link testCa}. */
export interface TestCa extends IssuedCertificate {
  /** The directory holding every file. */
  readonly dir: string;
  /** Issues a server certificate (`serverAuth`); name default `"localhost"`, SANs default `localhost` and `127.0.0.1`. */
  server: (
    options?: LeafOptions & { readonly name?: string },
  ) => IssuedCertificate;
  /** Issues a client certificate (`clientAuth`) named `name`. */
  client: (name: string, options?: LeafOptions) => IssuedCertificate;
  /** Issues an intermediate CA, itself a {@link TestCa} that issues below it. */
  intermediate: (name: string, options?: LeafOptions) => TestCa;
  /** A CRL revoking `certificates` (and every one revoked before), as PEM. */
  revoke: (...certificates: readonly IssuedCertificate[]) => string;
  /** Removes the directory and everything in it. Safe to call twice. */
  cleanup: () => void;
}

/** Binds the issuing methods to `ca`, in `dir`. */
function bind(
  ca: IssuedCertificate,
  dir: string,
  days: number,
  ownsDir: boolean,
): TestCa {
  return {
    ...ca,
    dir,
    server(options = {}) {
      return issueCertificate(dir, ca, "server", {
        dns: ["localhost"],
        ips: ["127.0.0.1"],
        days,
        ...options,
        name: options.name ?? "localhost",
      });
    },
    client(name, options = {}) {
      return issueCertificate(dir, ca, "client", { days, ...options, name });
    },
    intermediate(name, options = {}) {
      const issued = issueCertificate(dir, ca, "ca", {
        days,
        ...options,
        name,
      });
      return bind(issued, dir, days, false);
    },
    revoke(...certificates) {
      return makeCrl(
        dir,
        ca,
        certificates.map((c) => c.certPath),
        days,
      );
    },
    cleanup() {
      if (ownsDir) rmSync(dir, { recursive: true, force: true });
    },
  };
}

/**
 * Makes a throwaway P-256 certificate authority for a test file, with the
 * `openssl` command. Call it once per file (in `beforeAll`), and `cleanup()`
 * after. Each call makes a new CA: two calls give two CAs that do not trust
 * each other, which is how a test makes a "foreign" client.
 *
 * @throws Error when `openssl` is not on PATH.
 */
export function testCa(options: TestCaOptions = {}): TestCa {
  const days = options.days ?? 90;
  const ownsDir = options.dir === undefined;
  const dir = options.dir ?? mkdtempSync(join(tmpdir(), "bunnery-mtls-"));
  const ca = makeCa(dir, { name: options.name ?? "Test CA", days });
  return bind(ca, dir, days, ownsDir);
}
