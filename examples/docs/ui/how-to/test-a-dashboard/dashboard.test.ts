import { afterAll, describe, expect, test } from "bun:test";
import { z } from "zod";
import { makeApp } from "./app";

const { app, jobs } = makeApp();
afterAll(() => jobs.close());

const signedIn = { headers: { cookie: "session=ada" } };
const Config = z.object({
  title: z.string(),
  apiBase: z.string(),
  brand: z.object({ name: z.string() }),
});

function configOf(html: string) {
  const json = /<script type="application\/json"[^>]*>([^<]*)</.exec(html);
  return Config.parse(JSON.parse(json?.[1] ?? "{}"));
}

describe("the jobs dashboard", () => {
  test("serves its page to a signed-in admin", async () => {
    const page = await app.fetch("/admin/jobs/", signedIn);
    expect(page.status).toBe(200);
    expect(page.headers.get("content-type")).toStartWith("text/html");
    const config = configOf(await page.text());
    expect(config.apiBase).toBe("/admin/jobs-api");
    expect(config.brand.name).toBe("Acme");
  });

  test("sends its security headers", async () => {
    const page = await app.fetch("/admin/jobs/", signedIn);
    const policy = page.headers.get("content-security-policy") ?? "";
    expect(policy).toContain("default-src 'self'");
    expect(policy).toContain("frame-ancestors 'none'");
    expect(page.headers.get("x-content-type-options")).toBe("nosniff");
  });

  test("sends a signed-out visitor to sign in", async () => {
    // What a browser sends when someone opens the address.
    const navigate = { headers: { "sec-fetch-mode": "navigate" } };
    const page = await app.fetch("/admin/jobs/queues?state=dead", navigate);
    expect(page.status).toBe(303);
    expect(page.headers.get("location")).toBe(
      "/login?returnTo=%2Fadmin%2Fjobs%2Fqueues%3Fstate%3Ddead",
    );
  });

  test("answers a script with the problem, not a redirect", async () => {
    const page = await app.fetch("/admin/jobs/");
    expect(page.status).toBe(401);
  });

  test("refuses the API to a signed-out caller", async () => {
    const answer = await app.fetch("/admin/jobs-api/queues");
    expect(answer.status).toBe(401);
  });
});
