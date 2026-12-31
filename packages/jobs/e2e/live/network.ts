/**
 * What only a real network can show, measured: a probe server to run on the
 * far side of a path (a VM, a container behind a platform's front end), and
 * probes to run from this side against it. Run by hand, before a release,
 * by somebody with somewhere to run the server. Nothing here reaches a
 * network unless it is pointed at one.
 *
 * ```text
 * bun network.ts serve [--port 8080] [--udp <port>]
 *     The probe server: /healthz, /idle?ms=N (a streamed answer that goes
 *     silent for N ms), /stream?count=N&everyMs=M (NDJSON lines, each
 *     stamped as sent), /ws (a WebSocket that never speaks first, and
 *     echoes), and with --udp a datagram echo.
 * bun network.ts probe --url <origin> [--udp <host:port>] [--max-idle-ms N] [--record <file>]
 *     Runs every probe against a probe server and prints the results as
 *     JSON (to --record too):
 *       idle       the longest silence a streamed answer survives, on a ladder
 *       buffering  whether a streamed answer arrives as it is sent, or held
 *       keepalive  how long a silent WebSocket stays open, and with pings
 *       h2c        whether the server answers HTTP/2's cleartext preface
 *       mtu        the largest datagram echoed whole       (needs --udp)
 *       udp-path   loss, reordering and duplication        (needs --udp)
 * bun network.ts h2c [--url <origin>]
 *     The h2c probe alone. With no --url it asks two Bun.serve started here,
 *     one default and one with `http2: true`: the local measurement.
 * bun network.ts selftest
 *     The script's own check, offline: the server on loopback, every probe
 *     against it, then against a proxy that holds streamed answers (which
 *     buffering must report) and one that cuts idle connections (which idle
 *     must report).
 * ```
 */
import process from "node:process";
import { parseArgs } from "node:util";
import { bufferingHttpProxy, idleCuttingProxy } from "../../lib/remote/testing";

/** A running probe server. */
export interface ProbeServer {
  /** Its origin, `http://<host>:<port>`. */
  readonly origin: string;
  /** The UDP echo's port, when one was asked for. */
  readonly udpPort?: number;
  /** Stops both. */
  readonly stop: () => Promise<void>;
}

/** Waits `ms`. */
async function pause(ms: number): Promise<void> {
  await new Promise<void>((resolve) => setTimeout(resolve, ms));
}

/** Reads an integer query parameter, clamped to `[0, max]`. */
function intParam(
  url: URL,
  name: string,
  fallback: number,
  max: number,
): number {
  const value = Number(url.searchParams.get(name) ?? fallback);
  return Number.isInteger(value) ? Math.min(Math.max(value, 0), max) : fallback;
}

/** The longest silence or stream the server will hold, in ms: an hour. */
const MAX_HOLD_MS = 3_600_000;

/** Starts the probe server. `udpPort` 0 picks one; `undefined` starts none. */
export async function serve(
  options: { hostname?: string; port?: number; udpPort?: number } = {},
): Promise<ProbeServer> {
  const encoder = new TextEncoder();
  const server = Bun.serve({
    hostname: options.hostname ?? "0.0.0.0",
    port: options.port ?? 8080,
    // A probe holds a request open on purpose: Bun's own idle timer off.
    idleTimeout: 0,
    fetch(request, srv) {
      const url = new URL(request.url);
      if (url.pathname === "/healthz") {
        return new Response("ok");
      }
      if (url.pathname === "/ws") {
        return srv.upgrade(request)
          ? undefined
          : new Response("upgrade", { status: 426 });
      }
      if (url.pathname === "/idle") {
        const ms = intParam(url, "ms", 1_000, MAX_HOLD_MS);
        // One byte now, so every hop has started the answer; then silence.
        const body = new ReadableStream<Uint8Array>({
          async start(controller) {
            controller.enqueue(encoder.encode(":\n"));
            await pause(ms);
            controller.enqueue(encoder.encode("done\n"));
            controller.close();
          },
        });
        return new Response(body, {
          headers: {
            "content-type": "text/event-stream",
            "cache-control": "no-store",
          },
        });
      }
      if (url.pathname === "/stream") {
        const count = intParam(url, "count", 8, 1_000);
        const everyMs = intParam(url, "everyMs", 250, 60_000);
        const body = new ReadableStream<Uint8Array>({
          async start(controller) {
            for (let i = 0; i < count; i += 1) {
              if (i > 0) {
                await pause(everyMs);
              }
              controller.enqueue(
                encoder.encode(
                  `${JSON.stringify({ i, sentAt: Date.now() })}\n`,
                ),
              );
            }
            controller.close();
          },
        });
        return new Response(body, {
          headers: {
            "content-type": "application/x-ndjson",
            "cache-control": "no-store",
          },
        });
      }
      return new Response("not found", { status: 404 });
    },
    websocket: {
      // Silent until spoken to; then it echoes.
      message(ws, message) {
        ws.send(message);
      },
      idleTimeout: 0,
      sendPings: false,
    },
  });
  let udp: Bun.udp.Socket<"buffer"> | undefined;
  if (options.udpPort !== undefined) {
    udp = await Bun.udpSocket({
      hostname: options.hostname ?? "0.0.0.0",
      port: options.udpPort,
      socket: {
        data(socket, data, port, address) {
          socket.send(data, port, address);
        },
      },
    });
  }
  return {
    origin: `http://${server.hostname}:${server.port}`,
    ...(udp === undefined ? {} : { udpPort: udp.port }),
    stop: async () => {
      udp?.close();
      await server.stop(true);
    },
  };
}

/** What the idle probe found. */
export interface IdleResult {
  /** The silences tried, in ms, each with whether the answer survived it. */
  readonly ladder: readonly {
    ms: number;
    survived: boolean;
    detail?: string;
  }[];
  /** The longest silence survived, in ms, or `null` when none was. */
  readonly longestSurvivedMs: number | null;
}

/** Holds a streamed answer silent for each rung; stops at the first that is cut. */
export async function probeIdle(
  origin: string,
  ladder: readonly number[],
): Promise<IdleResult> {
  const results: { ms: number; survived: boolean; detail?: string }[] = [];
  for (const ms of ladder) {
    try {
      const response = await fetch(`${origin}/idle?ms=${ms}`, {
        signal: AbortSignal.timeout(ms + 30_000),
      });
      const text = await response.text();
      const survived = response.ok && text.endsWith("done\n");
      results.push({
        ms,
        survived,
        ...(survived
          ? {}
          : { detail: `status ${response.status}, ${text.length} bytes` }),
      });
    } catch (error) {
      results.push({ ms, survived: false, detail: String(error) });
    }
    if (!results.at(-1)!.survived) {
      break;
    }
  }
  const survived = results.filter((rung) => rung.survived);
  return { ladder: results, longestSurvivedMs: survived.at(-1)?.ms ?? null };
}

/** What the buffering probe found. */
export interface BufferingResult {
  /** `"streams"` when lines arrive as sent, `"holds"` when they arrive together at the end, `"blocks"` between. */
  readonly verdict: "streams" | "holds" | "blocks";
  /** When each line arrived, in ms after the request, in order. */
  readonly arrivalsMs: readonly number[];
  /** How long the server took to send them all, in ms. */
  readonly sendSpanMs: number;
}

/**
 * Asks for `count` lines `everyMs` apart and times their arrival. Lines
 * that arrive within a fifth of the interval of each other came in one
 * read: one group is held, several groups for that many lines is blocks.
 */
export async function probeBuffering(
  origin: string,
  count = 8,
  everyMs = 250,
): Promise<BufferingResult> {
  const started = performance.now();
  const response = await fetch(
    `${origin}/stream?count=${count}&everyMs=${everyMs}`,
    {
      signal: AbortSignal.timeout(count * everyMs + 30_000),
    },
  );
  const reader = (response.body as ReadableStream<Uint8Array>).getReader();
  const decoder = new TextDecoder();
  const arrivalsMs: number[] = [];
  let pending = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    const at = performance.now() - started;
    pending += decoder.decode(value, { stream: true });
    let newline = pending.indexOf("\n");
    while (newline >= 0) {
      arrivalsMs.push(Math.round(at));
      pending = pending.slice(newline + 1);
      newline = pending.indexOf("\n");
    }
  }
  let groups = arrivalsMs.length === 0 ? 0 : 1;
  for (let i = 1; i < arrivalsMs.length; i += 1) {
    if ((arrivalsMs[i] ?? 0) - (arrivalsMs[i - 1] ?? 0) > everyMs / 5) {
      groups += 1;
    }
  }
  const verdict =
    groups >= count - 1 ? "streams" : groups <= 1 ? "holds" : "blocks";
  return { verdict, arrivalsMs, sendSpanMs: (count - 1) * everyMs };
}

/** What the keepalive probe found. */
export interface KeepaliveResult {
  /** Silent: how long it stayed open, in ms, and how it closed (`null` when it outlived the probe). */
  readonly silent: {
    openMs: number;
    close: { code: number; reason: string } | null;
  };
  /** With a text ping every `pingEveryMs`: the same. */
  readonly pinged: {
    openMs: number;
    close: { code: number; reason: string } | null;
    pingEveryMs: number;
  };
}

/** Opens a WebSocket to `/ws` and waits up to `limitMs` for it to close, pinging every `pingEveryMs` when given. */
async function holdSocket(
  origin: string,
  limitMs: number,
  pingEveryMs?: number,
): Promise<{ openMs: number; close: { code: number; reason: string } | null }> {
  const ws = new WebSocket(`${origin.replace(/^http/, "ws")}/ws`);
  await new Promise<void>((resolve, reject) => {
    ws.addEventListener("open", () => resolve(), { once: true });
    ws.addEventListener(
      "error",
      () => reject(new Error("the WebSocket did not open")),
      { once: true },
    );
  });
  const opened = performance.now();
  const timer =
    pingEveryMs === undefined
      ? undefined
      : setInterval(() => ws.send("ping"), pingEveryMs);
  const close = await new Promise<{ code: number; reason: string } | null>(
    (resolve) => {
      const limit = setTimeout(() => resolve(null), limitMs);
      ws.addEventListener(
        "close",
        (event) => {
          clearTimeout(limit);
          resolve({ code: event.code, reason: event.reason });
        },
        { once: true },
      );
    },
  );
  clearInterval(timer);
  const openMs = Math.round(performance.now() - opened);
  ws.close();
  return { openMs, close };
}

/** How long a silent WebSocket lasts, and one pinged every `pingEveryMs`, each for up to `limitMs`. */
export async function probeKeepalive(
  origin: string,
  limitMs: number,
  pingEveryMs: number,
): Promise<KeepaliveResult> {
  const [silent, pinged] = await Promise.all([
    holdSocket(origin, limitMs),
    holdSocket(origin, limitMs, pingEveryMs),
  ]);
  return { silent, pinged: { ...pinged, pingEveryMs } };
}

/** HTTP/2's connection preface, then an empty SETTINGS frame. */
const H2_PREFACE = new Uint8Array([
  ...new TextEncoder().encode("PRI * HTTP/2.0\r\n\r\nSM\r\n\r\n"),
  0,
  0,
  0,
  0x04,
  0,
  0,
  0,
  0,
  0,
]);

/** What the h2c probe found. */
export interface H2cResult {
  /** Whether the server answered the preface with an HTTP/2 SETTINGS frame. */
  readonly serves: boolean;
  /** The first bytes of its answer, as text where printable. */
  readonly answer: string;
}

/** Sends HTTP/2's cleartext preface to `host:port` and reads what comes back. */
export async function probeH2c(host: string, port: number): Promise<H2cResult> {
  const chunks: Uint8Array[] = [];
  await new Promise<void>((resolve, reject) => {
    const deadline = setTimeout(() => resolve(), 3_000);
    Bun.connect({
      hostname: host,
      port,
      socket: {
        open(socket) {
          socket.write(H2_PREFACE);
        },
        data(socket, data) {
          chunks.push(new Uint8Array(data));
          if (chunks.reduce((sum, chunk) => sum + chunk.length, 0) >= 9) {
            clearTimeout(deadline);
            socket.end();
            resolve();
          }
        },
        close() {
          clearTimeout(deadline);
          resolve();
        },
        connectError(_socket, error) {
          clearTimeout(deadline);
          reject(error);
        },
      },
    }).catch(reject);
  });
  const bytes = new Uint8Array(chunks.flatMap((chunk) => [...chunk]));
  // A server frame header: 3 bytes of length, then the type (0x04 is SETTINGS).
  const serves = bytes.length >= 9 && bytes[3] === 0x04;
  const answer = new TextDecoder()
    .decode(bytes.slice(0, 64))
    .replace(/[^\x20-\x7E]/g, ".");
  return { serves, answer };
}

/** What {@link h2cLocally} found: the preface asked of a default `Bun.serve` and of one with `http2: true`. */
export interface H2cLocalResult {
  /** `bun --revision`. */
  readonly bun: string;
  /** A `Bun.serve` with no `http2` option. */
  readonly default: H2cResult;
  /** A `Bun.serve` with `http2: true` and no `tls`: cleartext HTTP/2 beside HTTP/1.1. */
  readonly http2: H2cResult;
}

/**
 * The local measurement: HTTP/2's cleartext preface sent to a `Bun.serve`
 * started here, once without the `http2` option and once with
 * `http2: true`. Bun answers h2c only when asked to.
 */
export async function h2cLocally(): Promise<H2cLocalResult> {
  const ask = async (http2: boolean): Promise<H2cResult> => {
    // `http2` is newer than the Bun types the packages read: passed as an option bag.
    const options = {
      hostname: "127.0.0.1",
      port: 0,
      ...(http2 ? { http2: true } : {}),
      fetch: () => new Response("ok"),
    } as Parameters<typeof Bun.serve>[0];
    const local = Bun.serve(options);
    try {
      return await probeH2c("127.0.0.1", Number(local.port));
    } finally {
      await local.stop(true);
    }
  };
  return {
    bun: Bun.revision,
    default: await ask(false),
    http2: await ask(true),
  };
}

/** What the MTU probe found. */
export interface MtuResult {
  /** Each size tried, in bytes, with whether its echo came back whole. */
  readonly sizes: readonly { bytes: number; echoed: boolean }[];
  /** The largest echoed whole, or `null`. */
  readonly largestEchoed: number | null;
}

/** Datagram sizes the MTU probe tries: around the 1,200-byte design choice, Ethernet's 1,472, and jumbo frames. */
export const MTU_SIZES = [
  512, 1_200, 1_280, 1_400, 1_452, 1_472, 1_500, 4_000, 8_972,
] as const;

/** One UDP socket for a probe, and the datagrams it receives. */
async function udpClient() {
  const received: Uint8Array[] = [];
  const socket = await Bun.udpSocket({
    socket: {
      data(_socket, data) {
        received.push(new Uint8Array(data));
      },
    },
  });
  return { socket, received };
}

/** Sends one datagram of each size to the echo and checks each comes back whole. */
export async function probeMtu(
  host: string,
  port: number,
  waitMs = 1_000,
): Promise<MtuResult> {
  const { socket, received } = await udpClient();
  const sizes: { bytes: number; echoed: boolean }[] = [];
  try {
    for (const bytes of MTU_SIZES) {
      const datagram = new Uint8Array(bytes);
      new DataView(datagram.buffer).setUint32(0, bytes);
      received.length = 0;
      socket.send(datagram, port, host);
      const until = performance.now() + waitMs;
      while (
        performance.now() < until &&
        !received.some((one) => one.length === bytes)
      ) {
        await pause(10);
      }
      sizes.push({
        bytes,
        echoed: received.some((one) => one.length === bytes),
      });
    }
  } finally {
    socket.close();
  }
  const echoed = sizes.filter((size) => size.echoed);
  return { sizes, largestEchoed: echoed.at(-1)?.bytes ?? null };
}

/** What the UDP path probe found. */
export interface UdpPathResult {
  /** Datagrams sent. */
  readonly sent: number;
  /** Distinct datagrams echoed back. */
  readonly received: number;
  /** Echoes that arrived after a later one. */
  readonly reordered: number;
  /** Echoes that arrived more than once. */
  readonly duplicated: number;
}

/** Sends `count` numbered datagrams `everyMs` apart and counts what the echo returns. */
export async function probeUdpPath(
  host: string,
  port: number,
  count = 500,
  everyMs = 2,
): Promise<UdpPathResult> {
  const { socket, received } = await udpClient();
  try {
    for (let i = 0; i < count; i += 1) {
      const datagram = new Uint8Array(1_200);
      new DataView(datagram.buffer).setUint32(0, i);
      socket.send(datagram, port, host);
      if (everyMs > 0) {
        await pause(everyMs);
      }
    }
    await pause(1_000);
  } finally {
    socket.close();
  }
  const seen = new Set<number>();
  let duplicated = 0;
  let reordered = 0;
  let highest = -1;
  for (const datagram of received) {
    const i = new DataView(datagram.buffer, datagram.byteOffset).getUint32(0);
    if (seen.has(i)) {
      duplicated += 1;
      continue;
    }
    seen.add(i);
    if (i < highest) {
      reordered += 1;
    }
    highest = Math.max(highest, i);
  }
  return { sent: count, received: seen.size, reordered, duplicated };
}

/** Every probe's result, as one record. */
export interface NetworkRecord {
  /** The probe server's origin. */
  readonly origin: string;
  /** When the run started, ISO 8601. */
  readonly at: string;
  /** `bun --revision` of the machine that probed. */
  readonly bun: string;
  /** Each probe, or why it was skipped. */
  readonly probes: {
    readonly idle: IdleResult;
    readonly buffering: BufferingResult;
    readonly keepalive: KeepaliveResult;
    readonly h2c: H2cResult | { skipped: string };
    readonly mtu: MtuResult | { skipped: string };
    readonly "udp-path": UdpPathResult | { skipped: string };
  };
}

/** The options of {@link probeAll}. */
export interface ProbeAllOptions {
  /** The UDP echo, `host:port`; without it the UDP probes are skipped. */
  readonly udp?: string;
  /** The idle ladder, in ms. */
  readonly idleLadder: readonly number[];
  /** How long the keepalive probe waits, in ms. */
  readonly keepaliveMs: number;
  /** The keepalive probe's ping interval, in ms. */
  readonly pingEveryMs: number;
  /** The buffering probe's line count and interval. */
  readonly stream?: { count: number; everyMs: number };
}

/** Runs every probe against `origin`. */
export async function probeAll(
  origin: string,
  options: ProbeAllOptions,
): Promise<NetworkRecord> {
  const at = new Date().toISOString();
  const url = new URL(origin);
  const [idle, buffering, keepalive] = await Promise.all([
    probeIdle(origin, options.idleLadder),
    probeBuffering(origin, options.stream?.count, options.stream?.everyMs),
    probeKeepalive(origin, options.keepaliveMs, options.pingEveryMs),
  ]);
  const h2c =
    url.protocol === "http:"
      ? await probeH2c(url.hostname, Number(url.port || 80))
      : { skipped: "h2c is cleartext only: the origin is https" };
  let mtu: MtuResult | { skipped: string } = {
    skipped: "needs --udp <host:port>",
  };
  let udpPath: UdpPathResult | { skipped: string } = {
    skipped: "needs --udp <host:port>",
  };
  if (options.udp !== undefined) {
    const colon = options.udp.lastIndexOf(":");
    const host = options.udp.slice(0, colon);
    const port = Number(options.udp.slice(colon + 1));
    mtu = await probeMtu(host, port);
    udpPath = await probeUdpPath(host, port);
  }
  return {
    origin: url.origin,
    at,
    bun: Bun.revision,
    probes: { idle, buffering, keepalive, h2c, mtu, "udp-path": udpPath },
  };
}

/** The selftest: loopback, then a holding proxy and an idle-cutting one. */
export async function selftest(): Promise<number> {
  const problems: string[] = [];
  const server = await serve({ hostname: "127.0.0.1", port: 0, udpPort: 0 });
  try {
    const direct = await probeAll(server.origin, {
      udp: `127.0.0.1:${server.udpPort}`,
      idleLadder: [100, 300],
      keepaliveMs: 500,
      pingEveryMs: 100,
      stream: { count: 6, everyMs: 100 },
    });
    const p = direct.probes;
    if (p.idle.longestSurvivedMs !== 300)
      problems.push(`direct idle: ${JSON.stringify(p.idle)}`);
    if (p.buffering.verdict !== "streams")
      problems.push(`direct buffering: ${JSON.stringify(p.buffering)}`);
    if (
      p.keepalive.silent.close !== null ||
      p.keepalive.pinged.close !== null
    ) {
      problems.push(`direct keepalive: ${JSON.stringify(p.keepalive)}`);
    }
    if (!("serves" in p.h2c))
      problems.push(`direct h2c: ${JSON.stringify(p.h2c)}`);
    if (!("largestEchoed" in p.mtu) || (p.mtu.largestEchoed ?? 0) < 1_472) {
      problems.push(`direct mtu: ${JSON.stringify(p.mtu)}`);
    }
    if (
      !("received" in p["udp-path"]) ||
      p["udp-path"].received !== p["udp-path"].sent
    ) {
      problems.push(`direct udp-path: ${JSON.stringify(p["udp-path"])}`);
    }
    process.stdout.write(`direct: ${JSON.stringify(p)}\n`);

    // h2c: answered only by a server asked for it, so the probe can tell.
    const local = await h2cLocally();
    if (local.default.serves || !local.http2.serves) {
      problems.push(`h2c locally: ${JSON.stringify(local)}`);
    }
    process.stdout.write(
      `h2c: default ${local.default.serves}, http2: true ${local.http2.serves}\n`,
    );

    // The controls: each probe must see what a proxy does to the path.
    const holding = bufferingHttpProxy(server.origin, { mode: "hold" });
    try {
      const held = await probeBuffering(holding.origin, 6, 100);
      if (held.verdict !== "holds")
        problems.push(
          `through a holding proxy, buffering said ${held.verdict}`,
        );
      process.stdout.write(`holding proxy: buffering ${held.verdict}\n`);
    } finally {
      holding.stop();
    }
    const port = Number(new URL(server.origin).port);
    const cutting = idleCuttingProxy("127.0.0.1", port, { idleMs: 200 });
    try {
      const origin = `http://127.0.0.1:${cutting.port}`;
      const idle = await probeIdle(origin, [100, 400]);
      if (idle.longestSurvivedMs !== 100)
        problems.push(
          `through an idle-cutting proxy, idle said ${JSON.stringify(idle)}`,
        );
      const keepalive = await probeKeepalive(origin, 600, 100);
      if (keepalive.silent.close === null || keepalive.pinged.close !== null) {
        problems.push(
          `through an idle-cutting proxy, keepalive said ${JSON.stringify(keepalive)}`,
        );
      }
      process.stdout.write(
        `idle-cutting proxy: idle survived ${idle.longestSurvivedMs} ms; silent socket closed after ${keepalive.silent.openMs} ms, pinged one ${keepalive.pinged.close === null ? "stayed open" : "closed"}\n`,
      );
    } finally {
      cutting.stop();
    }
  } finally {
    await server.stop();
  }
  for (const problem of problems) {
    process.stdout.write(`FAIL  ${problem}\n`);
  }
  process.stdout.write(
    problems.length === 0 ? "ok    every probe saw what it should\n" : "",
  );
  return problems.length === 0 ? 0 : 1;
}

/** The default idle ladder, in ms: up to the longest silence asked for. */
function ladderUpTo(maxMs: number): number[] {
  return [
    5_000, 15_000, 30_000, 60_000, 120_000, 240_000, 350_000, 600_000, 900_000,
  ].filter((ms) => ms <= maxMs);
}

/** Parses the command line and runs one command; resolves to the exit status. */
export async function main(argv: readonly string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args: [...argv],
    allowPositionals: true,
    options: {
      port: { type: "string" },
      udp: { type: "string" },
      url: { type: "string" },
      "max-idle-ms": { type: "string" },
      record: { type: "string" },
      help: { type: "boolean" },
    },
  });
  const [command] = positionals;
  if (values.help === true || command === undefined) {
    process.stdout.write(
      "bun network.ts serve | probe --url <origin> | h2c | selftest   (see the file's header)\n",
    );
    return values.help === true ? 0 : 1;
  }
  if (command === "selftest") {
    return await selftest();
  }
  if (command === "serve") {
    const server = await serve({
      port: Number(values.port ?? 8080),
      ...(values.udp === undefined ? {} : { udpPort: Number(values.udp) }),
    });
    process.stdout.write(
      `probe server at ${server.origin}${server.udpPort === undefined ? "" : `, UDP echo on ${server.udpPort}`}\n`,
    );
    await new Promise<never>(() => {});
  }
  if (command === "h2c") {
    if (values.url !== undefined) {
      const url = new URL(values.url);
      process.stdout.write(
        `${JSON.stringify(await probeH2c(url.hostname, Number(url.port || 80)))}\n`,
      );
      return 0;
    }
    process.stdout.write(`${JSON.stringify(await h2cLocally())}\n`);
    return 0;
  }
  if (command === "probe") {
    if (values.url === undefined) {
      process.stderr.write("probe needs --url <origin of a probe server>\n");
      return 1;
    }
    const record = await probeAll(values.url, {
      ...(values.udp === undefined ? {} : { udp: values.udp }),
      idleLadder: ladderUpTo(Number(values["max-idle-ms"] ?? 360_000)),
      keepaliveMs: Number(values["max-idle-ms"] ?? 360_000),
      pingEveryMs: 20_000,
    });
    const text = `${JSON.stringify(record, null, 2)}\n`;
    process.stdout.write(text);
    if (values.record !== undefined) {
      await Bun.write(values.record, text);
    }
    return 0;
  }
  process.stderr.write(`Unknown command ${command}\n`);
  return 1;
}

if (import.meta.main) {
  main(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
    },
    (error: unknown) => {
      process.stderr.write(`${String(error)}\n`);
      process.exitCode = 1;
    },
  );
}
