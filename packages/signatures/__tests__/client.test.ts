/**
 * `./client`'s middleware on a real `@bunnery/client` client, against a
 * fake server that runs `./server`'s checks on what arrives: signed
 * requests verify (a retry signed afresh), DPoP proofs bind to the token,
 * and a digest matches the body. Each has a control that fails.
 */
import type { ClientMiddleware } from "@bunnery/client";
import { createClient } from "@bunnery/client";
import { describe, expect, it } from "bun:test";
import { jwkThumbprint } from "../lib";
import { dpop, signRequests, withContentDigest } from "../lib/client";
import {
  memoryReplayStore,
  verifyContentDigest,
  verifyDpopProof,
  verifyRequestSignature,
} from "../lib/server";
import {
  freshPair,
  rfcEd25519Private,
  rfcEd25519Public,
} from "./fixtures/keys";

interface Routes {
  "POST /orders": {
    body: { id: number };
    responses: { 200: { code: string } };
  };
  "GET /orders/:id": {
    params: { id: string };
    responses: { 200: { code: string } };
  };
}

const ORIGIN = "https://api.example.com";

/** What a server answered: `ok`, or the refusal's code. */
type Check = (request: Request, body: Uint8Array) => string;

/** A fetch that runs `check` on each request and answers its verdict. */
function server(check: Check, seen: Request[] = []) {
  return async (request: Request) => {
    // clone() is typed with Node's Request here, which lacks Bun's members.
    seen.push(request.clone() as unknown as Request);
    const body = new Uint8Array(await request.arrayBuffer());
    return Response.json({ code: check(request, body) });
  };
}

/** The request-signature check, with a replay store. */
function signatureCheck(): Check {
  const replay = memoryReplayStore();
  return (request, body) => {
    const result = verifyRequestSignature(
      {
        method: request.method,
        url: request.url,
        headers: request.headers,
        body,
      },
      {
        alg: "ed25519",
        keys: (id) => (id === "k1" ? rfcEd25519Public() : undefined),
        tag: "partner",
      },
    );
    if (!result.ok) return result.code;
    return replay.claim(`sig:k1:${result.nonce}`, result.nonceTtlMs)
      ? "ok"
      : "signature-replay";
  };
}

/** The code a call answered. */
async function code(
  call: Promise<{ ok: boolean; data?: unknown }>,
): Promise<string> {
  const result = await call;
  return (result.data as { code: string }).code;
}

describe("signRequests", () => {
  it("signs each request as sent, so the server's check passes", async () => {
    const api = createClient<Routes>({
      baseUrl: ORIGIN,
      fetch: server(signatureCheck()),
      middleware: [
        signRequests({
          alg: "ed25519",
          key: await rfcEd25519Private(),
          keyId: "k1",
          tag: "partner",
        }),
      ],
    });
    expect(await code(api.post("/orders", { body: { id: 1 } }))).toBe("ok");
    expect(await code(api.get("/orders/:id", { params: { id: "a b" } }))).toBe(
      "ok",
    );
  });

  it("signs every attempt afresh: a retry is not a replay", async () => {
    let calls = 0;
    const check = signatureCheck();
    const api = createClient<Routes>({
      baseUrl: ORIGIN,
      retry: { attempts: 1, baseMs: 1, maxMs: 1, jitter: 0, on: [503] },
      fetch: async (request) => {
        const body = new Uint8Array(await request.arrayBuffer());
        const verdict = check(request, body);
        calls++;
        return calls === 1
          ? new Response(null, { status: 503 })
          : Response.json({ code: verdict });
      },
      middleware: [
        signRequests({
          alg: "ed25519",
          key: await rfcEd25519Private(),
          keyId: "k1",
          tag: "partner",
        }),
      ],
    });
    expect(await code(api.get("/orders/:id", { params: { id: "1" } }))).toBe(
      "ok",
    );
    expect(calls).toBe(2);
  });

  it("negative control: a middleware after it that changes a covered header breaks the signature", async () => {
    const late: ClientMiddleware = async (ctx, next) => {
      ctx.request.headers.set("content-type", "text/plain");
      return next();
    };
    const api = createClient<Routes>({
      baseUrl: ORIGIN,
      fetch: server(signatureCheck()),
      middleware: [
        signRequests({
          alg: "ed25519",
          key: await rfcEd25519Private(),
          keyId: "k1",
          tag: "partner",
        }),
        late,
      ],
    });
    expect(await code(api.post("/orders", { body: { id: 1 } }))).toBe(
      "signature-invalid",
    );
  });
});

describe("dpop", () => {
  it("turns Bearer into DPoP, with a proof bound to the token and the key", async () => {
    const { pair } = await freshPair("P-256");
    const jkt = await jwkThumbprint(
      await crypto.subtle.exportKey("jwk", pair.publicKey),
    );
    const seen: Request[] = [];
    const api = createClient<Routes>({
      baseUrl: ORIGIN,
      auth: { token: "tok-1" },
      fetch: server((request) => {
        const authorization = request.headers.get("authorization");
        if (authorization !== "DPoP tok-1")
          return `authorization ${authorization}`;
        const result = verifyDpopProof(request.headers.get("dpop"), {
          method: request.method,
          url: request.url,
          accessToken: "tok-1",
          jkt,
        });
        return result.ok ? "ok" : result.code;
      }, seen),
      middleware: [dpop({ key: pair })],
    });
    expect(await code(api.post("/orders", { body: { id: 1 } }))).toBe("ok");
    expect(await seen[0]?.json()).toEqual({ id: 1 });
    expect(await code(api.get("/orders/:id", { params: { id: "1" } }))).toBe(
      "ok",
    );
  });

  it("sends a proof alone with no token, and another key is a mismatch", async () => {
    const { pair } = await freshPair("Ed25519");
    const { pair: other } = await freshPair("Ed25519");
    const jkt = await jwkThumbprint(
      await crypto.subtle.exportKey("jwk", other.publicKey),
    );
    const api = createClient<Routes>({
      baseUrl: ORIGIN,
      fetch: server((request) => {
        if (request.headers.has("authorization"))
          return "unexpected authorization";
        const alone = verifyDpopProof(request.headers.get("dpop"), {
          method: request.method,
          url: request.url,
        });
        if (!alone.ok) return alone.code;
        return (
          verifyDpopProof(request.headers.get("dpop"), {
            method: request.method,
            url: request.url,
            jkt,
          }).code ?? "ok"
        );
      }),
      middleware: [dpop({ key: pair })],
    });
    expect(await code(api.post("/orders", { body: { id: 1 } }))).toBe(
      "dpop-key-mismatch",
    );
  });
});

describe("withContentDigest", () => {
  it("adds a digest of the body as sent, and none without a body", async () => {
    const seen: Request[] = [];
    const api = createClient<Routes>({
      baseUrl: ORIGIN,
      fetch: server((request, body) => {
        const field = request.headers.get("content-digest");
        if (body.length === 0)
          return field === null ? "ok" : "unexpected digest";
        return verifyContentDigest(field, body) && field?.startsWith("sha-512=")
          ? "ok"
          : "signature-digest";
      }, seen),
      middleware: [withContentDigest({ algorithm: "sha-512" })],
    });
    expect(await code(api.post("/orders", { body: { id: 1 } }))).toBe("ok");
    expect(await code(api.get("/orders/:id", { params: { id: "1" } }))).toBe(
      "ok",
    );
    expect(seen).toHaveLength(2);
  });

  it("negative control: a body changed after it fails the digest", async () => {
    const swap: ClientMiddleware = async (ctx, next) => {
      ctx.request = new Request(ctx.request, { body: '{"id":2}' });
      return next();
    };
    const api = createClient<Routes>({
      baseUrl: ORIGIN,
      fetch: server((request, body) =>
        verifyContentDigest(request.headers.get("content-digest"), body)
          ? "ok"
          : "signature-digest",
      ),
      middleware: [withContentDigest(), swap],
    });
    expect(await code(api.post("/orders", { body: { id: 1 } }))).toBe(
      "signature-digest",
    );
  });

  it("refuses an algorithm it does not know when made", () => {
    expect(() => withContentDigest({ algorithm: "md5" as never })).toThrow(
      'the digest algorithm must be "sha-256" or "sha-512", not "md5"',
    );
  });
});
