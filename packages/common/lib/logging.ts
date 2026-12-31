/**
 * Structured, type-safe logging.
 *
 * The repo's original `Logger` was console-shaped — three variadic
 * `(...unknown[])` methods — which types nothing, cannot carry structured
 * context, and offers no way to ask whether a level is even enabled before
 * paying to build a message. This module replaces it with a fixed contract:
 * six levels, `(message, fields?)` on every one of them, `child()` bindings,
 * and `isLevelEnabled()`.
 *
 * Nothing here depends on a logging library. Applications already run pino,
 * winston, consola, log4js, tslog, bunyan or NestJS's logger, so each has an
 * adapter built from its *structural* type — pass the instance, get a
 * {@link Logger}. {@link resolveLogger} detects the shape when you would
 * rather not name the adapter.
 *
 * Adapters wrap the library in a {@link LogSink} and reuse this module's
 * {@link Logger} implementation, so `child()`, level filtering and `Error`
 * handling behave identically no matter what is underneath. Bindings are
 * passed to the library in its structured slot (pino/bunyan's object
 * argument, winston's meta), which is where its own `child()` would put
 * them. Level filtering delegates to the library when it exposes
 * `isLevelEnabled`, and adapters default to passing everything through so
 * the library — not the wrapper — remains the authority on its own level.
 */

/** The levels, in ascending severity. */
export const LOG_LEVELS = [
  "trace",
  "debug",
  "info",
  "warn",
  "error",
  "fatal",
] as const;

/** A single log level. */
export type LogLevel = (typeof LOG_LEVELS)[number];

/** A logger's threshold: a level, or `"silent"` to drop everything. */
export type LogLevelThreshold = LogLevel | "silent";

/**
 * A value a record's field can hold: a string, a number, a boolean,
 * `null`, `undefined`, a `bigint`, a symbol, or an object (an `Error`, a
 * `Date`, an array, a class instance). Sinks decide how to write each one.
 * A value whose type is not known (what a `catch` caught) goes under the
 * `error` field, which takes any value, or through `readError()` first.
 */
export type LogValue =
  string | number | boolean | bigint | symbol | null | undefined | object;

/** Structured context attached to a record or bound to a logger. */
export type LogFields = Record<string, LogValue>;

/**
 * A call's fields: each a {@link LogValue}, except `error`, which takes
 * whatever the call has, a caught value included. An `Error` there becomes
 * the record's {@link LogEvent.error}; anything else stays a field.
 */
type LogCallFields<TFields> = {
  [K in keyof TFields]: K extends "error" ? TFields[K] : LogValue;
};

/**
 * One level's method: a message (or an `Error`) and optional structured
 * fields, typed per call. Not exported: {@link Logger} spells it out.
 */
type LogMethod = <TFields extends LogCallFields<TFields> & object>(
  message: string | Error,
  fields?: TFields,
) => void;

/** Numeric severity per level, used for threshold comparisons. */
export const LOG_LEVEL_VALUES: Record<LogLevel, number> = {
  trace: 10,
  debug: 20,
  info: 30,
  warn: 40,
  error: 50,
  fatal: 60,
};

/** Severity of the `"silent"` threshold — above every real level. */
const SILENT_VALUE = Number.POSITIVE_INFINITY;

/** One record, as handed to a {@link LogSink}. */
export interface LogEvent {
  /** The level the record was logged at. */
  level: LogLevel;
  /** The message. When an `Error` was logged, its `message`. */
  message: string;
  /**
   * The `Error` behind the record: the logged value itself, or the `error`
   * property of the record's fields. Lifted out of {@link fields} so a sink
   * never has to hunt for it.
   */
  error?: Error;
  /** Fields passed at the call site. */
  fields: LogFields;
  /** Fields bound to the logger via {@link Logger.child}. */
  bindings: LogFields;
  /** When the record was created (`Date.now()`). */
  time: number;
  /** The logger's name, when it has one. */
  name?: string;
}

/** Where records go. Anything that writes a {@link LogEvent} somewhere. */
export type LogSink = (event: LogEvent) => void;

/**
 * The logging contract every package in this repo accepts.
 *
 * Each level takes a message (or an `Error`) plus optional structured
 * fields — never a variadic argument list, so a call site cannot silently
 * pass something a backend will drop.
 */
export interface Logger {
  /** The threshold below which records are dropped. */
  readonly level: LogLevelThreshold;
  /** Optional name, shown by sinks and carried into children. */
  readonly name?: string;
  /** Fields bound to this logger, included on every record. */
  readonly bindings: LogFields;
  /**
   * Whether a record at `level` would be emitted. Guard expensive message
   * building with it.
   */
  isLevelEnabled: (level: LogLevel) => boolean;
  /** Logs at `trace` — the most verbose level. */
  trace: LogMethod;
  /** Logs at `debug`. */
  debug: LogMethod;
  /** Logs at `info`. */
  info: LogMethod;
  /** Logs at `warn`. */
  warn: LogMethod;
  /** Logs at `error`. */
  error: LogMethod;
  /** Logs at `fatal` — the process is going down. */
  fatal: LogMethod;
  /**
   * Alias of {@link info}, kept so console-style `logger.log(...)` call sites
   * keep working against the structured signature.
   */
  log: LogMethod;
  /**
   * Derives a logger with extra bound fields (a request id, a job id), and
   * optionally its own name or threshold.
   */
  child: (
    bindings: LogFields,
    options?: { name?: string; level?: LogLevelThreshold },
  ) => Logger;
}

/** Options for {@link createLogger}. */
export interface CreateLoggerOptions {
  /** Threshold below which records are dropped. Defaults to `"info"`. */
  level?: LogLevelThreshold;
  /** Name shown by sinks and inherited by children. */
  name?: string;
  /** Fields included on every record. */
  bindings?: LogFields;
  /** Where records go. Defaults to {@link consoleSink}. */
  sink?: LogSink;
  /**
   * Extra predicate consulted alongside {@link level}, so an adapter can
   * delegate the decision to the library it wraps.
   */
  enabled?: (level: LogLevel) => boolean;
  /** Clock for {@link LogEvent.time}. Defaults to `Date.now`. */
  time?: () => number;
}

/** Threshold as a number, with `"silent"` mapped above every level. */
function thresholdValue(level: LogLevelThreshold): number {
  return level === "silent" ? SILENT_VALUE : LOG_LEVEL_VALUES[level];
}

/**
 * The single {@link Logger} implementation. Adapters differ only in their
 * sink, so level handling, `child()` and `Error` extraction stay identical
 * across every backend.
 */
class StructuredLogger implements Logger {
  /** Threshold below which records are dropped. */
  readonly level: LogLevelThreshold;
  /** Name shown by sinks and inherited by children. */
  readonly name?: string;
  /** Fields included on every record from this logger. */
  readonly bindings: LogFields;

  /** Where records go. */
  readonly #sink: LogSink;
  /** Clock for record timestamps. */
  readonly #time: () => number;
  /** Extra level predicate, used by adapters to delegate to their library. */
  readonly #enabled?: (level: LogLevel) => boolean;
  /** {@link level} as a number, compared against each record's severity. */
  readonly #threshold: number;

  constructor(options?: CreateLoggerOptions) {
    this.level = options?.level ?? "info";
    this.name = options?.name;
    this.bindings = options?.bindings ?? {};
    this.#sink = options?.sink ?? consoleSink();
    this.#time = options?.time ?? Date.now;
    this.#enabled = options?.enabled;
    this.#threshold = thresholdValue(this.level);
  }

  isLevelEnabled(level: LogLevel): boolean {
    if (LOG_LEVEL_VALUES[level] < this.#threshold) {
      return false;
    }
    return this.#enabled ? this.#enabled(level) : true;
  }

  trace<TFields extends LogCallFields<TFields> & object>(
    message: string | Error,
    fields?: TFields,
  ): void;
  trace(message: string | Error, fields?: LogFields): void {
    this.#write("trace", message, fields);
  }

  debug<TFields extends LogCallFields<TFields> & object>(
    message: string | Error,
    fields?: TFields,
  ): void;
  debug(message: string | Error, fields?: LogFields): void {
    this.#write("debug", message, fields);
  }

  info<TFields extends LogCallFields<TFields> & object>(
    message: string | Error,
    fields?: TFields,
  ): void;
  info(message: string | Error, fields?: LogFields): void {
    this.#write("info", message, fields);
  }

  warn<TFields extends LogCallFields<TFields> & object>(
    message: string | Error,
    fields?: TFields,
  ): void;
  warn(message: string | Error, fields?: LogFields): void {
    this.#write("warn", message, fields);
  }

  error<TFields extends LogCallFields<TFields> & object>(
    message: string | Error,
    fields?: TFields,
  ): void;
  error(message: string | Error, fields?: LogFields): void {
    this.#write("error", message, fields);
  }

  fatal<TFields extends LogCallFields<TFields> & object>(
    message: string | Error,
    fields?: TFields,
  ): void;
  fatal(message: string | Error, fields?: LogFields): void {
    this.#write("fatal", message, fields);
  }

  log<TFields extends LogCallFields<TFields> & object>(
    message: string | Error,
    fields?: TFields,
  ): void;
  log(message: string | Error, fields?: LogFields): void {
    this.#write("info", message, fields);
  }

  child(
    bindings: LogFields,
    options?: { name?: string; level?: LogLevelThreshold },
  ): Logger {
    return new StructuredLogger({
      level: options?.level ?? this.level,
      name: options?.name ?? this.name,
      bindings: { ...this.bindings, ...bindings },
      sink: this.#sink,
      enabled: this.#enabled,
      time: this.#time,
    });
  }

  /** Builds the event and hands it to the sink, if the level passes. */
  #write(level: LogLevel, message: string | Error, fields?: LogFields): void {
    if (!this.isLevelEnabled(level)) {
      return;
    }

    this.#sink(
      buildEvent(
        level,
        message,
        fields,
        this.bindings,
        this.name,
        this.#time(),
      ),
    );
  }
}

/**
 * Normalises a call into a {@link LogEvent}.
 *
 * An `Error` logged as the message becomes `message` + `error`; an `Error`
 * passed as `fields.error` is lifted out of the fields the same way, so a
 * sink has exactly one place to look. Any other `fields.error` stays a field.
 */
function buildEvent(
  level: LogLevel,
  message: string | Error,
  fields: LogFields | undefined,
  bindings: LogFields,
  name: string | undefined,
  time: number,
): LogEvent {
  // An `Error` under `fields.error` is lifted out by copying the fields
  // again without it, rather than deleting it from the copy: a `delete`
  // changes the copy's shape, which a compiled build then reads by name.
  let copy: LogFields = fields ? { ...fields } : {};
  const candidate = copy.error;
  if (candidate instanceof Error) {
    copy = withoutError(copy);
  }

  const event: LogEvent = {
    level,
    message: "",
    fields: copy,
    bindings,
    time,
  };

  if (name !== undefined) {
    event.name = name;
  }

  if (message instanceof Error) {
    event.message = message.message;
    event.error = message;
  } else {
    event.message = message;
  }

  if (candidate instanceof Error) {
    event.error ??= candidate;
  }

  return event;
}

/** A copy of `fields` without its `error` key, in the same key order. */
function withoutError(fields: LogFields): LogFields {
  const copy: LogFields = {};
  for (const key of Object.keys(fields)) {
    if (key !== "error") copy[key] = fields[key];
  }
  // The spread that made `fields` copied symbol keys too; keep them.
  for (const key of Object.getOwnPropertySymbols(fields)) {
    const property = Object.getOwnPropertyDescriptor(fields, key);
    if (property?.enumerable === true) {
      Object.defineProperty(copy, key, {
        value: readLogValue(property.value),
        enumerable: true,
        writable: true,
        configurable: true,
      });
    }
  }
  return copy;
}

/**
 * A property's value as a {@link LogValue}: every value is one, so this
 * only gives a value read from outside the type system (a descriptor's
 * `value`) its type.
 */
function readLogValue(value: unknown): LogValue {
  switch (typeof value) {
    case "string":
    case "number":
    case "boolean":
    case "bigint":
    case "symbol":
    case "object":
    case "function":
      return value;
    default:
      return undefined;
  }
}

/** Creates a logger writing to `sink` (the console by default). */
export function createLogger(options?: CreateLoggerOptions): Logger {
  return new StructuredLogger(options);
}

/** A logger that drops everything. Cheaper than a sink that ignores records. */
export const noopLogger: Logger = createLogger({
  level: "silent",
  sink: () => {},
});

/**
 * A logger that records into an array — the shape tests want.
 *
 * ```ts
 * const { logger, events } = createTestLogger();
 * subject.run(logger);
 * expect(events.at(-1)?.level).toBe("error");
 * ```
 */
export function createTestLogger(options?: {
  /** Threshold; defaults to `"trace"` so assertions see everything. */
  level?: LogLevelThreshold;
  /** Name for the logger. */
  name?: string;
  /** Fields bound to the logger. */
  bindings?: LogFields;
}): { logger: Logger; events: LogEvent[] } {
  const events: LogEvent[] = [];
  const logger = createLogger({
    level: options?.level ?? "trace",
    name: options?.name,
    bindings: options?.bindings,
    sink: collectSink(events),
  });
  return { logger, events };
}

/* ------------------------------------------------------------------ *
 * Sinks
 * ------------------------------------------------------------------ */

/**
 * How {@link consoleSink} calls a console method: the record's line, then its
 * fields and its error as objects (`"pretty"`), or one JSON string
 * (`"json"`). The global `console`'s variadic methods fit it.
 */
type ConsoleWrite = (line: string, ...extras: (LogFields | Error)[]) => void;

/** The console methods a sink may use. Also the shape of the old `Logger`. */
export interface ConsoleLike {
  /** Writes an informational record. */
  log: ConsoleWrite;
  /** Writes a warning record. */
  warn: ConsoleWrite;
  /** Writes an error record. */
  error: ConsoleWrite;
  /** Writes an informational record, when the target has one. */
  info?: ConsoleWrite;
  /** Writes a debug record, when the target has one. */
  debug?: ConsoleWrite;
  /**
   * Writes a trace record, when the target has one; otherwise trace records
   * fall back to {@link debug}, then {@link log}. Note the global
   * `console.trace` also prints a stack trace.
   */
  trace?: ConsoleWrite;
}

/** Merges a record's bindings and fields into one object for a backend. */
export function mergeLogFields(event: LogEvent): LogFields {
  return { ...event.bindings, ...event.fields };
}

/** Options for {@link consoleSink}. */
export interface ConsoleSinkOptions {
  /** Target to write to. Defaults to the global `console`. */
  console?: ConsoleLike;
  /**
   * `"pretty"` writes a human line plus the fields/error as objects;
   * `"json"` writes one JSON string per record. Defaults to `"pretty"`.
   *
   * In JSON the record's own keys win: a binding or field named `level`,
   * `time` or `msg` — or `name`/`err` when the record has a name/error — is
   * dropped rather than allowed to overwrite them.
   */
  format?: "pretty" | "json";
}

/** Keys a JSON record always owns; same-named fields never replace them. */
const JSON_RECORD_KEYS = new Set(["level", "time", "msg"]);

/** One record as {@link consoleSink} writes it in `"json"` format. */
interface JsonLogRecord {
  /** The record's level. */
  level: LogLevel;
  /** When the record was created, as an ISO-8601 string. */
  time: string;
  /** The message. */
  msg: string;
  /** The logger's name, when it has one. */
  name?: string;
  /** The record's error, reduced to what `JSON.stringify` can carry. */
  err?: {
    /** The error's `name`. */
    name: string;
    /** The error's `message`. */
    message: string;
    /** The error's `stack`, when it has one. */
    stack?: string;
  };
  /** Bindings and fields, minus the keys above. Values are arbitrary. */
  [field: string]: LogValue;
}

/** Picks the console method that best matches a level. */
function consoleMethodFor(target: ConsoleLike, level: LogLevel): ConsoleWrite {
  switch (level) {
    case "trace":
      return (target.trace ?? target.debug ?? target.log).bind(target);
    case "debug":
      return (target.debug ?? target.log).bind(target);
    case "info":
      return (target.info ?? target.log).bind(target);
    case "warn":
      return target.warn.bind(target);
    default:
      return target.error.bind(target);
  }
}

/** Writes records to a console, human-readably or as JSON. */
export function consoleSink(options?: ConsoleSinkOptions): LogSink {
  const target = options?.console ?? console;
  const format = options?.format ?? "pretty";

  return (event) => {
    const write = consoleMethodFor(target, event.level);

    if (format === "json") {
      const record: JsonLogRecord = {
        level: event.level,
        time: new Date(event.time).toISOString(),
        msg: event.message,
      };
      for (const [key, value] of Object.entries(mergeLogFields(event))) {
        if (!JSON_RECORD_KEYS.has(key)) {
          record[key] = value;
        }
      }
      if (event.name !== undefined) {
        record.name = event.name;
      }
      if (event.error) {
        record.err = {
          name: event.error.name,
          message: event.error.message,
          stack: event.error.stack,
        };
      }
      write(JSON.stringify(record));
      return;
    }

    const label = event.level.toUpperCase().padEnd(5, " ");
    const prefix = event.name ? `[${event.name}] ` : "";
    const line = `${new Date(event.time).toISOString()} ${label} ${prefix}${event.message}`;

    write(line, ...extraArgs(event));
  };
}

/**
 * Fans every record out to several sinks, in order. A sink that throws
 * propagates — sinks are expected not to.
 */
export function multiSink(...sinks: LogSink[]): LogSink {
  return (event) => {
    for (const sink of sinks) {
      sink(event);
    }
  };
}

/** Pushes every record into `events` — the sink behind {@link createTestLogger}. */
export function collectSink(events: LogEvent[]): LogSink {
  return (event) => {
    events.push(event);
  };
}

/* ------------------------------------------------------------------ *
 * Adapters for existing loggers
 *
 * Each input type is *structural* — the shape the library's instance
 * already has — so nothing here imports (or depends on) pino, winston,
 * consola, log4js, tslog, bunyan or NestJS.
 * ------------------------------------------------------------------ */

/**
 * A logging library's level method that takes the message first, then the
 * record's fields and error as trailing arguments: consola, log4js, tslog,
 * winston's level methods, NestJS, and the contract core's `warn`/`error`
 * calls. The libraries' own variadic methods fit it.
 */
type MessageFirstLogFn = (
  message: string,
  ...extras: (string | Error | LogFields)[]
) => void;

/**
 * pino's and bunyan's level method, as this module calls it, fields first,
 * `(fields, message)`, and as the contract core does, message first. Both
 * libraries declare both forms.
 */
interface FieldsFirstLogFn {
  /** Fields first, then the message. */
  (fields: LogFields, message: string): void;
  /** The message first, then interpolation arguments. */
  (message: string, ...extras: (string | Error | LogFields)[]): void;
}

/**
 * A member only probed for, never called: any function fits, whatever it
 * takes, since every return value is assignable to `void`.
 */
type ProbedFn = (...args: never[]) => void;

/** Options shared by every adapter. */
export interface AdapterOptions {
  /**
   * Threshold applied *before* the library's own. Defaults to `"trace"`, so
   * the wrapped logger stays the authority on what it drops; set it to gate
   * records earlier.
   */
  level?: LogLevelThreshold;
  /** Name for the adapted logger. */
  name?: string;
  /** Fields bound to the adapted logger. */
  bindings?: LogFields;
}

/** Turns {@link AdapterOptions} into {@link CreateLoggerOptions} defaults. */
function adapterBase(options?: AdapterOptions): CreateLoggerOptions {
  return {
    level: options?.level ?? "trace",
    name: options?.name,
    bindings: options?.bindings,
  };
}

/**
 * A record's fields as one object, with any `Error` under `err` — the key
 * pino and bunyan serialise specially.
 */
function fieldsWithErr(event: LogEvent): LogFields {
  const fields = mergeLogFields(event);
  if (event.error) {
    fields.err = event.error;
  }
  return fields;
}

/** A record's fields and error as trailing arguments, omitting empty ones. */
function extraArgs(event: LogEvent): (LogFields | Error)[] {
  const fields = mergeLogFields(event);
  const extras: (LogFields | Error)[] = [];
  if (Object.keys(fields).length > 0) {
    extras.push(fields);
  }
  if (event.error) {
    extras.push(event.error);
  }
  return extras;
}

/** A pino logger, structurally. */
export interface PinoLike {
  /** Logs at pino's `trace`. */
  trace: FieldsFirstLogFn;
  /** Logs at pino's `debug`. */
  debug: FieldsFirstLogFn;
  /** Logs at pino's `info`. */
  info: FieldsFirstLogFn;
  /** Logs at pino's `warn`. */
  warn: FieldsFirstLogFn;
  /** Logs at pino's `error`. */
  error: FieldsFirstLogFn;
  /** Logs at pino's `fatal`. */
  fatal: FieldsFirstLogFn;
  /**
   * Derives a child logger. Present on pino, used here to recognise it. Never
   * called, so any signature fits.
   */
  child: ProbedFn;
  /** pino's current level, as a string. */
  level?: string;
  /** pino's own level check, delegated to when present. */
  isLevelEnabled?: (level: string) => boolean;
}

/**
 * Adapts a pino logger. Levels map one-to-one; fields go in pino's object
 * argument and an `Error` under `err`, so pino's serialisers apply as usual.
 */
export function fromPino(logger: PinoLike, options?: AdapterOptions): Logger {
  const isLevelEnabled = logger.isLevelEnabled;

  return createLogger({
    ...adapterBase(options),
    enabled:
      typeof isLevelEnabled === "function"
        ? (level) => isLevelEnabled.call(logger, level)
        : undefined,
    sink: (event) => {
      logger[event.level](fieldsWithErr(event), event.message);
    },
  });
}

/** A bunyan logger, structurally. */
export interface BunyanLike {
  /** Logs at bunyan's `trace`. */
  trace: FieldsFirstLogFn;
  /** Logs at bunyan's `debug`. */
  debug: FieldsFirstLogFn;
  /** Logs at bunyan's `info`. */
  info: FieldsFirstLogFn;
  /** Logs at bunyan's `warn`. */
  warn: FieldsFirstLogFn;
  /** Logs at bunyan's `error`. */
  error: FieldsFirstLogFn;
  /** Logs at bunyan's `fatal`. */
  fatal: FieldsFirstLogFn;
  /** Derives a child logger. Only probed for, so any signature fits. */
  child: ProbedFn;
  /**
   * bunyan exposes its level as a *function* — how it is told from pino.
   * Called with no argument, it returns the current level.
   */
  level: () => number | string;
}

/**
 * Adapts a bunyan logger. bunyan's numeric levels match this module's
 * (`trace` 10 … `fatal` 60), so its threshold is honoured directly.
 */
export function fromBunyan(
  logger: BunyanLike,
  options?: AdapterOptions,
): Logger {
  return createLogger({
    ...adapterBase(options),
    enabled: (level) => {
      const current = Number(logger.level());
      return Number.isFinite(current)
        ? LOG_LEVEL_VALUES[level] >= current
        : true;
    },
    sink: (event) => {
      logger[event.level](fieldsWithErr(event), event.message);
    },
  });
}

/** A winston logger, structurally. */
export interface WinstonLike {
  /** winston's level-first entry point: `log(level, message, meta)`. */
  log: (level: string, message: string, meta: LogFields) => void;
  /** Logs at winston's `error`. */
  error: MessageFirstLogFn;
  /** Logs at winston's `warn`. */
  warn: MessageFirstLogFn;
  /** Logs at winston's `info`. */
  info: MessageFirstLogFn;
  /** Logs at winston's `debug`, when the level set includes it. */
  debug?: MessageFirstLogFn;
  /** Logs at winston's `verbose`, when the level set includes it. */
  verbose?: MessageFirstLogFn;
  /** Logs at winston's `silly`, when the level set includes it. */
  silly?: MessageFirstLogFn;
  /**
   * The configured transports. A real winston logger always has this array,
   * which is what tells it apart from pino (when custom levels add `trace`
   * and `fatal`) and from tslog (which also has `log` and `silly`).
   */
  transports?: readonly LogValue[];
  /** winston's current level. */
  level?: string;
  /**
   * The level set (`{ name: priority }`). When it contains `trace` or
   * `fatal`, those are used directly instead of the npm-set fallbacks.
   */
  levels?: Record<string, number>;
  /** winston's own level check, delegated to when present. */
  isLevelEnabled?: (level: string) => boolean;
}

/**
 * winston level for each of ours. It has no `trace` or `fatal` in its default
 * (npm) set, so `trace` becomes `silly` and `fatal` becomes `error`.
 */
const WINSTON_LEVELS: Record<LogLevel, string> = {
  trace: "silly",
  debug: "debug",
  info: "info",
  warn: "warn",
  error: "error",
  fatal: "error",
};

/**
 * The winston level a record goes out at: our own name when the logger's
 * level set defines it, else the npm-set mapping in {@link WINSTON_LEVELS}.
 */
function winstonLevelFor(logger: WinstonLike, level: LogLevel): string {
  const levels = logger.levels;
  if (
    (level === "trace" || level === "fatal") &&
    typeof levels === "object" &&
    levels !== null &&
    Object.hasOwn(levels, level)
  ) {
    return level;
  }
  return WINSTON_LEVELS[level];
}

/** An `Error` as plain data, for {@link fromWinston}'s `meta.error`. */
interface WinstonErrorFields {
  /** The error's `name`. */
  name: string;
  /** The error's `message`. */
  message: string;
  /** The error's `stack`, when it has one. */
  stack?: string;
  /** The error's `code`, when it is a string or a number. */
  code?: string | number;
  /** The error's `cause`, itself as plain data when it is an `Error`. */
  cause?: LogValue;
  /** Any other own enumerable property of the error, as it was. */
  [key: string]: LogValue;
}

/** How many `cause` levels {@link winstonErrorFields} follows. */
const WINSTON_CAUSE_DEPTH = 5;

/**
 * An `Error` as a plain object winston's formats can print. Its `name`,
 * `message` and `stack` are not own enumerable properties, so winston's
 * `json` (and `logstash`, `prettyPrint`) format printed an `Error` in the
 * meta as `{}` (bunnery/bunnery#1423). Local rather than `serializeError`,
 * which would bring `node:buffer` into this browser-safe module.
 */
function winstonErrorFields(error: Error, depth = 0): WinstonErrorFields {
  const own: Record<string, LogValue> = {};
  for (const key of Object.keys(error)) {
    own[key] = readLogValue(Reflect.get(error, key));
  }
  const fields: WinstonErrorFields = {
    ...own,
    name: error.name || "Error",
    message: error.message,
  };
  if (error.stack) {
    fields.stack = error.stack;
  }
  const code = readLogValue(Reflect.get(error, "code"));
  const cause = readLogValue(error.cause);
  if (typeof code === "string" || typeof code === "number") {
    fields.code = code;
  }
  if (cause !== undefined) {
    fields.cause =
      cause instanceof Error && depth < WINSTON_CAUSE_DEPTH
        ? winstonErrorFields(cause, depth + 1)
        : cause;
  }
  return fields;
}

/**
 * Adapts a winston logger through its `log(level, message, meta)` entry
 * point. With the default npm levels `trace` goes out as `silly` and `fatal`
 * as `error` (flagged `fatal: true` in the meta); a custom level set that
 * defines `trace`/`fatal` receives them under their own names.
 *
 * An `Error` goes in `meta.error` as plain data (`name`, `message`, `stack`,
 * `code`, `cause` and its own properties, see {@link WinstonErrorFields}), so
 * winston's `json` format prints it rather than `{}`.
 */
export function fromWinston(
  logger: WinstonLike,
  options?: AdapterOptions,
): Logger {
  const isLevelEnabled = logger.isLevelEnabled;

  return createLogger({
    ...adapterBase(options),
    enabled:
      typeof isLevelEnabled === "function"
        ? (level) => isLevelEnabled.call(logger, winstonLevelFor(logger, level))
        : undefined,
    sink: (event) => {
      const meta = mergeLogFields(event);
      if (event.error) {
        meta.error = winstonErrorFields(event.error);
      }
      const level = winstonLevelFor(logger, event.level);
      if (event.level === "fatal" && level !== "fatal") {
        // This level set cannot represent `fatal`; keep the distinction.
        meta.fatal = true;
      }
      logger.log(level, event.message, meta);
    },
  });
}

/** A consola instance, structurally. */
export interface ConsolaLike {
  /** Logs at consola's `trace`. */
  trace: MessageFirstLogFn;
  /** Logs at consola's `debug`. */
  debug: MessageFirstLogFn;
  /** Logs at consola's `info`. */
  info: MessageFirstLogFn;
  /** Logs at consola's `warn`. */
  warn: MessageFirstLogFn;
  /** Logs at consola's `error`. */
  error: MessageFirstLogFn;
  /** Logs at consola's `fatal`, when present. */
  fatal?: MessageFirstLogFn;
  /** Derives a tagged instance — how consola is recognised. Never called. */
  withTag: ProbedFn;
  /** consola's numeric verbosity. */
  level?: number;
}

/** The consola verbosity each of our levels needs to be visible at. */
const CONSOLA_LEVELS: Record<LogLevel, number> = {
  fatal: 0,
  error: 0,
  warn: 1,
  info: 3,
  debug: 4,
  trace: 5,
};

/** Adapts a consola instance, honouring its numeric verbosity. */
export function fromConsola(
  logger: ConsolaLike,
  options?: AdapterOptions,
): Logger {
  return createLogger({
    ...adapterBase(options),
    enabled: (level) =>
      typeof logger.level === "number"
        ? logger.level >= CONSOLA_LEVELS[level]
        : true,
    sink: (event) => {
      const write =
        event.level === "fatal"
          ? (logger.fatal ?? logger.error)
          : logger[event.level];
      write.call(logger, event.message, ...extraArgs(event));
    },
  });
}

/** A log4js logger, structurally. */
export interface Log4jsLike {
  /** Logs at log4js's `TRACE`. */
  trace: MessageFirstLogFn;
  /** Logs at log4js's `DEBUG`. */
  debug: MessageFirstLogFn;
  /** Logs at log4js's `INFO`. */
  info: MessageFirstLogFn;
  /** Logs at log4js's `WARN`. */
  warn: MessageFirstLogFn;
  /** Logs at log4js's `ERROR`. */
  error: MessageFirstLogFn;
  /** Logs at log4js's `FATAL`. */
  fatal: MessageFirstLogFn;
  /** Adds sticky context — how log4js is recognised. */
  addContext: (key: string, value: LogValue) => void;
  /** log4js's own level check, delegated to when present. */
  isLevelEnabled?: (level?: string) => boolean;
}

/**
 * Adapts a log4js logger. Its `addContext` is sticky per logger rather than
 * per child, so bindings ride along as a trailing object instead.
 */
export function fromLog4js(
  logger: Log4jsLike,
  options?: AdapterOptions,
): Logger {
  const isLevelEnabled = logger.isLevelEnabled;

  return createLogger({
    ...adapterBase(options),
    enabled:
      typeof isLevelEnabled === "function"
        ? (level) => isLevelEnabled.call(logger, level.toUpperCase())
        : undefined,
    sink: (event) => {
      const write = logger[event.level] ?? logger.info;
      write.call(logger, event.message, ...extraArgs(event));
    },
  });
}

/**
 * A tslog logger, structurally. tslog v4 also has `silly` and a
 * `log(levelId, levelName, ...args)` method; neither is used here, and
 * `getSubLogger` is what distinguishes it from winston.
 */
export interface TslogLike {
  /** Logs at tslog's `trace`. */
  trace: MessageFirstLogFn;
  /** Logs at tslog's `debug`. */
  debug: MessageFirstLogFn;
  /** Logs at tslog's `info`. */
  info: MessageFirstLogFn;
  /** Logs at tslog's `warn`. */
  warn: MessageFirstLogFn;
  /** Logs at tslog's `error`. */
  error: MessageFirstLogFn;
  /** Logs at tslog's `fatal`. */
  fatal: MessageFirstLogFn;
  /** Derives a sub-logger — how tslog is recognised. Never called. */
  getSubLogger: ProbedFn;
}

/** Adapts a tslog logger; levels map one-to-one. */
export function fromTslog(logger: TslogLike, options?: AdapterOptions): Logger {
  return createLogger({
    ...adapterBase(options),
    sink: (event) => {
      const write = logger[event.level] ?? logger.info;
      write.call(logger, event.message, ...extraArgs(event));
    },
  });
}

/** A NestJS `LoggerService`, structurally. */
export interface NestLoggerLike {
  /** Nest's informational level. */
  log: MessageFirstLogFn;
  /** Nest's error level: `error(message, stack?, context?)`. */
  error: MessageFirstLogFn;
  /** Nest's warning level. */
  warn: MessageFirstLogFn;
  /** Nest's debug level, when enabled. */
  debug?: MessageFirstLogFn;
  /** Nest's most verbose level — how a Nest logger is recognised. */
  verbose?: MessageFirstLogFn;
  /** Nest 10+'s fatal level, when present. */
  fatal?: MessageFirstLogFn;
}

/** Picks the Nest method for a level, falling back through what exists. */
function nestMethodFor(
  logger: NestLoggerLike,
  level: LogLevel,
): MessageFirstLogFn {
  switch (level) {
    case "trace":
      return logger.verbose ?? logger.debug ?? logger.log;
    case "debug":
      return logger.debug ?? logger.log;
    case "warn":
      return logger.warn;
    case "error":
      return logger.error;
    case "fatal":
      return logger.fatal ?? logger.error;
    default:
      return logger.log;
  }
}

/**
 * Whether a Nest logger has a context of its own (`new Logger("App")`), which
 * it adds after the arguments it is given: a context passed as well would
 * then be printed as one more message.
 */
function hasOwnNestContext(logger: NestLoggerLike): boolean {
  const context = readLogValue(Reflect.get(logger, "context"));
  return typeof context === "string" && context !== "";
}

/**
 * Adapts a NestJS logger. `info` maps to Nest's `log` and `trace` to its
 * `verbose`; the logger's name is passed as Nest's trailing context string,
 * and an `Error`'s stack goes in the `stack` position of `error`. A Nest
 * logger with a context of its own (`new Logger("App")`) keeps it, and the
 * name goes in the fields as `name` instead.
 */
export function fromNestLogger(
  logger: NestLoggerLike,
  options?: AdapterOptions,
): Logger {
  const ownContext = hasOwnNestContext(logger);
  return createLogger({
    ...adapterBase(options),
    sink: (event) => {
      const merged = mergeLogFields(event);
      // With a context of its own, Nest appends it after what it is given,
      // so the name rides in the fields (a field of that name wins).
      const fields =
        ownContext && event.name !== undefined && !("name" in merged)
          ? { ...merged, name: event.name }
          : merged;
      // Nest's optional params: a stack or error, the fields, the context name.
      const params: (string | Error | LogFields)[] = [];

      if (event.level === "error" || event.level === "fatal") {
        if (event.error?.stack) {
          params.push(event.error.stack);
        }
      } else if (event.error) {
        params.push(event.error);
      }

      if (Object.keys(fields).length > 0) {
        params.push(fields);
      }
      if (event.name !== undefined && !ownContext) {
        params.push(event.name);
      }

      nestMethodFor(logger, event.level).call(logger, event.message, ...params);
    },
  });
}

/**
 * Adapts a console-like object — including anything that satisfied this
 * repo's previous `{ log, error, warn }` logger type.
 */
export function fromConsole(
  target: ConsoleLike,
  options?: AdapterOptions & {
    /** Record format, as in {@link consoleSink}. Defaults to `"pretty"`. */
    format?: "pretty" | "json";
  },
): Logger {
  return createLogger({
    ...adapterBase(options),
    sink: consoleSink({ console: target, format: options?.format }),
  });
}

/* ------------------------------------------------------------------ *
 * Detection
 * ------------------------------------------------------------------ */

/**
 * Anything accepted where a logger is asked for: a {@link Logger}, a bare
 * {@link LogSink}, or an instance of a supported logging library.
 */
export type LoggerLike =
  | Logger
  | LogSink
  | PinoLike
  | BunyanLike
  | WinstonLike
  | ConsolaLike
  | Log4jsLike
  | TslogLike
  | NestLoggerLike
  | ConsoleLike;

/**
 * True when `value` already implements {@link Logger}.
 *
 * Checks the members that set the contract apart from the libraries it
 * adapts, not just the level methods: a pino instance also has `child`,
 * `isLevelEnabled` and all six levels, but its `bindings` is a *method*, it
 * has no `log`, and its methods take `(fields, message)` — so accepting it
 * here would call it with the arguments reversed.
 */
export function isLogger(value: unknown): value is Logger {
  if (typeof value !== "object" || value === null) {
    return false;
  }

  const bindings = memberType(value, "bindings");
  return (
    bindings === "object" &&
    Reflect.get(value, "bindings") !== null &&
    memberType(value, "level") === "string" &&
    hasMethods(value, [
      "child",
      "isLevelEnabled",
      "trace",
      "debug",
      "info",
      "warn",
      "error",
      "fatal",
      "log",
    ])
  );
}

/** What the `typeof` operator can answer. */
type TypeOfResult =
  | "string"
  | "number"
  | "bigint"
  | "boolean"
  | "symbol"
  | "undefined"
  | "object"
  | "function";

/** What `typeof` says of `value[name]` (read through the prototype chain). */
function memberType(value: object, name: string): TypeOfResult {
  return typeof Reflect.get(value, name);
}

/** True when every named property of `value` is a function. */
function hasMethods(value: object, names: readonly string[]): boolean {
  return names.every((name) => memberType(value, name) === "function");
}

/** True when each named property of `value` is a function or absent. */
function hasOptionalMethods(value: object, names: readonly string[]): boolean {
  return names.every((name) => {
    const type = memberType(value, name);
    return type === "function" || type === "undefined";
  });
}

/** The six level methods, which pino, bunyan, log4js and tslog all have. */
const LEVEL_METHODS = [
  "trace",
  "debug",
  "info",
  "warn",
  "error",
  "fatal",
] as const;

/** A supported library's logger: what {@link resolveLogger} has to detect. */
type LibraryLogger = Exclude<LoggerLike, Logger | LogSink>;

/**
 * winston's markers: `log` plus a `transports` array, or `log` + `silly`
 * with no `getSubLogger` (which tslog v4 has, beside `log` and `silly`).
 */
function hasWinstonMarkers(value: LibraryLogger): boolean {
  return (
    memberType(value, "log") === "function" &&
    (Array.isArray(Reflect.get(value, "transports")) ||
      (memberType(value, "silly") === "function" &&
        memberType(value, "getSubLogger") !== "function"))
  );
}

/** True when `value` has every member {@link PinoLike} declares, as declared. */
function isPinoShaped(value: LibraryLogger): value is PinoLike {
  const level = memberType(value, "level");
  const isLevelEnabled = memberType(value, "isLevelEnabled");
  return (
    hasMethods(value, [...LEVEL_METHODS, "child"]) &&
    (level === "string" || isLevelEnabled === "function") &&
    (level === "string" || level === "undefined") &&
    hasOptionalMethods(value, ["isLevelEnabled"])
  );
}

/** True when `value` has every member {@link BunyanLike} declares. */
function isBunyanShaped(value: LibraryLogger): value is BunyanLike {
  return hasMethods(value, [...LEVEL_METHODS, "child", "level"]);
}

/** True when `value` has every member {@link WinstonLike} declares, as declared. */
function isWinstonShaped(value: LibraryLogger): value is WinstonLike {
  const level = memberType(value, "level");
  const levels = memberType(value, "levels");
  return (
    hasMethods(value, ["log", "error", "warn", "info"]) &&
    hasOptionalMethods(value, [
      "debug",
      "verbose",
      "silly",
      "isLevelEnabled",
    ]) &&
    (memberType(value, "transports") === "undefined" ||
      Array.isArray(Reflect.get(value, "transports"))) &&
    (level === "string" || level === "undefined") &&
    (levels === "object" || levels === "undefined")
  );
}

/** True when `value` has every member {@link ConsolaLike} declares, as declared. */
function isConsolaShaped(value: LibraryLogger): value is ConsolaLike {
  const level = memberType(value, "level");
  return (
    hasMethods(value, ["trace", "debug", "info", "warn", "error", "withTag"]) &&
    hasOptionalMethods(value, ["fatal"]) &&
    (level === "number" || level === "undefined")
  );
}

/** True when `value` has every member {@link Log4jsLike} declares. */
function isLog4jsShaped(value: LibraryLogger): value is Log4jsLike {
  return (
    hasMethods(value, [...LEVEL_METHODS, "addContext"]) &&
    hasOptionalMethods(value, ["isLevelEnabled"])
  );
}

/** True when `value` has every member {@link TslogLike} declares. */
function isTslogShaped(value: LibraryLogger): value is TslogLike {
  return hasMethods(value, [...LEVEL_METHODS, "getSubLogger"]);
}

/** True when `value` has every member {@link NestLoggerLike} declares, `verbose` included. */
function isNestShaped(value: LibraryLogger): value is NestLoggerLike {
  return (
    hasMethods(value, ["log", "warn", "error", "verbose"]) &&
    hasOptionalMethods(value, ["debug", "fatal"])
  );
}

/** True when `value` has every member {@link ConsoleLike} declares. */
function isConsoleShaped(value: LibraryLogger): value is ConsoleLike {
  return (
    hasMethods(value, ["log", "warn", "error"]) &&
    hasOptionalMethods(value, ["info", "debug", "trace"])
  );
}

/**
 * Normalises any supported logger into a {@link Logger}.
 *
 * A {@link Logger} is returned untouched. Otherwise the shape is detected in
 * a fixed order — pino, bunyan, winston, consola, log4js, tslog, NestJS,
 * console-like — and wrapped with the matching adapter. The markers:
 *
 * - winston: `log` plus a `transports` array (or `log` + `silly` with no
 *   `getSubLogger`). Checked ahead of pino's test, so a winston logger whose
 *   custom levels include `trace`/`fatal` is not mistaken for pino.
 * - pino: the six levels, `child`, and a string `level` or `isLevelEnabled`.
 * - bunyan: the six levels, `child`, and a `level` *function*.
 * - consola: `withTag`. log4js: `addContext`. tslog: `getSubLogger` (tslog v4
 *   also has `log` and `silly`, which is why winston's marker excludes it).
 * - NestJS: `log`/`warn`/`error` plus `verbose`. Console: `log`/`warn`/`error`.
 *
 * Call the adapter directly when you would rather not rely on detection.
 *
 * With no input, `fallback` is returned when given, else a default console
 * logger.
 *
 * The overloads keep what is known: a {@link Logger} (or a subtype of one)
 * comes back as its own type, and so does the `fallback` when the input is
 * absent.
 */
export function resolveLogger<L extends Logger>(input: L, fallback?: Logger): L;
export function resolveLogger<F extends Logger>(
  input: undefined | null,
  fallback: F,
): F;
export function resolveLogger(
  input?: LoggerLike | null,
  fallback?: Logger,
): Logger;
export function resolveLogger(
  input?: LoggerLike | null,
  fallback?: Logger,
): Logger {
  if (input === undefined || input === null) {
    return fallback ?? createLogger();
  }

  if (isLogger(input)) {
    return input;
  }

  if (typeof input === "function") {
    return createLogger({ level: "trace", sink: input });
  }

  // winston is tested ahead of pino because both pino's and tslog's shapes
  // overlap it: a winston logger with custom `trace`/`fatal` levels has
  // everything pino's test looks for, and tslog v4 has `log` and `silly`.
  const winstonShaped = hasWinstonMarkers(input);

  if (!winstonShaped && isPinoShaped(input)) {
    return fromPino(input);
  }

  if (isBunyanShaped(input)) {
    return fromBunyan(input);
  }

  if (winstonShaped && isWinstonShaped(input)) {
    return fromWinston(input);
  }

  if (isConsolaShaped(input)) {
    return fromConsola(input);
  }

  if (isLog4jsShaped(input)) {
    return fromLog4js(input);
  }

  if (isTslogShaped(input)) {
    return fromTslog(input);
  }

  if (isNestShaped(input)) {
    return fromNestLogger(input);
  }

  if (isConsoleShaped(input)) {
    return fromConsole(input);
  }

  throw new TypeError(
    "Unrecognised logger. Pass a Logger, a LogSink function, a console-like object, or a pino/bunyan/winston/consola/log4js/tslog/NestJS logger — or wrap yours with createLogger({ sink }).",
  );
}
