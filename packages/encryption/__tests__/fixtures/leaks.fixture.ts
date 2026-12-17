/**
 * The program `leaks.test.ts` runs in production mode, where @bunnery/common
 * logs: it sends a secret through every outcome a request can have, encrypted
 * or (`plain`, the control) not, and writes what could be seen on the way to a
 * file. Its output is the server's log.
 */
import type { RouterErrorMiddlewareHandler } from "@bunnery/common";
import { Buffer } from "node:buffer";
import process from "node:process";
import { BunHttpAdapter, requestParsing, validate } from "@bunnery/common";
import { type } from "arktype";
import * as v from "valibot";
import * as yup from "yup";
import { z } from "zod";
import { createEncryptor, encryptedFetch } from "../../lib";
import { encryptedRoute, memoryReplayStore } from "../../lib/http";
import { createDecryptor } from "../../lib/server";
import { pair } from "../helpers";

const [mode, secret, reply, query, output] = process.argv.slice(2);
const encrypted = mode === "encrypted";

/** What went between the two sides, as text. */
const wire: string[] = [];
/** Every error an error handler saw, with its causes and fields. */
const errors: string[] = [];
/** One app's outcomes: each one's name, status and whether the client read it encrypted; `null` when the reply broke off. */
type Outcomes = Record<string, [status: number, encrypted: boolean] | null>;
/** The outcomes without an error handler, then with one. */
const passes: Outcomes[] = [];

/** Bytes as text that keeps every ASCII run. */
const text = (bytes: ArrayBuffer): string =>
  Buffer.from(bytes).toString("latin1");

/** An app with a route for every outcome, which parses bodies at once or leaves that to its routes. */
function makeApp(
  withErrorHandler: boolean,
  parsesLater = false,
  change: (request: Request) => Request = (request) => request,
) {
  const { privateKey, publicKey } = pair();
  const adapter = new BunHttpAdapter(0, {
    request: {
      parseBody: !parsesLater && {
        maxContentLength: 20_000,
        contentTypes: { json: { maxContentLength: 5_000 } },
      },
    },
  });
  if (encrypted)
    adapter.use(
      encryptedRoute(createDecryptor({ keys: privateKey }), {
        replay: { store: memoryReplayStore() },
      }),
    );
  adapter.post("/ok", (_req, res) => {
    res.json({ reply });
  });
  adapter.post("/stream", (_req, res) => {
    res.type("text/event-stream");
    res.write(`data: ${reply}\n\n`);
    void res.end();
  });
  const shape = { card: { number: 1 } };
  const schemas = {
    zod: z.strictObject({ card: z.strictObject({ number: z.number() }) }),
    zodEnum: z.object({ card: z.object({ number: z.enum(["a", "b"]) }) }),
    valibot: v.object({ card: v.object({ number: v.number() }) }),
    arktype: type({ card: { number: "'visa'" } }),
    yup: yup.object({
      card: yup.object({ number: yup.number().required() }).required(),
    }),
  };
  for (const [name, body] of Object.entries(schemas))
    adapter.post(`/validate/${name}`, validate({ body }), (_req, res) => {
      res.json(shape);
    });
  adapter.post("/throws", () => {
    throw new Error("the payment service is down", {
      cause: new Error("timeout"),
    });
  });
  adapter.post("/throws-late", (_req, res) => {
    res.write(reply);
    throw new Error("half way");
  });
  adapter.post("/upload", async (req, res) => {
    const { fields, files } = await req.getMultiParts({
      limits: { fileSize: 1_000 },
    });
    res.json([fields, files.size]);
  });
  adapter.post("/later", async (req, res) => {
    await req.parseBody(true);
    res.json({ reply });
  });
  adapter.post(
    "/later-by-option",
    requestParsing({ parseBody: true }),
    (_req, res) => {
      res.json({ reply });
    },
  );
  // What encryptedRoute() would let through, if it passed a parser's error on.
  adapter.post("/reparse", async (req) => {
    await req.replaceBody(
      new TextEncoder().encode(`${secret} is not JSON`),
      "application/json",
    );
  });
  if (withErrorHandler)
    adapter.use(((error: unknown, _req, _res, next) => {
      errors.push(
        Bun.inspect(error, { depth: 10 }),
        JSON.stringify(Object.entries(new Object(error))),
        error instanceof Error ? error.message : String(error),
      );
      next(error as Error);
    }) satisfies RouterErrorMiddlewareHandler);
  const transport = async (request: Request): Promise<Response> => {
    wire.push(
      `${request.method} ${request.url} ${JSON.stringify([...request.headers])}`,
      text(await request.clone().arrayBuffer()),
    );
    const response = await adapter.fetch(change(request));
    wire.push(
      `${response.status} ${JSON.stringify([...response.headers])}`,
      await response
        .clone()
        .arrayBuffer()
        .then(text, () => ""),
    );
    return response;
  };
  return {
    adapter,
    call: encrypted
      ? encryptedFetch(createEncryptor({ publicKeys: publicKey }), {
          fetch: transport,
        })
      : async (url: string, init: RequestInit) =>
          Object.assign(await transport(new Request(url, init)), {
            encrypted: false,
          }),
  };
}

for (const withErrorHandler of [false, true]) {
  const outcomes: Outcomes = {};
  passes.push(outcomes);
  const { adapter, call } = makeApp(withErrorHandler);
  const later = makeApp(withErrorHandler, true).call;
  const changed = makeApp(withErrorHandler, false, (request) =>
    encrypted ? new Request(`${request.url}&more=1`, request) : request,
  ).call;
  const post = async (
    name: string,
    path: string,
    body: string | FormData,
    contentType: string | null = "application/json",
    send = call,
  ) => {
    try {
      const response = await send(`http://x${path}`, {
        method: "POST",
        body,
        ...(contentType === null
          ? {}
          : { headers: { "Content-Type": contentType } }),
      });
      await response.text();
      outcomes[name] = [response.status, response.encrypted];
    } catch {
      outcomes[name] = null;
    }
  };
  const body = JSON.stringify({ card: { number: secret } });
  await post("success", "/ok", body);
  await post("a stream", "/stream", body);
  for (const name of ["zod", "zodEnum", "valibot", "arktype", "yup"])
    await post(`validation: ${name}`, `/validate/${name}`, body);
  // The secret as a key no schema knows.
  await post(
    "validation: an unknown key",
    "/validate/zod",
    JSON.stringify({ card: { number: 1, [secret]: 1 }, [secret]: 1 }),
  );
  await post("a thrown handler", "/throws", body);
  await post("a handler that throws half way", "/throws-late", body);
  await post("no such route", "/nothing", body);
  const asked = `?q=${query}`;
  await post("a thrown handler, with a query", `/throws${asked}`, body);
  await post("JSON that does not parse, with a query", `/ok${asked}`, "{");
  await post("another query", `/ok${asked}`, body, undefined, changed);
  await post("JSON that does not parse", "/ok", `${secret} is not JSON`);
  await post("JSON cut short", "/ok", `{"card":"${secret}`);
  for (const path of ["/later", "/later-by-option"])
    for (const [kind, text] of [
      ["a word", `${secret} is not JSON`],
      ["cut short", `{"card":"${secret}" ${secret}`],
    ])
      await post(`${path}: ${kind}`, path, text, undefined, later);
  await post("a body too large", "/ok", JSON.stringify(secret.repeat(400)));
  await post(
    "an upload that does not parse",
    "/upload",
    `--x\r\nContent-Disposition: form-data; name="${secret}"\r\n\r\n${secret}`,
    "multipart/form-data; boundary=x",
  );
  const form = new FormData();
  form.append("card", secret);
  form.append("scan", new File([secret], `${secret}.txt`));
  await post("an upload", "/upload", form, null);
  form.append("more", new File([secret.repeat(200)], `${secret}.pdf`));
  await post("an upload too large", "/upload", form, null);
  if (!encrypted) await post("a parser's error", "/reparse", "{}");
  if (encrypted) {
    const response = await adapter.fetch("/ok", {
      method: "POST",
      headers: { "Content-Type": "application/vnd.bunnery.encrypted" },
      body: "BX",
    });
    outcomes["a damaged message"] = [response.status, false];
  }
}
// The log's own control: what it would look like if the secret reached it.
if (mode === "control") {
  const adapter = new BunHttpAdapter();
  adapter.get("/", () => {
    throw new Error(`refused ${secret} ${reply} ${query}`);
  });
  await adapter.fetch("/");
}
await Bun.write(output, JSON.stringify({ wire, errors, passes }));
