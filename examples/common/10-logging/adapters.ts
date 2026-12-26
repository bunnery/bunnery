/**
 * Adapters — hand @bunnery/common the logger you already run.
 *
 * ```bash
 * bun 10-logging/adapters.ts
 * ```
 *
 * Everywhere @bunnery/common (and @bunnery/nest, @bunnery/jobs) asks for a logger it takes a
 * `LoggerLike`: a `Logger`, a bare sink function, or a pino, bunyan, winston,
 * consola, log4js, tslog, NestJS or console-shaped logger. `resolveLogger`
 * detects which by shape; `fromPino` and friends skip the detection.
 *
 * Each adapter wraps the library in a sink and reuses `createLogger`, so
 * `child()`, level filtering and error handling behave the same whatever is
 * underneath. Bindings go in the library's structured slot, and an adapter's
 * own threshold defaults to `trace` so the library stays the authority on
 * what it drops.
 *
 * The loggers below are *structural fakes*: objects with the methods each
 * library's logger has, recording what they receive. That is all the adapters
 * rely on — nothing in @bunnery/common imports those libraries — so a real
 * instance is called the same way. Each step asserts the calls its library
 * received.
 *
 * **Where each library gets a logged `Error`**: pino and bunyan under `err`,
 * which their serializers print; winston in `meta.error` as plain data
 * (`name`, `message`, `stack`, `code`, `cause` five levels deep, and the
 * error's own properties), because an `Error` has no enumerable properties
 * and winston's `json` format printed one as `{}` (the negative control);
 * consola, log4js, tslog and a console as an argument; NestJS the stack at
 * error level and the `Error` below it.
 */
import type {
  ConsoleLike,
  LogEvent,
  NestLoggerLike,
  PinoLike,
} from "@bunnery/common";
import {
  BunHttpAdapter,
  BunRouter,
  createLogger,
  createTestLogger,
  fromBunyan,
  fromConsola,
  fromConsole,
  fromLog4js,
  fromNestLogger,
  fromPino,
  fromTslog,
  fromWinston,
  isLogger,
  resolveLogger,
} from "@bunnery/common";
import { check, checkEqual, summary } from "../shared/check";
import { show, step, title } from "../shared/console";

/** One call a fake logger received. */
interface Call {
  /** The method called. */
  method: string;
  /** The arguments, as the adapter passed them. */
  args: unknown[];
}

/** Shortens what would print badly: errors, stacks, objects holding them. */
function readable(value: unknown): unknown {
  if (value instanceof Error) {
    return `[${value.name}: ${value.message}]`;
  }
  if (typeof value === "string" && value.includes("\n    at ")) {
    return `${value.split("\n")[0]} …stack`;
  }
  if (typeof value === "object" && value !== null && !Array.isArray(value)) {
    return Object.fromEntries(
      Object.entries(value).map(([key, entry]) => [key, readable(entry)]),
    );
  }
  return value;
}

/** An `Error` as fromWinston hands it over in `meta.error`. */
interface Fields {
  /** The error's message. */
  message: string;
  /** Its `code`. */
  code?: string;
  /** One of its own properties. */
  orderId?: number;
  /** Its cause, as plain data or as it was. */
  cause?: unknown;
}

/** A call log, and a factory for methods that record into it. */
function recorder() {
  const calls: Call[] = [];
  const method = (name: string) => {
    return (...args: unknown[]) => {
      calls.push({ method: name, args });
    };
  };
  return { calls, method };
}

/** The six level methods of a levelled library, recording through `method`. */
function levelMethods(method: (name: string) => (...args: unknown[]) => void) {
  return {
    trace: method("trace"),
    debug: method("debug"),
    info: method("info"),
    warn: method("warn"),
    error: method("error"),
    fatal: method("fatal"),
  };
}

/**
 * Prints and clears a recorder's calls (errors and stacks shortened), and
 * answers them as `[method, ...args]`, untouched, for the checks.
 */
function flush(label: string, calls: Call[]): unknown[][] {
  const taken = calls.splice(0).map((call) => [call.method, ...call.args]);
  show(
    label,
    taken.map((call) => call.map(readable)),
  );
  return taken;
}

title("Logging: adapters for existing loggers");

const failure = new Error("db down");

/* ------------------------------------------------------------------ */
step("fromPino — fields object first, message second, the Error under `err`");

const pinoCalls = recorder();
const pino: PinoLike = {
  ...levelMethods(pinoCalls.method),
  child: () => pino,
  level: "info",
  // Delegated to when present.
  isLevelEnabled: (level) => {
    return ["info", "warn", "error", "fatal"].includes(level);
  },
};

const viaPino = fromPino(pino, { name: "api", bindings: { app: "shop" } });
viaPino.info("listening", { port: 3000 });
viaPino.debug("dropped: pino says debug is off");
viaPino.error("query failed", { error: failure, table: "orders" });
checkEqual(
  "pino: fields first, the Error itself under err",
  flush("pino received", pinoCalls.calls),
  [
    ["info", { app: "shop", port: 3000 }, "listening"],
    ["error", { app: "shop", table: "orders", err: failure }, "query failed"],
  ],
);
checkEqual(
  "isLevelEnabled('debug') asks pino",
  viaPino.isLevelEnabled("debug"),
  false,
);

// AdapterOptions.level gates *before* the library sees anything.
const gated = fromPino(pino, { level: "error" });
gated.warn("dropped by the adapter's own threshold");
checkEqual("a gated warn never reaches pino", pinoCalls.calls.length, 0);
checkEqual("the adapter's default threshold", viaPino.level, "trace");

/* ------------------------------------------------------------------ */
step("fromBunyan — the same shape, with bunyan's numeric level");

const bunyanCalls = recorder();
const viaBunyan = fromBunyan({
  ...levelMethods(bunyanCalls.method),
  child: () => ({}),
  // bunyan's `level()` is a function; its numbers match LOG_LEVEL_VALUES.
  level: () => 40,
});
viaBunyan.info("dropped: below bunyan's 40 (warn)");
viaBunyan.warn("disk at 91%", { error: failure });
checkEqual(
  "bunyan: below its warn dropped, the Error under err",
  flush("bunyan received", bunyanCalls.calls),
  [["warn", { err: failure }, "disk at 91%"]],
);

/* ------------------------------------------------------------------ */
step("fromWinston — log(level, message, meta)");

const winstonCalls = recorder();
const viaWinston = fromWinston({
  log: winstonCalls.method("log"),
  error: winstonCalls.method("error"),
  warn: winstonCalls.method("warn"),
  info: winstonCalls.method("info"),
  silly: winstonCalls.method("silly"),
  transports: [],
  level: "silly",
  // Receives winston's names: trace becomes `silly`, fatal becomes `error`.
  isLevelEnabled: (level) => {
    winstonCalls.method("isLevelEnabled")(level);
    return true;
  },
});
viaWinston.trace("a trace is winston's silly");
// As plain data (name, message, stack), which winston's json format prints:
// an Error itself has no enumerable properties and printed as {}.
viaWinston.error("an error in meta.error", { error: failure });
viaWinston.fatal("fatal is error, flagged in meta", { code: 9 });
const winston = flush("winston received", winstonCalls.calls);
checkEqual(
  "winston: levels by winston's names",
  winston.filter((call) => call[0] === "isLevelEnabled").map((call) => call[1]),
  ["silly", "error", "error"],
);
const logged = winston.filter((call) => call[0] === "log");
checkEqual("trace went out as silly", logged[0], [
  "log",
  "silly",
  "a trace is winston's silly",
  {},
]);
checkEqual("meta.error is plain data", logged[1], [
  "log",
  "error",
  "an error in meta.error",
  { error: { name: "Error", message: "db down", stack: failure.stack } },
]);
check(
  "…not the Error itself",
  !((logged[1]?.[3] as { error: unknown }).error instanceof Error),
);
checkEqual("fatal went out as error, flagged", logged[2], [
  "log",
  "error",
  "fatal is error, flagged in meta",
  { code: 9, fatal: true },
]);

// What winston's json format prints is the meta stringified.
const printed = JSON.stringify(logged[1]?.[3]);
show(
  "as winston's json format prints it",
  printed.replace(/\\n.*?"/, ' …stack"'),
);
check("the message printed", printed.includes('"message":"db down"'), printed);
check("the stack printed", printed.includes("Error: db down\\n"), printed);
// Negative control: the Error object itself, which is what winston used to get.
checkEqual(
  "control: an Error itself prints as {}",
  JSON.stringify({ error: failure }),
  '{"error":{}}',
);

// A code, own properties and a chain of causes go too, five levels deep.
let chain: Error = new Error("level 6");
for (let level = 5; level >= 1; level--) {
  chain = new Error(`level ${level}`, { cause: chain });
}
const charge = Object.assign(new Error("charge failed", { cause: chain }), {
  code: "E_CHARGE",
  orderId: 42,
});
viaWinston.error("payment", { error: charge });
const [, , , chargeMeta] =
  flush("winston received", winstonCalls.calls).filter(
    (call) => call[0] === "log",
  )[0] ?? [];
const fields = (chargeMeta as { error: Fields }).error;
checkEqual("its code", fields.code, "E_CHARGE");
checkEqual("its own property", fields.orderId, 42);
const causes: unknown[] = [];
for (
  let cause = fields.cause;
  cause !== undefined;
  cause = (cause as Fields).cause
) {
  causes.push(cause);
  if (cause instanceof Error) break;
}
checkEqual(
  "causes 1 to 5 as plain data",
  causes
    .slice(0, 5)
    .map((cause) =>
      cause instanceof Error ? "Error" : (cause as Fields).message,
    ),
  ["level 1", "level 2", "level 3", "level 4", "level 5"],
);
check("the sixth is left as it was", causes[5] instanceof Error, causes[5]);

/* ------------------------------------------------------------------ */
step("fromConsola — message first, and consola's numeric verbosity");

const consolaCalls = recorder();
const { fatal: _noFatal, ...consolaMethods } = levelMethods(
  consolaCalls.method,
);
const viaConsola = fromConsola({
  ...consolaMethods, // no `fatal`: fatal records fall back to `error`
  withTag: () => ({}),
  level: 3, // info; debug needs 4, trace 5
});
viaConsola.debug("dropped at verbosity 3");
viaConsola.info("shown", { user: "ada" });
viaConsola.fatal("the end", { error: failure });
checkEqual(
  "consola: message first, the Error an argument, fatal as error",
  flush("consola received", consolaCalls.calls),
  [
    ["info", "shown", { user: "ada" }],
    ["error", "the end", failure],
  ],
);

/* ------------------------------------------------------------------ */
step("fromLog4js — message first; isLevelEnabled gets upper-case names");

const log4jsCalls = recorder();
const viaLog4js = fromLog4js({
  ...levelMethods(log4jsCalls.method),
  addContext: () => {},
  isLevelEnabled: (level) => {
    log4jsCalls.method("isLevelEnabled")(level);
    return level !== "TRACE";
  },
});
viaLog4js.trace("dropped");
viaLog4js.warn("careful", { id: 2 });
checkEqual(
  "log4js: upper-case names asked, trace dropped",
  flush("log4js received", log4jsCalls.calls),
  [
    ["isLevelEnabled", "TRACE"],
    ["isLevelEnabled", "WARN"],
    ["warn", "careful", { id: 2 }],
  ],
);

/* ------------------------------------------------------------------ */
step("fromTslog — levels one-to-one");

const tslogCalls = recorder();
const viaTslog = fromTslog({
  ...levelMethods(tslogCalls.method),
  getSubLogger: () => ({}),
});
viaTslog.fatal("gone", { error: failure });
checkEqual(
  "tslog: fatal to fatal, the Error an argument",
  flush("tslog received", tslogCalls.calls),
  [["fatal", "gone", failure]],
);

/* ------------------------------------------------------------------ */
step(
  "fromNestLogger — info is `log`, trace is `verbose`, the name is the context",
);

const nestCalls = recorder();
const nest: NestLoggerLike = {
  log: nestCalls.method("log"),
  error: nestCalls.method("error"),
  warn: nestCalls.method("warn"),
  debug: nestCalls.method("debug"),
  verbose: nestCalls.method("verbose"),
};
const viaNest = fromNestLogger(nest, { name: "PaymentsService" });
viaNest.trace("deep detail");
viaNest.info("started", { port: 3000 });
viaNest.warn("slow query", { error: failure }); // not error level: the Error itself
viaNest.error("could not start", { error: failure }); // error level: the stack
viaNest.fatal("giving up"); // no `fatal` method: `error`
checkEqual(
  "Nest: verbose, log, the Error, the stack, fatal as error",
  flush("Nest received", nestCalls.calls),
  [
    ["verbose", "deep detail", "PaymentsService"],
    ["log", "started", { port: 3000 }, "PaymentsService"],
    ["warn", "slow query", failure, "PaymentsService"],
    ["error", "could not start", failure.stack, "PaymentsService"],
    ["error", "giving up", "PaymentsService"],
  ],
);

/* ------------------------------------------------------------------ */
step("fromConsole — anything with log/warn/error");

const consoleCalls = recorder();
const target: ConsoleLike = {
  log: consoleCalls.method("log"),
  warn: consoleCalls.method("warn"),
  error: consoleCalls.method("error"),
};
fromConsole(target, { format: "json", bindings: { app: "cli" } }).info("hi");
const consoleLine = flush("the console received", consoleCalls.calls);
checkEqual(
  "one log call",
  consoleLine.map((call) => call[0]),
  ["log"],
);
const { time: _time, ...line } = JSON.parse(
  String(consoleLine[0]?.[1]),
) as Record<string, unknown>;
checkEqual("a JSON line with the bindings", line, {
  level: "info",
  msg: "hi",
  app: "cli",
});

/* ------------------------------------------------------------------ */
step("isLogger — already a Logger?");

checkEqual("createLogger()", isLogger(createLogger()), true);
// `false`: a Logger also has `log` and a `bindings` object, which pino lacks,
// so `resolveLogger(pino)` wraps it with `fromPino` rather than passing it on.
checkEqual("a pino-shaped object", isLogger(pino), false);
checkEqual("console", isLogger(console), false);

/* ------------------------------------------------------------------ */
step("resolveLogger — detection, in a fixed order");

const { logger: mine } = createTestLogger();
check("a Logger comes back untouched", resolveLogger(mine) === mine);
check(
  "nothing, with a fallback: the fallback",
  resolveLogger(null, mine) === mine,
);
checkEqual(
  "nothing at all: a console logger at info",
  resolveLogger().level,
  "info",
);

const sinkEvents: LogEvent[] = [];
resolveLogger((event) => {
  sinkEvents.push(event);
}).trace("a bare function is a sink, at level trace");
checkEqual(
  "the function received",
  sinkEvents[0]?.message,
  "a bare function is a sink, at level trace",
);

// Each shape is checked in this order; the first match wins.
const detect = recorder();
const levels = levelMethods(detect.method);
const shapes: [string, Parameters<typeof resolveLogger>[0], unknown[]][] = [
  [
    "pino: six levels + child + a string level",
    { ...levels, child: () => ({}), level: "info" },
    ["info", {}, "detected"],
  ],
  [
    "bunyan: six levels + child + a level function",
    { ...levels, child: () => ({}), level: () => 30 },
    ["info", {}, "detected"],
  ],
  [
    "winston: log + transports (or silly)",
    { ...levels, log: detect.method("log"), transports: [] },
    ["log", "info", "detected", {}],
  ],
  [
    "consola: withTag",
    { ...levels, withTag: () => ({}) },
    ["info", "detected"],
  ],
  [
    "log4js: six levels + addContext",
    { ...levels, addContext: () => {} },
    ["info", "detected"],
  ],
  [
    "tslog: six levels + getSubLogger",
    { ...levels, getSubLogger: () => ({}) },
    ["info", "detected"],
  ],
  [
    "Nest: log/warn/error + verbose",
    {
      log: detect.method("nest.log"),
      warn: detect.method("nest.warn"),
      error: detect.method("nest.error"),
      verbose: detect.method("nest.verbose"),
    },
    ["nest.log", "detected"],
  ],
  [
    "console: log/warn/error",
    {
      log: detect.method("console.log"),
      warn: detect.method("console.warn"),
      error: detect.method("console.error"),
    },
    ["console.log", "detected"],
  ],
];
for (const [label, shape, expected] of shapes) {
  resolveLogger(shape).info("detected");
  const call = detect.calls.splice(0).at(-1);
  const received = [call?.method, ...(call?.args ?? [])];
  show(label, received);
  if (call?.method === "console.log") {
    // The console's pretty line starts with its time.
    check(label, String(received[1]).endsWith("INFO  detected"), received);
  } else {
    checkEqual(label, received, expected);
  }
}

// Order matters when an object fits two shapes: withTag is checked before
// addContext, so this is treated as consola — whose verbosity 0 drops the
// info record, where log4js would have written it. When in doubt, name the
// adapter.
resolveLogger({
  ...levels,
  withTag: () => ({}),
  addContext: () => {},
  level: 0,
}).info("both");
checkEqual(
  "withTag + addContext + level 0: consola, which dropped it",
  detect.calls.splice(0).length,
  0,
);

let notALogger: unknown;
try {
  resolveLogger({ nope: true } as never);
} catch (error) {
  notALogger = error;
}
checkEqual(
  "not a logger at all: a TypeError",
  (notALogger as Error | undefined)?.name,
  "TypeError",
);

/* ------------------------------------------------------------------ */
step("BunRouter.logger and setLogger");

const routerCalls = recorder();
const router = new BunRouter({
  debug: true, // log every pipeline layer at debug
  logger: {
    ...levelMethods(routerCalls.method),
    child: () => ({}),
    level: "debug",
  },
});
router.get("/ping", (_req, res) => {
  res.send("pong");
});

const resolved = router.logger;
check("router.logger is a Logger", isLogger(resolved));
check("resolved once: the same instance next time", router.logger === resolved);

await router.fetch("/ping");
const layer = flush("the pino-shaped logger received", routerCalls.calls);
checkEqual(
  "one debug line per pipeline layer",
  layer.map((call) => [call[0], call[2], (call[1] as { state: string }).state]),
  [["debug", "pipeline layer executed", "route_handler"]],
);

// `setLogger` takes any LoggerLike and returns the router, for chaining.
const { logger: testLogger, events } = createTestLogger();
check("setLogger returns the router", router.setLogger(testLogger) === router);
await router.fetch("/ping");
checkEqual(
  "the test logger recorded",
  events.map((event) => [event.level, event.message, event.fields.state]),
  [["debug", "pipeline layer executed", "route_handler"]],
);

// The `logger` setter takes any LoggerLike too — a sink function here.
const lines: string[] = [];
router.logger = (event) => {
  lines.push(`${event.level}: ${event.message}`);
};
await router.fetch("/ping");
checkEqual("the sink function received", lines, [
  "debug: pipeline layer executed",
]);

/* ------------------------------------------------------------------ */
step("BunHttpAdapter's `logger` option");

// Resolved once in the constructor and shared with the adapter's router.
const adapter = new BunHttpAdapter(0, { logger: testLogger });
check("adapter.logger is the Logger given", adapter.logger === testLogger);

const adaptedAdapter = new BunHttpAdapter(0, { logger: nest });
check("a Nest logger is adapted", isLogger(adaptedAdapter.logger));

summary();
