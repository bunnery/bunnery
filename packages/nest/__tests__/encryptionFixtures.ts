/** What the `./encryption` tests share: an application, and a client of it that keeps what went between them. */
import type { EncryptedResponse } from "@bunnery/encryption";
import type { Decryptor } from "@bunnery/encryption/server";
import type {
  DynamicModule,
  INestApplication,
  ModuleMetadata,
} from "@nestjs/common";
import { createEncryptor, encryptedFetch } from "@bunnery/encryption";
import { generateEncryptionKeys } from "@bunnery/encryption/server";
import { Module } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { Buffer } from "node:buffer";
import { BunHttpAdapter } from "../lib/BunHttpAdapter";
import { DECRYPTOR, EncryptionModule } from "../lib/encryption";

/** The key pair of every application here, unless it has its own. */
export const KEYS = generateEncryptionKeys({ id: "nest" });

/** The content type of an encrypted message. */
export const MEDIA_TYPE = "application/vnd.bunnery.encrypted";
/** The header of a message without a body. */
export const MESSAGE_HEADER = "x-bunnery-encryption";

/** One exchange as anyone between the two sides sees it. */
export interface Wire {
  /** The request's method and path. */
  readonly line: string;
  /** The request as it was sent, to send it again. */
  readonly request: Request;
  /** The reply's headers. */
  readonly headers: Headers;
  /** Everything of both that can be read, as text. */
  readonly seen: Promise<string>;
}

/** A started application and its client. */
export interface Started {
  /** The application. */
  readonly app: INestApplication;
  /** Its adapter. */
  readonly adapter: BunHttpAdapter;
  /** Its decryptor. */
  readonly decryptor: Decryptor;
  /** `encryptedFetch()` on the application, for a path. */
  readonly call: (
    path: string,
    init?: RequestInit,
  ) => Promise<EncryptedResponse>;
  /** What went between them, in order. */
  readonly wire: Wire[];
}

/** What {@link start} takes beside the module. */
export interface StartOptions {
  /** Runs before the application is initialised. */
  readonly configure?: (app: INestApplication) => void;
  /** Changes a request on its way, as a proxy does. */
  readonly change?: (request: Request) => Request | Promise<Request>;
  /** The adapter. Default: a new one. */
  readonly adapter?: BunHttpAdapter;
  /** What answers the client, given the application's adapter. Default: the adapter. */
  readonly server?: (
    adapter: BunHttpAdapter,
  ) => (request: Request) => Promise<Response>;
  /** The options of `NestFactory.create()`. */
  readonly create?: Parameters<typeof NestFactory.create>[2];
  /** The public key the client has. Default: {@link KEYS}'s. */
  readonly publicKey?: string;
}

const apps: INestApplication[] = [];

/** Closes every application {@link start} made. */
export async function closeAll(): Promise<void> {
  await Promise.all(apps.splice(0).map((app) => app.close()));
}

/** A module of `metadata`, with `EncryptionModule` and {@link KEYS} unless it imports its own. */
export function moduleWith(
  metadata: ModuleMetadata,
  encryption: DynamicModule = EncryptionModule.forRoot({
    keys: KEYS.privateKey,
  }),
): new () => object {
  @Module({ ...metadata, imports: [encryption, ...(metadata.imports ?? [])] })
  class AppModule {}
  return AppModule;
}

/** Bytes as text that keeps every ASCII run. */
const latin1 = (bytes: ArrayBuffer): string =>
  Buffer.from(bytes).toString("latin1");

/** An application over `module`, initialised, without a socket. */
export async function start(
  module: new () => object,
  {
    configure,
    change = (request) => request,
    adapter = new BunHttpAdapter(0),
    server = (inner) => (request) => inner.fetch(request),
    create,
    publicKey = KEYS.publicKey,
  }: StartOptions = {},
): Promise<Started> {
  const app = await NestFactory.create(module, adapter, {
    logger: false,
    abortOnError: false,
    ...create,
  });
  apps.push(app);
  configure?.(app);
  await app.init();
  const wire: Wire[] = [];
  const serve = server(adapter);
  const send = encryptedFetch(createEncryptor({ publicKeys: publicKey }), {
    fetch: async (request) => {
      const { method, url } = request;
      const kept = request.clone() as Request;
      const sent = request.clone().arrayBuffer();
      const response = await serve(await change(request));
      const [mine, theirs] = response.body?.tee() ?? [null, null];
      const received = new Response(mine)
        .arrayBuffer()
        .catch(() => new ArrayBuffer(0));
      wire.push({
        line: `${method} ${new URL(url).pathname}`,
        request: kept,
        headers: response.headers,
        seen: Promise.all([sent, received]).then(([a, b]) =>
          [
            JSON.stringify([...kept.headers, ...response.headers]),
            latin1(a),
            latin1(b),
          ].join("\n"),
        ),
      });
      const { status, headers } = response;
      return new Response(theirs, { status, headers });
    },
  });
  return {
    app,
    adapter,
    // Absent where a test has the module in a part of the application only.
    decryptor: (() => {
      try {
        return app.get<Decryptor>(DECRYPTOR, { strict: false });
      } catch {
        return undefined as unknown as Decryptor;
      }
    })(),
    wire,
    call: (path, init) => send(`http://shop.test${path}`, init),
  };
}

/** A JSON POST. */
export function json(value: unknown): RequestInit {
  return {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(value),
  };
}

/** A reply's status, whether it was encrypted, and its body. */
export async function read(
  response: EncryptedResponse,
): Promise<[status: number, encrypted: boolean, body: unknown]> {
  const text = await response.text();
  let body: unknown = text;
  try {
    body = JSON.parse(text);
  } catch {
    // Not JSON: the text itself.
  }
  return [response.status, response.encrypted, body];
}

/** The code of a refusal, or the reply's status when it is none. */
export async function refusalOf(
  response: EncryptedResponse,
): Promise<string | number> {
  const [status, encrypted, body] = await read(response);
  const { code } = new Object(body) as { code?: string };
  return encrypted || code === undefined ? status : `${status} ${code}`;
}

/** What `promise` rejects with. */
export const failureOf = (promise: Promise<unknown>): Promise<unknown> =>
  promise.then(
    () => "answered",
    (error: unknown) => error,
  );
