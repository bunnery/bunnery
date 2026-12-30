#!/usr/bin/env bun
/**
 * The `bunnery-tls` command: a local certificate authority and certificates
 * for development, made with `openssl`.
 *
 * ```sh
 * bunnery-tls ca     --out ./certs                       # ca.pem, ca.key (P-256, 10 years); never overwritten
 * bunnery-tls server --out ./certs --dns localhost --ip 127.0.0.1
 * bunnery-tls client --out ./certs --name billing-api --uri spiffe://example.test/ns/dev/sa/billing-api
 * bunnery-tls crl    --out ./certs --revoke ./certs/billing-api.pem
 * ```
 *
 * Each command prints what it wrote and each certificate's thumbprint, in the
 * form `requireClientCertificate()` and @bunnery/security take. Keys are
 * written with mode 0600. It never touches the system trust store: adding the
 * CA to `NODE_EXTRA_CA_CERTS` or a browser is yours to decide. Exit status:
 * `0`, `1` when `openssl` fails, `2` for a usage error.
 */
import { readError } from "@bunnery/contract/lib/readError";
import { existsSync } from "node:fs";
import { join } from "node:path";
import process from "node:process";
import { parseArgs } from "node:util";
import { issueCertificate, makeCa, makeCrl, OpensslError } from "./openssl";
import type { IssuedCertificate } from "./openssl";

const USAGE = `Usage:
  bunnery-tls ca     --out <dir> [--name <cn>] [--days <n>]
  bunnery-tls server --out <dir> [--name <cn>] [--dns <name>]… [--ip <addr>]… [--days <n>] [--ca <ca.pem>]
  bunnery-tls client --out <dir> --name <cn> [--uri <uri>]… [--dns <name>]… [--days <n>] [--ca <ca.pem>]
  bunnery-tls crl    --out <dir> --revoke <cert.pem>… [--days <n>] [--ca <ca.pem>]

Certificates for development only. The system trust store is never touched.`;

/** A command the tool runs. */
type Command = "ca" | "server" | "client" | "crl";

/** Whether `value` names a {@link Command}. */
function isCommand(value: string | undefined): value is Command {
  return (
    value === "ca" ||
    value === "server" ||
    value === "client" ||
    value === "crl"
  );
}

/** A line saying what was written. */
function wrote(what: string, issued: IssuedCertificate): string {
  return [
    `${what}: ${issued.certPath}`,
    `  key (mode 0600): ${issued.keyPath}`,
    `  thumbprint (x5t#S256): ${issued.thumbprint}`,
  ].join("\n");
}

/** Runs the command; returns what it prints, and where. */
export function run(args: readonly string[]): {
  /** The exit status. */
  readonly status: 0 | 1 | 2;
  /** The text to print, on standard output for `0` and standard error otherwise. */
  readonly text: string;
} {
  let parsed;
  try {
    parsed = parseArgs({
      args: [...args],
      allowPositionals: true,
      options: {
        out: { type: "string" },
        name: { type: "string" },
        dns: { type: "string", multiple: true },
        ip: { type: "string", multiple: true },
        uri: { type: "string", multiple: true },
        days: { type: "string" },
        ca: { type: "string" },
        revoke: { type: "string", multiple: true },
        help: { type: "boolean", short: "h" },
      },
    });
  } catch (error) {
    return { status: 2, text: `${readError(error).message}\n${USAGE}` };
  }
  const { positionals, values } = parsed;
  if (values.help === true) return { status: 0, text: USAGE };
  const command = positionals[0];
  if (positionals.length !== 1 || !isCommand(command)) {
    return { status: 2, text: USAGE };
  }
  if (values.out === undefined)
    return { status: 2, text: `--out is required\n${USAGE}` };
  const days = values.days === undefined ? undefined : Number(values.days);
  if (days !== undefined && !(Number.isInteger(days) && days > 0)) {
    return {
      status: 2,
      text: `--days must be a whole number of days, got ${values.days}\n${USAGE}`,
    };
  }
  const out = values.out;
  const caPath = values.ca ?? join(out, "ca.pem");
  const issuer = {
    certPath: caPath,
    keyPath: caPath.replace(/\.pem$/, ".key"),
  };
  try {
    if (command === "ca") {
      const ca = makeCa(out, {
        name: values.name ?? "bunnery-tls development CA",
        fileName: "ca",
        days: days ?? 3650,
      });
      return {
        status: 0,
        text: `${wrote("CA", ca)}\nKeep ca.key private. To trust this CA in one process only: NODE_EXTRA_CA_CERTS=${ca.certPath}`,
      };
    }
    if (!existsSync(issuer.certPath) || !existsSync(issuer.keyPath)) {
      return {
        status: 2,
        text: `no CA at ${issuer.certPath} and ${issuer.keyPath}; run "bunnery-tls ca --out ${out}" first, or pass --ca\n${USAGE}`,
      };
    }
    if (command === "crl") {
      if (values.revoke === undefined || values.revoke.length === 0) {
        return { status: 2, text: `--revoke is required\n${USAGE}` };
      }
      makeCrl(out, issuer, values.revoke, days ?? 30);
      const stem = issuer.certPath
        .split(/[\\/]/)
        .pop()!
        .replace(/\.pem$/, "");
      return {
        status: 0,
        text: `CRL: ${join(out, `${stem}.crl`)} (revokes ${values.revoke.join(", ")})`,
      };
    }
    if (command === "client" && values.name === undefined) {
      return {
        status: 2,
        text: `--name is required for a client certificate\n${USAGE}`,
      };
    }
    const issued = issueCertificate(out, issuer, command, {
      name: values.name ?? "localhost",
      dns: values.dns ?? (command === "server" ? ["localhost"] : undefined),
      ips: values.ip ?? (command === "server" ? ["127.0.0.1"] : undefined),
      uris: values.uri,
      days: days ?? 365,
      keepExisting: true,
    });
    return {
      status: 0,
      text: wrote(
        command === "server" ? "Server certificate" : "Client certificate",
        issued,
      ),
    };
  } catch (error) {
    if (error instanceof OpensslError || error instanceof TypeError) {
      return { status: 1, text: error.message };
    }
    throw error;
  }
}

if (import.meta.main) {
  const { status, text } = run(process.argv.slice(2));
  (status === 0 ? process.stdout : process.stderr).write(`${text}\n`);
  process.exitCode = status;
}
