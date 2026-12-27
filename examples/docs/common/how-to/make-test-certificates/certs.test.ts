import { afterAll, expect, test } from "bun:test";
import { BunHttpAdapter } from "@bunnery/common";
import { mtls } from "@bunnery/common/mtls";
import { testCa } from "@bunnery/common/mtls/testing";

// A CA of its own for this file, and certificates from it.
const ca = testCa();
const server = ca.server(); // for localhost and 127.0.0.1
const partner = ca.client("billing-api");
const revoked = ca.client("old-laptop");
const crl = ca.revoke(revoked);

const app = new BunHttpAdapter(0, {
  server: {
    tls: mtls({
      cert: server.cert,
      key: server.key,
      clientCa: ca.cert,
      crl,
    }),
  },
});
app.get("/hello", (_req, res) => res.send("hello"));
await app.listen(0, "127.0.0.1");
const url = `https://localhost:${app.listeningPort}/hello`;

afterAll(async () => {
  await app.close();
  ca.cleanup(); // deletes the CA's folder
});

type Client = ReturnType<typeof ca.client>;
const call = ({ cert, key }: Client) =>
  fetch(url, { tls: { ca: ca.cert, cert, key } });

test("a client of this CA gets in", async () => {
  const answer = await call(partner);
  expect(await answer.text()).toBe("hello");
});

test("a revoked client is refused", async () => {
  await expect(call(revoked)).rejects.toThrow();
});

test("a client of another CA is refused", async () => {
  // Two testCa() calls make two CAs that trust nothing else.
  const other = testCa();
  try {
    const stranger = other.client("billing-api");
    await expect(call(stranger)).rejects.toThrow();
  } finally {
    other.cleanup();
  }
});
