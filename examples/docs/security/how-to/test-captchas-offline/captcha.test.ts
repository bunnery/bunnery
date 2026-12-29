import { afterAll, expect, test } from "bun:test";
import { fakeCaptchaVerifier } from "@bunnery/security/testing";
import { z } from "zod";
import { signupServer } from "./app";

// A stand-in for Cloudflare's verify address, on this
// machine. Each token gets the answer it is scripted for.
const fake = await fakeCaptchaVerifier({
  hostname: "localhost",
  tokens: {
    good: "pass",
    bad: "fail",
    spent: "duplicate",
    stale: "expired",
    "wrong-secret": "bad-secret",
    "server-error": "500",
    slow: "hang",
  },
});
const server = signupServer(fake.url("turnstile"));
afterAll(async () => {
  await server.stop(true);
  await fake.close();
});

const Problem = z.object({ code: z.string() });
async function signUp(token: string) {
  const body = new URLSearchParams({
    email: "ada@example.com",
    "cf-turnstile-response": token,
  });
  const url = new URL("/signup", server.url);
  const response = await fetch(url, { method: "POST", body });
  const text = await response.text();
  if (response.ok) return [response.status, text];
  const { code } = Problem.parse(JSON.parse(text));
  return [response.status, code];
}

test.each([
  ["bad", 403, "captcha_failed"],
  ["spent", 403, "captcha_failed"],
  ["stale", 403, "captcha_failed"],
  ["wrong-secret", 503, "captcha_unavailable"],
  ["server-error", 503, "captcha_unavailable"],
  ["slow", 503, "captcha_unavailable"],
])("a %s token: %d %s", async (token, status, code) => {
  expect(await signUp(token)).toEqual([status, code]);
});

test("a good token passes once", async () => {
  expect(await signUp("good")).toEqual([200, "Signed up!"]);
  const again = await signUp("good");
  expect(again).toEqual([403, "captcha_failed"]);
});

test("the stand-in got your secret and the token", () => {
  const call = fake.calls.find((c) => c.body.response === "good");
  expect(call?.body.secret).toBe("replace-me");
});
