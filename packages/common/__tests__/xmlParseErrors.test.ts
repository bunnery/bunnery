import type { RouterErrorMiddlewareHandler } from "../lib/types/general";
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { BunHttpAdapter } from "../lib/BunHttpAdapter";

/**
 * A body declared XML that does not parse is answered as one declared JSON is:
 * a 400 with body-parser's `type`, before any route runs.
 */

/** An app that answers what a route, or the error handlers, made of a body. */
function appOf(retainBuffer: boolean) {
  const app = new BunHttpAdapter(0, { request: { retainBuffer } });
  app.post("/e", (req, res) => res.json({ body: req.body ?? null }));
  app.setErrorHandler(((err, _req, res, _next) => {
    const { name, message, status, type, body } = err as Error &
      Record<string, unknown>;
    res.status(status as number).json({ name, message, type, body });
  }) satisfies RouterErrorMiddlewareHandler);
  return app;
}

/** The status and body `app` answers `body` with, sent as `type`. */
async function post(url: string, body: string, type?: string) {
  const response = await fetch(url, {
    method: "POST",
    headers: type === undefined ? {} : { "content-type": type },
    body: new TextEncoder().encode(body),
  });
  return [response.status, (await response.json()) as object] as const;
}

describe.each([
  ["read with its bytes", true],
  ["read without them", false],
])("a body declared XML, %s", (_name, retainBuffer) => {
  const app = appOf(retainBuffer);
  let url = "";
  beforeAll(async () => {
    const server = await app.listen(0);
    url = `http://localhost:${server.port}/e`;
  });
  afterAll(async () => {
    await app.close();
  });

  const unparsable: [string, string, string, string][] = [
    [
      "a cut-off tag",
      "<a",
      "Unexpected end of XML inside a start tag",
      "application/xml",
    ],
    ["plain text", "hello", "No XML element found", "text/xml"],
    ["white space", "  ", "No XML element found", "application/soap+xml"],
    [
      "60,000 levels",
      "<a>".repeat(60_000),
      "The XML is nested too deeply",
      "application/xml; charset=utf-8",
    ],
  ];
  it.each(unparsable)(
    "%s is refused with a 400",
    async (_label, xml, message, type) => {
      const [status, answer] = await post(url, xml, type);
      expect(status).toBe(400);
      expect(answer).toEqual({
        name: "SyntaxError",
        message,
        type: "entity.parse.failed",
        ...(retainBuffer ? { body: xml } : {}),
      });
    },
  );

  it.each([
    ["<a>1</a>", { a: 1 }],
    ["﻿<a>1</a>", { a: 1 }],
    [
      `<?xml version="1.0"?><!DOCTYPE a><!-- c --><q:a xmlns:q="u"><b><![CDATA[<x>]]></b></q:a>`,
      undefined,
    ],
    // Elements still open at the end are closed there.
    ["<a><b>", undefined],
    // An end tag closes the element open there, whatever it names, as
    // fast-xml-parser's XMLParser reads it: the READMEs say so.
    ["<a></b>", { a: "" }],
    ["<a><b>1</c></a>", { a: { b: 1 } }],
  ])("%s still reaches the route", async (xml, parsed) => {
    const [status, answer] = await post(url, xml, "application/xml");
    expect(status).toBe(200);
    expect(answer).toEqual({ body: parsed ?? expect.any(Object) });
  });

  it("an empty one has no body, as before", async () => {
    expect(await post(url, "", "application/xml")).toEqual([
      200,
      { body: null },
    ]);
  });

  it("a body without a type is only tried as XML", async () => {
    const [status] = await post(url, "<a");
    expect(status).toBe(200);
  });
});

describe("a body replaceBody() put there", () => {
  it("is refused without its text, which may be a secret", async () => {
    const app = new BunHttpAdapter(0);
    app.use(async (req, _res, next) => {
      await req.replaceBody(
        new TextEncoder().encode("<secret-element"),
        "application/xml",
      );
      next();
    });
    app.post("/e", (_req, res) => res.send("routed"));
    app.use(((err, _req, res, _next) => {
      const { status, message, body } = err as Error & Record<string, unknown>;
      res.status(status as number).json({ message, body: body ?? null });
    }) satisfies RouterErrorMiddlewareHandler);
    const response = await app.fetch("/e", { method: "POST", body: "x" });
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      message: "Unexpected end of XML inside a start tag",
      body: null,
    });
  });
});
