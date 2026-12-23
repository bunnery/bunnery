/**
 * `secureAdmin` on a public bind with client certificates, over real TLS
 * handshakes: a client with no certificate, or one signed by another CA, is
 * refused; one signed by the listener's `ca` is served. `rejectUnauthorized`
 * left unset is enforced. The certificates are made for the run with
 * `openssl` in a temporary directory; without `openssl` the file skips
 * visibly.
 */
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { secureAdmin } from "../../lib/control/index";
import { testApi } from "./helpers";

const openssl = Bun.which("openssl");
let dir = "";

function run(...args: string[]): void {
  const result = Bun.spawnSync([openssl!, ...args], { cwd: dir });
  if (result.exitCode !== 0)
    throw new Error(`openssl ${args[0]}: ${result.stderr.toString()}`);
}

/** A CA, and a leaf it signs with the given extensions. */
function makeCa(name: string): void {
  run(
    "req",
    "-x509",
    "-newkey",
    "ec",
    "-pkeyopt",
    "ec_paramgen_curve:P-256",
    "-nodes",
    "-keyout",
    `${name}.key`,
    "-out",
    `${name}.pem`,
    "-days",
    "1",
    "-subj",
    `/CN=${name}`,
  );
}
function makeLeaf(name: string, ca: string, extensions: string): void {
  writeFileSync(join(dir, `${name}.ext`), extensions);
  run(
    "req",
    "-newkey",
    "ec",
    "-pkeyopt",
    "ec_paramgen_curve:P-256",
    "-nodes",
    "-keyout",
    `${name}.key`,
    "-out",
    `${name}.csr`,
    "-subj",
    `/CN=${name}`,
  );
  run(
    "x509",
    "-req",
    "-in",
    `${name}.csr`,
    "-CA",
    `${ca}.pem`,
    "-CAkey",
    `${ca}.key`,
    "-CAcreateserial",
    "-out",
    `${name}.pem`,
    "-days",
    "1",
    "-extfile",
    `${name}.ext`,
  );
}
const read = (name: string): Promise<string> =>
  Bun.file(join(dir, name)).text();

describe.skipIf(openssl === null)(
  "secureAdmin with client certificates",
  () => {
    beforeAll(() => {
      dir = mkdtempSync(join(tmpdir(), "bunnery-admin-tls-"));
      makeCa("ca");
      makeCa("other-ca");
      makeLeaf(
        "server",
        "ca",
        "subjectAltName=DNS:localhost,IP:127.0.0.1\nextendedKeyUsage=serverAuth\n",
      );
      makeLeaf("client", "ca", "extendedKeyUsage=clientAuth\n");
      makeLeaf("rogue", "other-ca", "extendedKeyUsage=clientAuth\n");
    });
    afterAll(() => {
      if (dir !== "") rmSync(dir, { recursive: true, force: true });
    });

    it("serves only clients whose certificate the listener's ca signed, rejectUnauthorized left unset", async () => {
      const { api } = testApi();
      const ca = await read("ca.pem");
      const admin = await secureAdmin({
        hostname: "0.0.0.0",
        port: 0,
        api,
        allowPublicBind: true,
        tls: {
          key: await read("server.key"),
          cert: await read("server.pem"),
          ca,
          requestCert: true,
        },
        logger: () => {},
      });
      const url = `https://127.0.0.1:${admin.port}${api.basePath}/meta`;
      const call = async (client?: string): Promise<number | "refused"> => {
        try {
          const tls =
            client === undefined
              ? { ca }
              : {
                  ca,
                  cert: await read(`${client}.pem`),
                  key: await read(`${client}.key`),
                };
          const response = await fetch(url, {
            headers: { "x-op": "alice" },
            tls,
            keepalive: false,
          });
          await response.arrayBuffer();
          return response.status;
        } catch {
          return "refused";
        }
      };
      try {
        expect(await call("client"), "a certificate the ca signed").toBe(200);
        expect(await call(), "no certificate").toBe("refused");
        expect(await call("rogue"), "a certificate another CA signed").toBe(
          "refused",
        );
      } finally {
        await admin.close();
      }
    });
  },
);
