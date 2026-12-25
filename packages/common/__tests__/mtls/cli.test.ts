/** The `bunnery-tls` command, run in a fresh directory. */
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { X509Certificate } from "node:crypto";
import { afterAll, describe, expect, it } from "bun:test";
import { run } from "../../lib/mtls/cli";
import { thumbprintOf } from "../../lib/mtls/index";

// Each test works in a directory of its own, so none depends on another
// having run first: `bun test --randomize` shuffles them.
const dirs: string[] = [];
function freshDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "bunnery-tls-cli-"));
  dirs.push(dir);
  return dir;
}
afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

describe("bunnery-tls", () => {
  it("makes a CA, a server and a client certificate, and a CRL", () => {
    const dir = freshDir();
    const ca = run(["ca", "--out", dir]);
    expect(ca.status).toBe(0);
    expect(ca.text).toContain("thumbprint (x5t#S256): ");
    expect(statSync(join(dir, "ca.key")).mode & 0o777).toBe(0o600);
    const server = run([
      "server",
      "--out",
      dir,
      "--dns",
      "localhost",
      "--ip",
      "127.0.0.1",
    ]);
    expect(server.status).toBe(0);
    const client = run([
      "client",
      "--out",
      dir,
      "--name",
      "billing-api",
      "--uri",
      "spiffe://example.test/ns/dev/sa/billing-api",
    ]);
    expect(client.status).toBe(0);
    const pem = readFileSync(join(dir, "billing-api.pem"), "utf8");
    expect(client.text).toContain(thumbprintOf(pem));
    const parsed = new X509Certificate(pem);
    expect(parsed.subjectAltName).toBe(
      "URI:spiffe://example.test/ns/dev/sa/billing-api",
    );
    expect(
      parsed.checkIssued(
        new X509Certificate(readFileSync(join(dir, "ca.pem"))),
      ),
    ).toBe(true);
    expect(statSync(join(dir, "billing-api.key")).mode & 0o777).toBe(0o600);
    // No signing requests or extension files are left behind.
    expect(existsSync(join(dir, "billing-api.csr"))).toBe(false);
    const crl = run([
      "crl",
      "--out",
      dir,
      "--revoke",
      join(dir, "billing-api.pem"),
    ]);
    expect(crl.status).toBe(0);
    expect(readFileSync(join(dir, "ca.crl"), "utf8")).toContain(
      "BEGIN X509 CRL",
    );
  });

  it("never overwrites a CA or a certificate", () => {
    const dir = freshDir();
    expect(run(["ca", "--out", dir]).status).toBe(0);
    expect(run(["client", "--out", dir, "--name", "billing-api"]).status).toBe(
      0,
    );
    const caPem = readFileSync(join(dir, "ca.pem"), "utf8");
    const clientPem = readFileSync(join(dir, "billing-api.pem"), "utf8");
    const again = run(["ca", "--out", dir]);
    expect(again.status).toBe(1);
    expect(again.text).toContain("never overwritten");
    expect(run(["client", "--out", dir, "--name", "billing-api"]).status).toBe(
      1,
    );
    expect(readFileSync(join(dir, "ca.pem"), "utf8")).toBe(caPem);
    expect(readFileSync(join(dir, "billing-api.pem"), "utf8")).toBe(clientPem);
  });

  it("refuses usage errors with status 2", () => {
    const dir = freshDir();
    for (const args of [
      [],
      ["sign"],
      ["ca"],
      ["client", "--out", dir],
      ["crl", "--out", dir],
      ["server", "--out", join(dir, "empty")],
      ["ca", "--out", dir, "--days", "0"],
      ["ca", "--bogus"],
    ]) {
      expect(run(args).status, args.join(" ")).toBe(2);
    }
    expect(run(["--help"])).toMatchObject({ status: 0 });
  });
});
