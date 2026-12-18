/**
 * What the tests with `@bunnery/encryption` share: a key pair and its
 * decryptor, and a browser that sends encrypted requests through an adapter's
 * `fetch()`, keeps its cookies, and keeps each request as it went, to send a
 * copy of it.
 */
import type { BunHttpAdapter } from "@bunnery/common";
import type { EncryptedResponse } from "@bunnery/encryption";
import type { Decryptor } from "@bunnery/encryption/server";
import { createEncryptor, encryptedFetch } from "@bunnery/encryption";
import {
  createDecryptor,
  generateEncryptionKeys,
} from "@bunnery/encryption/server";
import { ORIGIN } from "./helpers";

/** What an adapter's `fetch()` takes: Bun's `Request`, which the DOM's lacks members of in these types. */
type Input = Parameters<BunHttpAdapter["fetch"]>[0];

/** A request as it was sent: its address, and a copy of it to send again. */
export interface Sent {
  /** Its address. */
  readonly url: string;
  /** A new copy of it. */
  readonly copy: () => Input;
}

/** The key pair of these tests. */
const KEYS = generateEncryptionKeys({ id: "auth" });

/** A decryptor of {@link KEYS}. */
export function decryptorOf(): Decryptor {
  return createDecryptor({ keys: KEYS.privateKey });
}

/** One answer, read. */
export interface Answer {
  /** The status. */
  readonly status: number;
  /** Whether it came encrypted (`EncryptedResponse.encrypted`); `false` for a plain one. */
  readonly encrypted: boolean;
  /** The body as JSON (`{}` for none), and its `code` for a refusal. */
  readonly json: Record<string, unknown>;
  /** The `Set-Cookie` lines. */
  readonly setCookies: string[];
}

/** Reads `response`. */
async function read(response: Response, encrypted: boolean): Promise<Answer> {
  const setCookies = response.headers.getSetCookie();
  const raw = await response.text();
  let json: Record<string, unknown> = {};
  try {
    json = (JSON.parse(raw) ?? {}) as Record<string, unknown>;
  } catch {
    // An empty body.
  }
  return { status: response.status, encrypted, json, setCookies };
}

/** A browser on `app`: encrypted and plain requests from `peer`, with one cookie jar. */
export function browserOn(app: BunHttpAdapter, peer = "203.0.113.7") {
  const jar = new Map<string, string>();
  const cookie = () => [...jar].map(([k, v]) => `${k}=${v}`).join("; ");
  /** Every encrypted request as it left, to send again. */
  const sent: Sent[] = [];
  const keep = (response: Response) => {
    for (const line of response.headers.getSetCookie()) {
      const [pair = "", ...attributes] = line.split(";");
      const at = pair.indexOf("=");
      const name = pair.slice(0, at).trim();
      const value = pair.slice(at + 1);
      if (value === "" || attributes.some((a) => /^\s*max-age=0\s*$/i.test(a)))
        jar.delete(name);
      else jar.set(name, value);
    }
  };
  const secureFetch = encryptedFetch(
    createEncryptor({ publicKeys: KEYS.publicKey }),
    {
      fetch: async (request) => {
        const kept = request.clone();
        sent.push({ url: request.url, copy: () => kept.clone() as Input });
        return await app.fetch(request as Input, { remoteAddress: peer });
      },
    },
  );
  const init = (
    method: string,
    body: unknown,
    extra: Record<string, string>,
  ) => {
    const text = body === undefined ? undefined : JSON.stringify(body);
    return {
      method,
      headers: {
        origin: ORIGIN,
        cookie: cookie(),
        ...(text === undefined ? {} : { "content-type": "application/json" }),
        ...extra,
      },
      ...(text === undefined ? {} : { body: text }),
    };
  };
  return {
    jar,
    cookie,
    sent,
    /** An encrypted request. */
    async secure(
      method: string,
      path: string,
      body?: unknown,
      headers: Record<string, string> = {},
    ): Promise<Answer> {
      const response: EncryptedResponse = await secureFetch(
        `${ORIGIN}${path}`,
        init(method, body, headers),
      );
      keep(response);
      return await read(response, response.encrypted);
    },
    /** The same request in plain text. */
    async plain(
      method: string,
      path: string,
      body?: unknown,
      headers: Record<string, string> = {},
    ): Promise<Answer> {
      const response = await app.fetch(`${ORIGIN}${path}`, {
        ...init(method, body, headers),
        remoteAddress: peer,
      });
      keep(response);
      return await read(response, false);
    },
    /** A copy of an encrypted request that went before, sent as it was. */
    async again(request: Sent): Promise<Answer> {
      const response = await app.fetch(request.copy(), {
        remoteAddress: peer,
      });
      return await read(response, false);
    },
  };
}
