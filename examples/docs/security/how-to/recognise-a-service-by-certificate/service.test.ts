import { X509Certificate } from "node:crypto";
import { afterAll, expect, test } from "bun:test";
import { testCa } from "@bunnery/common/mtls/testing";
import { makeApp } from "./app";

// A throwaway authority, made with openssl: the reports
// service's old and new certificates, and a stranger's.
const ca = testCa({ name: "Example internal CA" });
const old = ca.client("reports-2026");
const next = ca.client("reports-2027");
const stranger = ca.client("someone-else");
afterAll(() => ca.cleanup());

const thumbprint = (pem: { thumbprint: string }) =>
  `x5t#S256:${pem.thumbprint}`;

// Four calls from one address, with a certificate or none.
type App = ReturnType<typeof makeApp>;
async function fourCalls(app: App, pem?: string) {
  const statuses = [];
  for (let i = 0; i < 4; i++) {
    const response = await app.fetch("/numbers", {
      remoteAddress: "192.0.2.10",
      // As the mTLS front would hand it on.
      clientCertificate: pem ? new X509Certificate(pem) : undefined,
    });
    statuses.push(response.status);
  }
  return statuses;
}

const passed = [200, 200, 200, 200];
const limited = [200, 200, 200, 429];

test("the service is not limited; others are", async () => {
  const list = [thumbprint(old)];
  expect(await fourCalls(makeApp(list), old.cert)).toEqual(passed);
  const strangers = await fourCalls(makeApp(list), stranger.cert);
  expect(strangers).toEqual(limited);
  expect(await fourCalls(makeApp(list))).toEqual(limited);
});

test("while it is replaced, both certificates work", async () => {
  const both = [thumbprint(old), thumbprint(next)];
  const app = makeApp(both);
  expect(await fourCalls(app, old.cert)).toEqual(passed);
  expect(await fourCalls(app, next.cert)).toEqual(passed);
});

test("after it, only the new one", async () => {
  const app = makeApp([thumbprint(next)]);
  expect(await fourCalls(app, next.cert)).toEqual(passed);
  // The old one is a stranger's now: limited.
  expect(await fourCalls(app, old.cert)).toEqual(limited);
});
