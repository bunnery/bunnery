/** What the tests of `./http` share: an app, its client, and what went between them. */
import type { Decryptor } from "../lib/server";
import type { EncryptedRouteOptions } from "../lib/http";
import { BunHttpAdapter } from "@bunnery/common";
import { createEncryptor, encryptedFetch } from "../lib";
import { MEDIA_TYPE } from "../lib/format";
import { encryptedRoute } from "../lib/http";
import { createDecryptor } from "../lib/server";
import { pair } from "./helpers";

/** One exchange as anyone between the two sides sees it. */
export interface Wire {
  /** The request's method and address. */
  readonly line: string;
  /** The request's headers. */
  readonly requestHeaders: Headers;
  /** The request's body. */
  readonly sent: Uint8Array<ArrayBuffer>;
  /** The reply's status. */
  readonly status: number;
  /** The reply's headers. */
  readonly replyHeaders: Headers;
  /** The reply's body, once it has been read. */
  readonly received: Promise<Uint8Array<ArrayBuffer>>;
}

/** An app with an encrypted part, and a client of it. */
export interface App {
  /** The server. */
  readonly adapter: BunHttpAdapter;
  /** Its decryptor. */
  readonly decryptor: Decryptor;
  /** Its public key. */
  readonly publicKey: string;
  /** `encryptedFetch()` on the app, for a path. */
  readonly call: (
    path: string,
    init?: RequestInit,
  ) => ReturnType<ReturnType<typeof encryptedFetch>>;
  /** What went between them, in order. */
  readonly wire: Wire[];
}

/** An app whose every route is encrypted, unless `options` is `null`. */
export function makeApp(
  options: EncryptedRouteOptions | null = {},
  adapter = new BunHttpAdapter(),
): App {
  const { privateKey, publicKey } = pair();
  const decryptor = createDecryptor({ keys: privateKey });
  if (options !== null) adapter.use(encryptedRoute(decryptor, options));
  const wire: Wire[] = [];
  const secureFetch = encryptedFetch(
    createEncryptor({ publicKeys: publicKey }),
    {
      fetch: async (request) => {
        const requestHeaders = new Headers(request.headers);
        const sent = new Uint8Array(await request.clone().arrayBuffer());
        const response = await adapter.fetch(request);
        const [mine, theirs] = response.body?.tee() ?? [null, null];
        wire.push({
          line: `${request.method} ${request.url}`,
          requestHeaders,
          sent,
          status: response.status,
          replyHeaders: response.headers,
          received: new Response(mine)
            .arrayBuffer()
            .then((bytes) => new Uint8Array(bytes)),
        });
        return new Response(theirs, {
          status: response.status,
          headers: response.headers,
        });
      },
    },
  );
  return {
    adapter,
    decryptor,
    publicKey,
    wire,
    call: (path, init) => secureFetch(`http://shop.test${path}`, init),
  };
}

/**
 * Queries that a browser, Bun or a parser could write in another way: with
 * characters that are escaped or not, empty parameters, and fragments.
 */
export const QUERIES: readonly string[] = [
  "?a=1&b=2",
  "?a=é",
  "?a=%C3%A9&b=%e9&c=%7e",
  "?a=日本&b=😀",
  "?a=b+c",
  "?a=b%20c",
  "?a=b c",
  "?a=b%2Bc",
  "?a=\"<>'`{}|\\^[]",
  "?a=%",
  "?a=%zz",
  "?a=\t1\n2",
  "?a=/../x",
  "?a=?b",
  "?a=%23",
  "?a=\uD800",
  "?a=",
  "?=&a",
  "?&&",
  "??",
  "?",
  "",
  "?a=1#part",
  "?#part",
];

/** A JSON POST. */
export function json(value: unknown): RequestInit {
  return {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(value),
  };
}

/** Whether a reply's headers say it is encrypted. */
export function isSealed(headers: Headers): boolean {
  return headers.get("Content-Type") === MEDIA_TYPE;
}
