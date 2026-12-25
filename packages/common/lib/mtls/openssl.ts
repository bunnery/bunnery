/**
 * Certificates for development and tests, made by the `openssl` command:
 * neither Bun nor Node can create an X.509 certificate. Used by the
 * `bunnery-tls` command and by `@bunnery/common/mtls/testing`. Nothing here
 * touches the system trust store.
 *
 * @internal
 */
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { randomBytes } from "node:crypto";
import { thumbprintOf } from "./thumbprint";

/** A certificate and its key, as PEM text and as the files holding them. */
export interface IssuedCertificate {
  /** The certificate, PEM. */
  readonly cert: string;
  /** Its private key, PEM (unencrypted; the file is mode 0600). */
  readonly key: string;
  /** The certificate file's path. */
  readonly certPath: string;
  /** The key file's path. */
  readonly keyPath: string;
  /** The certificate's SHA-256 thumbprint, 43 base64url characters. */
  readonly thumbprint: string;
}

/** What a certificate is for. */
export type CertificateKind = "ca" | "server" | "client";

/** Options for one certificate. */
export interface CertificateOptions {
  /** The subject's common name; also the files' base name. */
  readonly name: string;
  /** DNS subject alternative names. */
  readonly dns?: readonly string[];
  /** IP subject alternative names. */
  readonly ips?: readonly string[];
  /** URI subject alternative names (a SPIFFE ID, for example). */
  readonly uris?: readonly string[];
  /** Days of validity from now. Default: the issuer's, as the caller sets. */
  readonly days?: number;
  /** The start of validity (OpenSSL 3.4 or later); overrides `days` with `notAfter`. */
  readonly notBefore?: Date;
  /** The end of validity (OpenSSL 3.4 or later). */
  readonly notAfter?: Date;
  /** The extended key usage, overriding the kind's (`serverAuth` or `clientAuth`). */
  readonly extendedKeyUsage?: string;
  /** The files' base name, instead of one made from `name`. */
  readonly fileName?: string;
  /** Refuse to replace existing files. Default `false` for leaves; a CA is never replaced. */
  readonly keepExisting?: boolean;
}

/** Thrown when `openssl` fails or cannot be found. */
export class OpensslError extends Error {
  override name = "OpensslError";
}

/** Runs `openssl` with `args` in `cwd`; throws {@link OpensslError} on failure. */
function openssl(args: readonly string[], cwd: string): void {
  let result;
  try {
    result = Bun.spawnSync(["openssl", ...args], {
      cwd,
      stdout: "pipe",
      stderr: "pipe",
      stdin: "ignore",
    });
  } catch {
    throw new OpensslError(
      "openssl was not found on PATH; install OpenSSL to make certificates",
    );
  }
  if (result.exitCode !== 0) {
    throw new OpensslError(
      `openssl ${args[0]} failed: ${result.stderr.toString().trim() || `exit ${result.exitCode}`}`,
    );
  }
}

/** A file-name-safe form of `name`. */
export function fileStem(name: string): string {
  const stem = name.replaceAll(/[^\w.-]+/g, "-").replaceAll(/^-+|-+$/g, "");
  if (stem === "")
    throw new TypeError(
      `not a usable certificate name: ${JSON.stringify(name)}`,
    );
  return stem;
}

/** `date` as OpenSSL's `YYYYMMDDHHMMSSZ`. */
function opensslTime(date: Date): string {
  return `${date.toISOString().replaceAll(/[-:T]/g, "").slice(0, 14)}Z`;
}

/** The validity flags for `options`. */
function validity(options: CertificateOptions): string[] {
  if (options.notBefore !== undefined || options.notAfter !== undefined) {
    const from = options.notBefore ?? new Date();
    const to =
      options.notAfter ??
      new Date(from.getTime() + (options.days ?? 2) * 86_400_000);
    return ["-not_before", opensslTime(from), "-not_after", opensslTime(to)];
  }
  return ["-days", String(options.days ?? 2)];
}

/** The subject alternative names, as an `extfile` line, or `undefined`. */
function altNames(options: CertificateOptions): string | undefined {
  const names = [
    ...(options.dns ?? []).map((dns) => `DNS:${dns}`),
    ...(options.ips ?? []).map((ip) => `IP:${ip}`),
    ...(options.uris ?? []).map((uri) => `URI:${uri}`),
  ];
  return names.length === 0 ? undefined : `subjectAltName=${names.join(",")}`;
}

/** Writes a key file with mode 0600. */
function protect(path: string): void {
  chmodSync(path, 0o600);
}

/** Reads the pair written at `certPath` and `keyPath`. */
function load(certPath: string, keyPath: string): IssuedCertificate {
  const cert = readFileSync(certPath, "utf8");
  return {
    cert,
    key: readFileSync(keyPath, "utf8"),
    certPath,
    keyPath,
    thumbprint: thumbprintOf(cert),
  };
}

/** Makes `dir` if it is missing. */
function ensureDir(dir: string): void {
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true, mode: 0o700 });
}

/**
 * Makes a self-signed CA (P-256) in `dir`, as `<name>.pem` and `<name>.key`.
 * Refuses to overwrite either file.
 */
export function makeCa(
  into: string,
  options: CertificateOptions,
): IssuedCertificate {
  const dir = resolve(into);
  ensureDir(dir);
  const stem = fileStem(options.fileName ?? options.name);
  const certPath = join(dir, `${stem}.pem`);
  const keyPath = join(dir, `${stem}.key`);
  if (existsSync(certPath) || existsSync(keyPath)) {
    throw new OpensslError(
      `${certPath} or ${keyPath} exists already; a CA is never overwritten`,
    );
  }
  openssl(
    [
      "req",
      "-x509",
      "-newkey",
      "ec",
      "-pkeyopt",
      "ec_paramgen_curve:P-256",
      "-nodes",
      "-keyout",
      keyPath,
      "-out",
      certPath,
      ...validity(options),
      "-subj",
      `/CN=${options.name.replaceAll("/", "\\/")}`,
      "-addext",
      "basicConstraints=critical,CA:TRUE",
      "-addext",
      "keyUsage=critical,keyCertSign,cRLSign",
    ],
    dir,
  );
  protect(keyPath);
  return load(certPath, keyPath);
}

/**
 * Issues a certificate signed by `issuer` in `dir`: a server certificate
 * (`serverAuth`), a client certificate (`clientAuth`) or an intermediate CA.
 * Overwrites a leaf of the same name.
 */
export function issueCertificate(
  into: string,
  issuer: Pick<IssuedCertificate, "certPath" | "keyPath">,
  kind: CertificateKind,
  options: CertificateOptions,
): IssuedCertificate {
  const dir = resolve(into);
  ensureDir(dir);
  const stem = fileStem(options.fileName ?? options.name);
  const certPath = join(dir, `${stem}.pem`);
  const keyPath = join(dir, `${stem}.key`);
  if (
    options.keepExisting === true &&
    (existsSync(certPath) || existsSync(keyPath))
  ) {
    throw new OpensslError(
      `${certPath} or ${keyPath} exists already; remove it first`,
    );
  }
  const csrPath = join(dir, `${stem}.csr`);
  const extPath = join(dir, `${stem}.ext`);
  const lines =
    kind === "ca"
      ? [
          "basicConstraints=critical,CA:TRUE",
          "keyUsage=critical,keyCertSign,cRLSign",
        ]
      : [
          "basicConstraints=CA:FALSE",
          "keyUsage=critical,digitalSignature",
          `extendedKeyUsage=${options.extendedKeyUsage ?? (kind === "server" ? "serverAuth" : "clientAuth")}`,
        ];
  const alt = altNames(options);
  if (alt !== undefined) lines.push(alt);
  writeFileSync(extPath, `${lines.join("\n")}\n`);
  openssl(
    [
      "req",
      "-newkey",
      "ec",
      "-pkeyopt",
      "ec_paramgen_curve:P-256",
      "-nodes",
      "-keyout",
      keyPath,
      "-out",
      csrPath,
      "-subj",
      `/CN=${options.name.replaceAll("/", "\\/")}`,
    ],
    dir,
  );
  protect(keyPath);
  openssl(
    [
      "x509",
      "-req",
      "-in",
      csrPath,
      "-CA",
      resolve(issuer.certPath),
      "-CAkey",
      resolve(issuer.keyPath),
      "-set_serial",
      `0x${randomBytes(12).toString("hex")}`,
      ...validity(options),
      "-extfile",
      extPath,
      "-out",
      certPath,
    ],
    dir,
  );
  rmSync(csrPath, { force: true });
  rmSync(extPath, { force: true });
  return load(certPath, keyPath);
}

/**
 * Writes a CRL signed by `issuer` revoking `revoked` (certificate files it
 * issued), as `<issuer stem>.crl` in `dir`, and returns its PEM. The CA's
 * revocation database is kept beside it, so a later call adds to the list.
 */
export function makeCrl(
  into: string,
  issuer: Pick<IssuedCertificate, "certPath" | "keyPath">,
  revoked: readonly string[],
  days = 2,
): string {
  const dir = resolve(into);
  ensureDir(dir);
  const stem = fileStem(
    issuer.certPath
      .split(/[\\/]/)
      .pop()!
      .replace(/\.pem$/, ""),
  );
  const db = join(dir, `${stem}.crl-db`);
  ensureDir(db);
  const index = join(db, "index.txt");
  const number = join(db, "crlnumber");
  if (!existsSync(index)) writeFileSync(index, "");
  if (!existsSync(number)) writeFileSync(number, "01\n");
  const config = join(db, "ca.cnf");
  writeFileSync(
    config,
    [
      "[ ca ]",
      "default_ca = d",
      "[ d ]",
      `database = ${index}`,
      `crlnumber = ${number}`,
      `certificate = ${resolve(issuer.certPath)}`,
      `private_key = ${resolve(issuer.keyPath)}`,
      "default_md = sha256",
      `default_crl_days = ${days}`,
      "",
    ].join("\n"),
  );
  for (const certPath of revoked) {
    openssl(["ca", "-config", config, "-revoke", resolve(certPath)], db);
  }
  const crlPath = join(dir, `${stem}.crl`);
  openssl(["ca", "-config", config, "-gencrl", "-out", crlPath], db);
  return readFileSync(crlPath, "utf8");
}
