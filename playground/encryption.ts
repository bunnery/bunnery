/**
 * The encryption corner of the playground: the page at `/playground/encryption`
 * (`encryption-page.ts`), where a message or a file is sent twice, in plain
 * text and encrypted with `@bunnery/encryption`, and shown as everybody on the
 * way has it, beside what the server read.
 *
 * - **The server** is an adapter of its own on a free port of 127.0.0.1, with
 *   `encryptedRoute()` on one route and the decryptor in one channel. Its key
 *   pair is made when the playground starts. The page gets the public key; the
 *   private one never leaves this file.
 * - **The way there** is this playground's adapter: everything under
 *   `/playground/encryption/wire/` is passed on to that server as it came, and
 *   kept, as a CDN or a gateway could. It has no key.
 * - **The page** encrypts in the browser (`encryption-browser.ts`, bundled on
 *   the first request), then asks `GET /playground/encryption/seen/:id` what
 *   was kept of its message. The last 40 are.
 */
import type { BunRequest } from "@bunnery/common";
import type { ServerWebSocket } from "bun";
import { Buffer } from "node:buffer";
import { join } from "node:path";
import {
  BunHttpAdapter,
  defineChannel,
  handleMultipartSingleFile,
  noopLogger,
  transformUploadOptions,
} from "@bunnery/common";
import { encryptedRoute } from "@bunnery/encryption/http";
import {
  createDecryptor,
  generateEncryptionKeys,
} from "@bunnery/encryption/server";
import { ENCRYPTION_BASE, openRoom, sealedRoom } from "./encryption-contract";
import { encryptionPage, MAX_FILE } from "./encryption-page";

/** Where everything that travels goes past. */
const WIRE = `${ENCRYPTION_BASE}/wire`;

/** The most that one request may hold: the file, and the form around it. */
const MAX_REQUEST = MAX_FILE + 64 * 1024;

/** How many exchanges are kept. */
const KEPT = 40;

/** How much of a message the page is shown. */
const SHOWN = 900;

/** A message as it went past. */
interface Passed {
  /** Which way it went. */
  to: "server" | "page";
  /** Its `Content-Type`; `null` for a WebSocket message. */
  type: string | null;
  /** Its bytes. */
  bytes: Uint8Array;
}

/** What the server read of a message. */
interface Read {
  /** The text of the message. */
  note: string;
  /** The file, when there was one. */
  file?: {
    /** Its name. */
    name: string;
    /** Its type. */
    type: string;
    /** Its size in bytes. */
    size: number;
    /** Its first characters, when it is text. */
    start?: string;
  };
}

/** One exchange: what went past, and what the server read. */
interface Exchange {
  /** Everything that went past, in order. */
  passed: Passed[];
  /** What the server read of the last message. */
  read?: Read;
  /** A piece of the file, to look for in what went past. */
  piece?: Uint8Array;
}

/** The encryption demo, mounted. */
export interface EncryptionDemo {
  /** Stops the demo's server. */
  stop: () => Promise<void>;
}

/** `bytes` as text, or `undefined` when it is not text. */
function asText(bytes: Uint8Array): string | undefined {
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    // eslint-disable-next-line no-control-regex -- control characters are what it looks for
    return /[\0-\x08\x0E-\x1F]/.test(text) ? undefined : text;
  } catch {
    return undefined;
  }
}

/** The beginning of a message as a person can look at it: its text, or a dot for each byte that is none. */
function shown(bytes: Uint8Array): string {
  const text =
    asText(bytes) ??
    Buffer.from(bytes.subarray(0, SHOWN))
      .toString("latin1")
      .replace(/\r\n|[^\x20-\x7E]/g, (one) => (one === "\r\n" ? one : "."));
  return text.length > SHOWN ? `${text.slice(0, SHOWN)}…` : text;
}

/** Whether what the server read of a message can be read in `bytes` too. */
function readable(bytes: Uint8Array, { read, piece }: Exchange): boolean {
  const all = Buffer.from(bytes);
  // A word of a letter or two is in any long random bytes.
  const text = asText(bytes) !== undefined;
  const has = (words: string): boolean =>
    (text || words.length >= 6) && all.includes(words);
  // JSON writes a quote or a letter such as "\n" in its own way.
  const lines = (read?.note ?? "").split(/\r?\n/).filter(Boolean);
  const note = lines.some(
    (line) => has(line) || has(JSON.stringify(line).slice(1, -1)),
  );
  const name = read?.file !== undefined && has(read.file.name);
  return (
    note || name || (piece !== undefined && all.includes(Buffer.from(piece)))
  );
}

/** Mounts the page, the way there and what was seen on it, and starts the demo's server. */
export async function mountEncryptionDemo(
  app: BunHttpAdapter,
): Promise<EncryptionDemo> {
  const exchanges = new Map<string, Exchange>();

  /** The exchange `id`, made when it is new. */
  function exchange(id: string): Exchange {
    const known = exchanges.get(id);
    if (known !== undefined) return known;
    const made: Exchange = { passed: [] };
    exchanges.set(id, made);
    for (const old of exchanges.keys()) {
      if (exchanges.size <= KEPT) break;
      exchanges.delete(old);
    }
    return made;
  }

  /* ---- The server: the only place with the private key ---- */

  const keys = generateEncryptionKeys({ id: "playground" });
  const decryptor = createDecryptor({ keys: keys.privateKey });
  const server = new BunHttpAdapter(0, { logger: noopLogger });

  const files = transformUploadOptions({
    storageType: "memory",
    // A file of exactly `fileSize` bytes is refused too.
    limits: { fileSize: MAX_FILE + 1 },
  });

  /** The route, the same for both ways: it reads an ordinary form. */
  const receive = async (req: BunRequest): Promise<Read> => {
    const { file, body } = await handleMultipartSingleFile(req, "file", files);
    const read: Read = { note: typeof body.note === "string" ? body.note : "" };
    const kept = exchange(String(req.params.id));
    if (file !== undefined) {
      const start = asText(file.buffer.subarray(0, 200));
      read.file = {
        name: file.originalFilename,
        type: file.mimetype,
        size: file.size,
        ...(start === undefined ? {} : { start }),
      };
      if (file.size >= 8) kept.piece = file.buffer.subarray(0, 24);
    }
    kept.read = read;
    return read;
  };
  server.post(`${WIRE}/plain/:id`, async (req, res) => {
    res.json({ received: await receive(req) });
  });
  server.post(
    `${WIRE}/encrypted/:id`,
    encryptedRoute(decryptor, { maxBytes: MAX_REQUEST }),
    async (req, res) => {
      res.json({ received: await receive(req) });
    },
  );

  const open = defineChannel(openRoom);
  const sealed = defineChannel(sealedRoom);
  /** The channels' handler, the same for both. */
  const say = (
    ws: { data: { params: { id: string } } },
    { text }: { text: string },
  ): { text: string } => {
    exchange(ws.data.params.id).read = { note: text };
    return { text: `The server got: ${text}` };
  };
  server.ws(open.path, open.checks(), open.handler({ say }));
  server.ws(
    sealed.path,
    sealed.checks(),
    sealed.handler({ say }, { decryptor }),
  );
  const { port } = await server.listen(0, "127.0.0.1");

  /* ---- The way there: passes everything on, and keeps a copy ---- */

  app
    .post(`${WIRE}/:way/:id`, async (req, res) => {
      const { request } = req;
      if (Number(request.headers.get("content-length")) > MAX_REQUEST) {
        res.status(413).json({ error: "The file is over 1 MB" });
        return;
      }
      const type = request.headers.get("content-type");
      const body = await req.webRequest().bytes();
      const { passed } = exchange(String(req.params.id));
      passed.push({ to: "server", type, bytes: body });
      const reply = await fetch(`http://127.0.0.1:${port}${req.path}`, {
        method: "POST",
        headers: type === null ? {} : { "content-type": type },
        body,
      });
      const bytes = await reply.bytes();
      const answered = reply.headers.get("content-type");
      passed.push({ to: "page", type: answered, bytes });
      res
        .status(reply.status)
        .setHeader("content-type", answered ?? "application/octet-stream")
        .send(bytes);
    })
    .describe({ hidden: true });

  /** The socket to the server of each page's socket, and what waits for it to open. */
  const onward = new WeakMap<
    ServerWebSocket<unknown>,
    {
      /** The socket to the server. */
      socket: WebSocket;
      /** What the page sent before it was open. */
      waiting: (string | Uint8Array<ArrayBuffer>)[];
    }
  >();
  app.ws(`${WIRE}/:way/:id`, {
    perMessageDeflate: false,
    open(ws) {
      const { way, id } = ws.data.params as Record<"way" | "id", string>;
      const socket = new WebSocket(
        `ws://127.0.0.1:${port}${WIRE}/${way}/${id}`,
      );
      socket.binaryType = "arraybuffer";
      const waiting: (string | Uint8Array<ArrayBuffer>)[] = [];
      onward.set(ws, { socket, waiting });
      socket.onopen = () => {
        for (const data of waiting.splice(0)) socket.send(data);
      };
      socket.onmessage = ({ data }: MessageEvent<string | ArrayBuffer>) => {
        const bytes =
          typeof data === "string" ? Buffer.from(data) : new Uint8Array(data);
        exchange(id).passed.push({ to: "page", type: null, bytes });
        if (ws.readyState === 1)
          ws.send(typeof data === "string" ? data : bytes);
      };
      socket.onclose = ({ code, reason }) => {
        // 1006 means "cut off": it cannot be sent, only done.
        if (code === 1006) ws.terminate();
        else ws.close(code, reason);
      };
    },
    message(ws, data) {
      const { id } = ws.data.params as Record<"way" | "id", string>;
      const bytes = new Uint8Array(Buffer.from(data as string));
      exchange(id).passed.push({ to: "server", type: null, bytes });
      const on = onward.get(ws);
      const sent = typeof data === "string" ? data : bytes;
      if (on?.socket.readyState === 1) on.socket.send(sent);
      else on?.waiting.push(sent);
    },
    close(ws) {
      onward.get(ws)?.socket.close();
    },
  });

  /* ---- The page ---- */

  app
    .get(`${ENCRYPTION_BASE}/seen/:id`, (req, res) => {
      const kept = exchanges.get(String(req.params.id));
      if (kept?.read === undefined) {
        res.status(404).json({ error: "Nothing is kept of that message" });
        return;
      }
      const last = (to: Passed["to"]) => {
        const leg = kept.passed.findLast((each) => each.to === to);
        return leg === undefined
          ? null
          : {
              type: leg.type,
              size: leg.bytes.length,
              shown: shown(leg.bytes),
              readable: readable(leg.bytes, kept),
            };
      };
      res.json({ there: last("server"), back: last("page"), read: kept.read });
    })
    .describe({ hidden: true });

  /** The browser's half, built once. */
  let script: Promise<string> | undefined;
  const build = async (): Promise<string> => {
    const { outputs } = await Bun.build({
      entrypoints: [join(import.meta.dir, "encryption-browser.ts")],
      target: "browser",
      minify: true,
    });
    return outputs[0].text();
  };
  app
    .get(`${ENCRYPTION_BASE}/app.js`, async (_req, res) => {
      script ??= build();
      res.type("js").send(await script);
    })
    .describe({ hidden: true });

  app
    .get(ENCRYPTION_BASE, (_req, res) => {
      const nonce = crypto.randomUUID();
      res
        .setHeader("cache-control", "no-store")
        .setHeader(
          "content-security-policy",
          `default-src 'none'; script-src 'self' 'nonce-${nonce}'; style-src 'nonce-${nonce}'; connect-src 'self'; base-uri 'none'; form-action 'none'`,
        )
        .type("html")
        .send(encryptionPage(keys.publicKey, nonce));
    })
    .describe({ hidden: true });

  return { stop: () => server.close() };
}
