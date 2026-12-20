/**
 * What the package hands to a request is the request's own. The cookie
 * secrets in force are one list for every request with the same
 * configuration (an empty one when no secret is set), and
 * `req.configuredCookieSecrets` used to return that list itself: a request
 * that pushed into it made every later request verify signed cookies with
 * its secret. Each case writes in one request and reads in another.
 */
import { describe, expect, it } from "bun:test";
import { signCookie } from "../lib";
import { BunRequest } from "../lib/BunRequest";
import { BunRouter } from "../lib/BunRouter";
import { testServer } from "./helpers";

/** A request built with `options`, as an adapter builds one. */
function request(options: Parameters<typeof BunRequest.init>[2]): BunRequest {
  return BunRequest.init(
    new Request("http://h/"),
    testServer,
    options,
  ) as BunRequest;
}

describe("req.configuredCookieSecrets", () => {
  const cases: [
    kind: string,
    options: Parameters<typeof BunRequest.init>[2],
    secrets: string[],
  ][] = [
    ["no secret configured", { parseBody: false }, []],
    [
      "a configured list",
      { parseBody: false, parseCookies: { secret: ["one", "two"] } },
      ["one", "two"],
    ],
  ];
  for (const [kind, options, secrets] of cases) {
    it(`${kind}: a write to the list one request reads reaches no request`, () => {
      const first = request(options);
      const read = first.configuredCookieSecrets as string[];
      read.push("added");
      read.unshift("first");
      expect(first.configuredCookieSecrets).toEqual(secrets);
      expect(request(options).configuredCookieSecrets).toEqual(secrets);
      expect(first.configuredCookieSecrets).not.toBe(
        first.configuredCookieSecrets,
      );
    });
  }

  it("a write in one request never makes another trust a cookie", async () => {
    const router = new BunRouter();
    router.get("/write", (req, res) => {
      (req.configuredCookieSecrets as string[]).push("chosen-by-a-client");
      res.json({});
    });
    router.get("/read", (req, res) => {
      res.json({
        secrets: req.configuredCookieSecrets,
        signed: req.signedCookies,
      });
    });
    await router.fetch("/write");
    const signed = signCookie("forged", "chosen-by-a-client");
    const read = await router.fetch("/read", {
      headers: { cookie: `sid=${encodeURIComponent(signed)}` },
    });
    expect(await read.json()).toEqual({ secrets: [], signed: {} });
  });
});
