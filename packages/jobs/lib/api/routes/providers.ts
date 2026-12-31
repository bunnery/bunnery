import type { BunRequest, Logger } from "@bunnery/common";
import type { ProviderCheck } from "../../provider/define";
import type { RegisteredProvider } from "../../provider/registry";
import type {
  ProviderSchemaDto,
  ProviderValidationDto,
} from "../contract/types";
import type { AnyRouteDef, RouteServices } from "./define";
import { providerErrorFacts } from "../../provider/errors";
import {
  encodedForms,
  redactDetail,
  redactingLogger,
  textRedactor,
} from "../../provider/redact";
import {
  configuredProvider,
  configuredProviders,
} from "../../provider/registry";
import { COMPUTE_PROVIDER_API } from "../../provider/version";
import { isCredentialKey } from "../../shared/credentialKeys";
import { ConfigError, readErrorCode } from "../../shared/errors";
import { CODE_SHAPED } from "../../summon/controller";
import { decide } from "../auth";
import { DEFAULT_REDACT_REPLACEMENT } from "../contract/constants";
import { ApiError } from "../errors";
import {
  DEFAULT_PROVIDER_VALIDATE_TIMEOUT_MS,
  ProviderListSchema,
  ProviderParams,
  ProviderSchemaSchema,
  ProviderValidateBodySchema,
  ProviderValidationSchema,
} from "../schemas/providers";
import { jsonSchemaInput, toProviderDto } from "../serialize";
import { defineRoute } from "./define";
import { mapBounded } from "./support";
import type {
  JsonObject,
  JsonPrimitive,
  JsonValue,
} from "@bunnery/common/contract";
import type { LogValue } from "../../shared/logger";

/**
 * The compute provider routes (plugins §14.1): the providers configured in
 * the API's process (`GET /providers`), a preflight against one's platform
 * (`POST /providers/:id/validate`), and its config as a JSON Schema (`GET
 * /providers/:id/schema`).
 *
 * They read the per-process registry, not the `jobs` context: a provider is
 * configured in a process, whatever queue it serves. Everything served is
 * secret-free — the facts under the summon status's filter, every detail
 * redacted and capped, and the schema with its secret defaults dropped.
 */

/** What every provider route says about where its providers come from, once. */
const PROVIDERS_NOTE =
  "Providers are those configured in the API's process (each `provider(config)` call is one, `defineSummoner` included), whatever `jobs` context the API was given. An id is `name@version~<n>`, the nth instance of that `name@version` configured there: stable for that process's life, meaningless in another. `@`, `:` and `~` are URL-safe; percent-encode a scoped name's `/`. `authorize` is told the id as `provider`. Both actions are opt-in (off unless `actions` names them) because they disclose infrastructure.";

/**
 * How long a completed preflight's verdict is reused for the same provider
 * instance, in ms: a "Test connection" pressed twice, or by two operators,
 * reaches the platform once.
 */
export const PROVIDER_VALIDATE_REUSE_MS = 5_000;

/**
 * The route the list's per-provider `authorize` calls carry: one provider's
 * read, `GET /providers/:id/schema`, as `listQueues: "authorized"` carries
 * `GET /queues/:queue` — so a provider is listed exactly when its own read
 * would be allowed.
 */
const PROVIDER_READ_ROUTE = {
  method: "GET",
  path: "/providers/:id/schema",
} as const;

/** The most checks one preflight answer carries; the rest are dropped. */
const MAX_CHECKS = 64;

/** How a preflight's check status is served; anything else a provider answers is `fail`. */
const CHECK_STATUSES: ReadonlySet<string> = new Set(["pass", "warn", "fail"]);

/**
 * The JSON Schema keywords that carry a value, dropped everywhere in a served
 * schema (with every `x-*` key): a host's own secret baked in as a default is
 * indistinguishable from any other default.
 */
const VALUE_KEYWORDS: ReadonlySet<string> = new Set([
  "default",
  "example",
  "examples",
  "const",
]);

/** Keywords whose object maps names to schemas (besides `properties`): their keys are names. */
const NAME_MAPS: ReadonlySet<string> = new Set([
  "patternProperties",
  "$defs",
  "definitions",
  "dependentSchemas",
]);

/** Keywords whose schemas describe the same value as their parent: the path and flag carry over. */
const COMBINATORS: ReadonlySet<string> = new Set([
  "allOf",
  "anyOf",
  "oneOf",
  "not",
  "if",
  "then",
  "else",
]);

/** How deep a JSON Schema is copied; anything deeper is dropped. */
const MAX_SCHEMA_DEPTH = 64;

/** The provider with this id, or 404 `PROVIDER_NOT_FOUND`. */
function providerOf(id: string): RegisteredProvider {
  const entry = configuredProvider(id);
  if (entry === undefined) {
    throw new ApiError(
      "PROVIDER_NOT_FOUND",
      404,
      `No compute provider "${id}" is configured in this process`,
      { context: { provider: id } },
    );
  }
  return entry;
}

/** Why a preflight did not answer normally, before redaction. */
interface Failure {
  /** How it classifies. */
  kind: NonNullable<ProviderValidationDto["error"]>["kind"];
  /** A short explanation. */
  detail: string;
}

/** `value` if it is a code-shaped string, else `undefined`. */
function readCodeShaped(value: unknown): string | undefined {
  return typeof value === "string" && CODE_SHAPED.test(value)
    ? value
    : undefined;
}

/**
 * Classifies what a preflight threw, the way the summon controller would
 * record it: what building the facets threw (kept for good) as
 * `misconfigured`; a `ProviderError` by its kind, with its `platformCode`
 * (else its code) as the detail; a config that did not validate as
 * `misconfigured`, naming the invalid paths; anything else as `transient`,
 * with its code or name — never a message, which may be prose with a secret
 * in it.
 */
function readFailure(error: unknown, entry: RegisteredProvider): Failure {
  // What building the facets threw, kept for good: the config (or the
  // provider's code for it) is at fault, whatever the error's class.
  const buildError = entry.buildError();
  if (buildError !== undefined && error === buildError) {
    return {
      kind: "misconfigured",
      detail:
        (error instanceof Error
          ? (readCodeShaped(readErrorCode(error)) ?? readCodeShaped(error.name))
          : undefined) ?? "error",
    };
  }
  const provider = providerErrorFacts(error);
  if (provider !== undefined) {
    return {
      kind: provider.kind,
      detail: readCodeShaped(provider.platformCode) ?? provider.code,
    };
  }
  if (error instanceof ConfigError) {
    const paths = readIssuePaths(error.context?.issues);
    // A config that did not validate names its paths; a facet that could
    // not be built from a valid one is a `ConfigError` with none.
    return {
      kind: "misconfigured",
      detail:
        paths.length > 0
          ? `invalid config: ${[...new Set(paths)].join(", ")}`
          : (readCodeShaped(error.code) ?? "CONFIG"),
    };
  }
  if (error instanceof Error) {
    return {
      kind: "transient",
      detail:
        readCodeShaped(readErrorCode(error)) ??
        readCodeShaped(error.name) ??
        "error",
    };
  }
  return { kind: "transient", detail: "error" };
}

/**
 * The paths a config's validation issues name (`ConfigError.context.issues`),
 * `(root)` for an issue with none; `[]` when there are no issues.
 */
function readIssuePaths(issues: unknown): string[] {
  if (!Array.isArray(issues)) {
    return [];
  }
  return issues.map(readIssuePath);
}

/** The path one validation issue names, or `(root)` when it names none. */
function readIssuePath(issue: unknown): string {
  return typeof issue === "object" &&
    issue !== null &&
    "path" in issue &&
    typeof issue.path === "string" &&
    issue.path.length > 0
    ? issue.path
    : "(root)";
}

/** Whether a check status is one a preflight may answer. */
function isCheckStatus(value: unknown): value is ProviderCheck["status"] {
  return typeof value === "string" && CHECK_STATUSES.has(value);
}

/**
 * One check a preflight answered, normalised and redacted: a provider's
 * answer is read, not trusted, so an id that is not a string is sent as its
 * text (`"check"` when absent) and a status it does not know as `fail`.
 */
function readCheck<TSecret>(
  check: unknown,
  secrets: readonly TSecret[],
): ProviderValidationDto["checks"][number] {
  const item = typeof check === "object" && check !== null ? check : {};
  const id = "id" in item ? item.id : undefined;
  const detail = "detail" in item ? item.detail : undefined;
  return {
    id: redactDetail(String(id ?? "check"), secrets),
    status:
      "status" in item && isCheckStatus(item.status) ? item.status : "fail",
    ...(typeof detail === "string" && detail.length > 0
      ? { detail: redactDetail(detail, secrets) }
      : {}),
  };
}

/** A preflight's checks, normalised, redacted and capped. */
function toChecks<TSecret>(
  checks: readonly ProviderCheck[],
  secrets: readonly TSecret[],
): ProviderValidationDto["checks"] {
  return checks.slice(0, MAX_CHECKS).map((check) => readCheck(check, secrets));
}

/** What a timer resolves the race with when the preflight outlasts it. */
const TIMED_OUT: unique symbol = Symbol("timed out");

/**
 * Runs a provider's preflight, bounded by `timeoutMs`: its signal aborts at
 * the deadline, and the answer does not wait for a provider that ignores it.
 * Touches no controller: the preflight goes through `validate()` alone, which
 * waits for (or, after a failure, retries) the config's validation, as `ready`
 * would, and calls the definition's `validate`.
 */
async function preflight(
  entry: RegisteredProvider,
  timeoutMs: number,
  logger: Logger,
): Promise<{
  /** The verdict. */
  result: ProviderValidationDto;
  /** Whether it may be reused: not a timed-out (aborted) run. */
  reusable: boolean;
}> {
  const abort = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<typeof TIMED_OUT>((resolve) => {
    timer = setTimeout(() => {
      abort.abort(new Error("the preflight timed out"));
      resolve(TIMED_OUT);
    }, timeoutMs);
  });
  const running = Promise.resolve().then(() =>
    entry.configured.validate({ signal: abort.signal }),
  );
  // Answered or not, a late rejection must not go unhandled.
  running.catch(() => {});
  let outcome: readonly ProviderCheck[] | typeof TIMED_OUT;
  try {
    outcome = await Promise.race([running, deadline]);
  } catch (error) {
    const failure = readFailure(error, entry);
    const secrets = entry.secrets();
    redactingLogger(logger, secrets).warn("compute provider preflight failed", {
      provider: entry.id,
      kind: failure.kind,
      error,
    });
    return {
      result: {
        id: entry.id,
        ok: false,
        checks: [],
        error: {
          kind: failure.kind,
          detail: redactDetail(failure.detail, secrets),
        },
      },
      reusable: true,
    };
  } finally {
    clearTimeout(timer);
  }
  if (outcome === TIMED_OUT) {
    return {
      result: {
        id: entry.id,
        ok: false,
        checks: [],
        error: { kind: "transient", detail: "timeout" },
      },
      reusable: false,
    };
  }
  if (!Array.isArray(outcome)) {
    return {
      result: {
        id: entry.id,
        ok: false,
        checks: [],
        error: { kind: "transient", detail: "invalid-result" },
      },
      reusable: true,
    };
  }
  const checks = toChecks(outcome, entry.secrets());
  return {
    result: {
      id: entry.id,
      ok: checks.every((check) => check.status !== "fail"),
      checks,
    },
    reusable: true,
  };
}

/** Preflights running now, by provider id: a concurrent request joins one. */
const IN_FLIGHT = new Map<string, Promise<ProviderValidationDto>>();

/** Completed verdicts, by provider id, reused for {@link PROVIDER_VALIDATE_REUSE_MS}. */
const RECENT = new Map<
  string,
  {
    /** When it completed, epoch ms. */
    at: number;
    /** The verdict. */
    result: ProviderValidationDto;
  }
>();

/**
 * {@link preflight}, shared per provider instance (its registry id, so a
 * provider configured again is a new instance and never gets the old
 * config's verdict): a request while one runs joins it — with that run's
 * timeout, whatever its own — and a completed verdict is reused for
 * {@link PROVIDER_VALIDATE_REUSE_MS}. A timed-out run's verdict is served to
 * the requests that shared it, and never reused.
 */
async function sharedPreflight(
  entry: RegisteredProvider,
  timeoutMs: number,
  logger: Logger,
): Promise<ProviderValidationDto> {
  const recent = RECENT.get(entry.id);
  if (recent !== undefined) {
    if (Date.now() - recent.at < PROVIDER_VALIDATE_REUSE_MS) {
      return recent.result;
    }
    RECENT.delete(entry.id);
  }
  const running = IN_FLIGHT.get(entry.id);
  if (running !== undefined) {
    return await running;
  }
  const run = preflight(entry, timeoutMs, logger)
    .then(({ result, reusable }) => {
      if (reusable) {
        const kept = { at: Date.now(), result };
        RECENT.set(entry.id, kept);
        setTimeout(() => {
          if (RECENT.get(entry.id) === kept) {
            RECENT.delete(entry.id);
          }
        }, PROVIDER_VALIDATE_REUSE_MS).unref?.();
      }
      return result;
    })
    .finally(() => {
      IN_FLIGHT.delete(entry.id);
    });
  IN_FLIGHT.set(entry.id, run);
  return await run;
}

/**
 * A provider's `describe()` facts, or `{}` when it throws: one broken
 * provider must not take the whole list down. The failure is logged through
 * the provider's redacting logger with its name and code only, never its
 * message, which may hold a secret.
 */
function safeFacts(
  entry: RegisteredProvider,
  logger: Logger,
): Readonly<Record<string, string>> {
  try {
    return entry.configured.describe();
  } catch (error) {
    redactingLogger(logger, entry.secrets()).error(
      "compute provider describe() threw; its facts are left out",
      {
        provider: entry.id,
        thrown: error instanceof Error ? error.name : typeof error,
        ...(error instanceof Error &&
        readCodeShaped(readErrorCode(error)) !== undefined
          ? { code: readCodeShaped(readErrorCode(error)) }
          : {}),
      },
    );
    return {};
  }
}

/**
 * The providers a caller is shown: each one `authorize` allows
 * `providers.read` on, asked with its id as `provider` and the context its
 * own read carries ({@link PROVIDER_READ_ROUTE}),
 * at most `FAN_OUT` at a time. Order is kept. A throwing `authorize` rejects,
 * and the request fails as any route's does.
 */
async function visibleProviders(
  services: RouteServices,
  req: BunRequest,
): Promise<RegisteredProvider[]> {
  const entries = configuredProviders();
  const allowed = await mapBounded(
    entries,
    async (entry) =>
      (
        await decide(services.config, req, {
          action: "providers.read",
          transport: "http",
          provider: entry.id,
          route: PROVIDER_READ_ROUTE,
        })
      ).allow,
  );
  return entries.filter((_, index) => allowed[index]);
}

/**
 * Whether a value in a schema is a declared secret's value: a string equal to
 * one (of any length) in any of its encoded forms ({@link encodedForms}: as
 * it is, URL- or form-encoded, regex-escaped), or a number whose text is
 * one's (`918273` for a secret of `918273` or `"918273"`).
 */
function secretEquals(
  secrets: readonly LogValue[],
): (value: string | number) => boolean {
  const texts = new Set(
    secrets
      .filter(
        (secret): secret is string | number | bigint =>
          (typeof secret === "string" && secret.length > 0) ||
          (typeof secret === "number" && Number.isFinite(secret)) ||
          typeof secret === "bigint",
      )
      .flatMap((secret) =>
        typeof secret === "string" ? encodedForms(secret) : [String(secret)],
      ),
  );
  return (value) => texts.has(String(value));
}

/** The root-level definition maps a local `$ref` can point into. */
const DEFINITION_MAPS = ["$defs", "definitions"] as const;

/** Whether a value is a JSON object (not an array). */
function isObject(value: JsonValue | undefined): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Whether a key is one of the root definition maps. */
function isDefinitionMap(key: string): key is (typeof DEFINITION_MAPS)[number] {
  return DEFINITION_MAPS.some((map) => map === key);
}

/**
 * A converter's document as JSON, before it is copied: anything that is not
 * JSON (a function, a `bigint`, a symbol, a class instance, a `Date`) is
 * dropped, as is a reference back to an object on its own path (a cycle) and
 * an object nested deeper than one level past {@link MAX_SCHEMA_DEPTH}, which
 * the copy drops in any case (its maps are read one level below a node).
 * Numbers are kept as they are: the copy drops a non-finite one.
 */
function readSchemaJson(
  value: unknown,
  depth = 0,
  walking: Set<object> = new Set(),
): JsonValue | undefined {
  if (
    value === null ||
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "boolean"
  ) {
    return value;
  }
  if (
    typeof value !== "object" ||
    depth > MAX_SCHEMA_DEPTH + 1 ||
    walking.has(value)
  ) {
    return undefined;
  }
  walking.add(value);
  try {
    if (Array.isArray(value)) {
      const items: JsonValue[] = [];
      for (const item of value) {
        const read = readSchemaJson(item, depth + 1, walking);
        if (read !== undefined) {
          items.push(read);
        }
      }
      return items;
    }
    const proto = Reflect.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) {
      return undefined;
    }
    const out: JsonObject = {};
    for (const [key, member] of Object.entries(value)) {
      const read = readSchemaJson(member, depth + 1, walking);
      if (read !== undefined) {
        out[key] = read;
      }
    }
    return out;
  } finally {
    walking.delete(value);
  }
}

/**
 * Where a `$ref` points in this document: into a root definition
 * (`#/$defs/X/...` or `#/definitions/X/...`, anything under `X` counting as
 * `X`), anywhere else in the document (`#`, `#/properties/x`, a plain-name
 * anchor: the root, failing closed), or `undefined` for a ref to another
 * document, which has nothing here to copy. Percent-encoding and the
 * JSON-pointer escapes (`~1` for `/`, `~0` for `~`) are undone per segment.
 */
function localTarget(ref: string):
  | {
      /** A root definition. */
      kind: "definition";
      /** Its map. */
      map: (typeof DEFINITION_MAPS)[number];
      /** Its name. */
      name: string;
    }
  | {
      /** The whole document. */
      kind: "root";
    }
  | undefined {
  let decoded = ref;
  try {
    decoded = decodeURIComponent(ref);
  } catch {
    // Not percent-encoded: read as it is.
  }
  if (!decoded.startsWith("#")) {
    return undefined;
  }
  const pointer = decoded.slice(1);
  if (!pointer.startsWith("/")) {
    return { kind: "root" };
  }
  const [first, second] = pointer
    .slice(1)
    .split("/")
    .map((segment) => segment.replaceAll("~1", "/").replaceAll("~0", "~"));
  const map = DEFINITION_MAPS.find((name) => name === first);
  if (map !== undefined && second !== undefined && second.length > 0) {
    return { kind: "definition", map, name: second };
  }
  return { kind: "root" };
}

/**
 * The root definitions a secret reaches: every `#/$defs/X` or
 * `#/definitions/X` a `$ref` under a secret or credential-named property
 * names — through nested properties and combinators, in the root schema or
 * inside any definition — and, transitively,
 * every one those definitions reach in turn, since everything inside a
 * definition a secret uses describes the secret. A pointer into a
 * definition (`#/$defs/X/properties/y`) flags all of `X`; a pointer anywhere
 * else in the document (`#`, `#/properties/x`) flags the root, and with it
 * every enum in the document. Answered as `"<map>/<name>"` keys, and whether
 * the root is flagged. A `$ref` to another document flags nothing: there is
 * nothing here to copy.
 */
function secretDefinitions(
  root: JsonValue,
  secretPaths: ReadonlySet<string>,
): {
  /** The flagged root definitions, as `"<map>/<name>"`. */
  definitions: ReadonlySet<string>;
  /** Whether a secret points at the root or elsewhere outside the definitions. */
  root: boolean;
} {
  const flagged = new Set<string>();
  let rootFlagged = false;
  const queue: JsonValue[] = [];
  const seen = new Set<object>();
  /** Walks `node` as {@link sanitizeSchema} does, noting refs reached under a secret. */
  function scan(
    node: JsonValue | undefined,
    depth: number,
    path: string | undefined,
    secret: boolean,
    isRoot: boolean,
  ): void {
    if (typeof node !== "object" || node === null || depth > MAX_SCHEMA_DEPTH) {
      return;
    }
    if (seen.has(node)) {
      return;
    }
    seen.add(node);
    try {
      if (Array.isArray(node)) {
        for (const item of node) {
          scan(item, depth + 1, path, secret, false);
        }
        return;
      }
      for (const [key, child] of Object.entries(node)) {
        if (key === "$ref" && secret && typeof child === "string") {
          const target = localTarget(child);
          if (target?.kind === "root") {
            rootFlagged = true;
          } else if (target !== undefined) {
            const id = `${target.map}/${target.name}`;
            if (!flagged.has(id)) {
              flagged.add(id);
              const map = isObject(root) ? root[target.map] : undefined;
              const definition = isObject(map) ? map[target.name] : undefined;
              if (definition !== undefined) {
                queue.push(definition);
              }
            }
          }
        } else if (key === "properties" && isObject(child)) {
          for (const [name, schema] of Object.entries(child)) {
            let at: string | undefined;
            if (path !== undefined) {
              at = path === "" ? name : `${path}.${name}`;
            }
            scan(
              schema,
              depth + 2,
              at,
              secret ||
                isCredentialKey(name) ||
                (at !== undefined && secretPaths.has(at)),
              false,
            );
          }
        } else if (isRoot && isDefinitionMap(key)) {
          // Reached only through a `$ref`: scanned when one flags them.
        } else if (NAME_MAPS.has(key) && isObject(child)) {
          for (const [name, schema] of Object.entries(child)) {
            scan(
              schema,
              depth + 2,
              undefined,
              secret || isCredentialKey(name),
              false,
            );
          }
        } else if (COMBINATORS.has(key)) {
          scan(child, depth + 1, path, secret, false);
        } else {
          scan(child, depth + 1, undefined, secret, false);
        }
      }
    } finally {
      seen.delete(node);
    }
  }
  scan(root, 0, "", false, true);
  // Every definition too, not yet as a secret: a credential-named property
  // inside one flags what it references, whoever references the definition.
  if (isObject(root)) {
    for (const map of DEFINITION_MAPS) {
      const definitions = root[map];
      if (isObject(definitions)) {
        for (const definition of Object.values(definitions)) {
          scan(definition, 1, undefined, false, false);
        }
      }
    }
  }
  // A flagged definition is secret throughout: whatever it references is too.
  while (queue.length > 0) {
    scan(queue.shift(), 1, undefined, true, false);
  }
  return { definitions: flagged, root: rootFlagged };
}

/** Whether a value is a JSON scalar: a string, number, boolean or `null`. */
function isScalar(value: JsonValue): value is JsonPrimitive {
  return (
    value === null ||
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "boolean"
  );
}

/**
 * An `enum`'s choices, served: `undefined` (the keyword dropped) unless it is
 * an array of scalars only — an object or array among them is data a host
 * may have baked a secret into, which redaction by shape cannot see — else
 * each redacted by `scalar`, a dropped one left out, and `undefined` when
 * none is left.
 */
function enumChoices(
  value: JsonValue,
  scalar: (node: JsonPrimitive) => JsonPrimitive | undefined,
): JsonPrimitive[] | undefined {
  if (!Array.isArray(value) || !value.every(isScalar)) {
    return undefined;
  }
  const choices: JsonPrimitive[] = [];
  for (const item of value) {
    const served = scalar(item);
    if (served !== undefined) {
      choices.push(served);
    }
  }
  return choices.length > 0 ? choices : undefined;
}

/**
 * A JSON Schema, copied secret-free. A host bakes its own values into a
 * schema — `z.string().default(process.env.TOKEN)`, an OpenAPI `example`,
 * an `x-` extension — wherever its library puts them: under `$defs` behind a
 * `$ref`, inside `allOf`, as an object-level `default` holding the whole
 * config. So the value keywords are removed **everywhere**, whatever
 * property they sit on:
 *
 * - `default`, `example`, `examples`, `const` and every `x-*` key are
 *   dropped at every level (root, nested, `$defs`/`definitions`,
 *   combinators); a config form built from the answer gets no pre-filled
 *   values;
 * - `enum` (the allowed choices) is kept, except under a property that is a
 *   declared secret or has a credential's name (and everything under it,
 *   combinators included), where it is dropped too — and in every root
 *   definition (`$defs`, `definitions`) such a property reaches through
 *   `$ref`, transitively ({@link secretDefinitions}); a pointer into a
 *   definition flags all of it, and one anywhere else in the document (`#`)
 *   flags every enum in it. A definition reached from both a secret and a
 *   non-secret property counts as secret. An enum with any non-scalar
 *   value (an object, an array) is dropped wherever it is: its values are
 *   data, not schema;
 * - every other string is redacted as a detail is (declared secrets by value,
 *   credential shapes), a string equal to a declared secret is replaced
 *   whatever its length, and a number equal to one is dropped;
 * - anything that is not JSON (a function, a cycle, a class instance), or
 *   deeper than {@link MAX_SCHEMA_DEPTH}, is dropped.
 *
 * Keys naming properties or definitions (`properties`, `patternProperties`,
 * `$defs`, `definitions`, `dependentSchemas`) are names, not keywords: a
 * property called `default` is kept.
 */
function sanitizeSchema(
  value: JsonObject,
  secrets: readonly LogValue[],
  secretPaths: ReadonlySet<string>,
): JsonObject {
  const redact = textRedactor(secrets);
  const isSecret = secretEquals(secrets);
  const reached = secretDefinitions(value, secretPaths);
  const flagged = reached.definitions;
  const walking = new Set<object>();
  /** A scalar, redacted; `undefined` when it must be dropped. */
  const scalar = (node: JsonPrimitive): JsonPrimitive | undefined => {
    if (typeof node === "string") {
      return isSecret(node) ? DEFAULT_REDACT_REPLACEMENT : redact(node);
    }
    if (typeof node === "number") {
      return Number.isFinite(node) && !isSecret(node) ? node : undefined;
    }
    return node;
  };
  /**
   * Copies a map of names to schemas, each under `pathOf(name)`, flagged
   * secret as its parent is, by its name, by its path, or when `flaggedIn`
   * (a root definition map) names it as reached from a secret.
   */
  function names(
    node: JsonObject,
    depth: number,
    secret: boolean,
    pathOf: (name: string) => string | undefined,
    flaggedIn?: string,
  ): JsonObject {
    const out: JsonObject = {};
    for (const [name, schema] of Object.entries(node)) {
      const at = pathOf(name);
      const sub = copy(
        schema,
        depth + 1,
        at,
        secret ||
          isCredentialKey(name) ||
          (at !== undefined && secretPaths.has(at)) ||
          (flaggedIn !== undefined && flagged.has(`${flaggedIn}/${name}`)),
      );
      if (sub !== undefined) {
        out[redact(name)] = sub;
      }
    }
    return out;
  }
  /** Copies one schema node (see above). */
  function copy(
    node: JsonValue,
    depth: number,
    path: string | undefined,
    secret: boolean,
  ): JsonValue | undefined {
    if (isScalar(node)) {
      return scalar(node);
    }
    if (depth > MAX_SCHEMA_DEPTH || walking.has(node)) {
      return undefined;
    }
    walking.add(node);
    try {
      if (Array.isArray(node)) {
        const items: JsonValue[] = [];
        for (const item of node) {
          const sub = copy(item, depth + 1, path, secret);
          if (sub !== undefined) {
            items.push(sub);
          }
        }
        return items;
      }
      return copyObject(node, depth, path, secret);
    } finally {
      walking.delete(node);
    }
  }
  /** Copies one schema object (see above). */
  function copyObject(
    node: JsonObject,
    depth: number,
    path: string | undefined,
    secret: boolean,
  ): JsonObject {
    const out: JsonObject = {};

    for (const [key, child] of Object.entries(node)) {
      if (
        VALUE_KEYWORDS.has(key) ||
        key.startsWith("x-") ||
        (secret && key === "enum")
      ) {
        continue;
      }
      if (key === "enum") {
        // Enum values are data, not schema: kept only when every one is a
        // scalar, each redacted as any scalar is.
        const choices = enumChoices(child, scalar);
        if (choices !== undefined) {
          out.enum = choices;
        }
        continue;
      }
      let sub: JsonValue | undefined;
      if (isObject(child) && key === "properties") {
        const parent = path;
        sub = names(child, depth + 1, secret, (name) => {
          if (parent === undefined) {
            return undefined;
          }
          return parent === "" ? name : `${parent}.${name}`;
        });
      } else if (isObject(child) && NAME_MAPS.has(key)) {
        sub = names(
          child,
          depth + 1,
          secret,
          () => undefined,
          depth === 0 && isDefinitionMap(key) ? key : undefined,
        );
      } else if (COMBINATORS.has(key)) {
        // A branch describes the same value: it keeps the path and flag.
        sub = copy(child, depth + 1, path, secret);
      } else {
        // `items`, `additionalProperties` and the like describe values
        // under this one: no config path, the flag kept.
        sub = copy(child, depth + 1, undefined, secret);
      }
      if (sub !== undefined) {
        out[redact(key)] = sub;
      }
    }

    return out;
  }
  // A secret pointing at the root makes the whole document secret: every
  // enum in it is dropped.
  return copyObject(value, 0, "", reached.root);
}

/** A provider's config as a JSON Schema, or 404 `PROVIDER_SCHEMA_NOT_FOUND`. */
function configSchemaOf(entry: RegisteredProvider): ProviderSchemaDto {
  const unavailable = (why: string, context: { provider: string }) =>
    new ApiError("PROVIDER_SCHEMA_NOT_FOUND", 404, why, { context });
  const input = jsonSchemaInput(entry.definition.config);
  if (input === undefined) {
    throw unavailable(
      `Compute provider "${entry.id}" has no config schema that implements Standard JSON Schema: show its facts instead`,
      { provider: entry.id },
    );
  }
  let produced: ReturnType<typeof input>;
  try {
    produced = input({ target: "draft-2020-12" });
  } catch {
    throw unavailable(
      `Compute provider "${entry.id}"'s config schema could not produce a draft-2020-12 JSON Schema`,
      { provider: entry.id },
    );
  }
  // A converter is the host's code: what it produced is read as JSON, not trusted.
  const document = readSchemaJson(produced);
  if (!isObject(document)) {
    throw unavailable(
      `Compute provider "${entry.id}"'s config schema produced no JSON Schema object`,
      { provider: entry.id },
    );
  }
  const secrets = entry.secrets();
  return {
    id: entry.id,
    target: "draft-2020-12",
    schema: sanitizeSchema(
      document,
      secrets,
      new Set(entry.definition.secrets ?? []),
    ),
  };
}

/** The compute provider routes. */
export function providerRoutes(): AnyRouteDef[] {
  return [
    defineRoute({
      method: "GET",
      path: "/providers",
      operationId: "listProviders",
      action: "providers.read",
      mode: "jobs",
      summary: "The compute providers configured in this process",
      description: `Every compute provider configured in the API's process that the caller may read, oldest first — its id, identity, readiness, secret-free facts, and whether it has a preflight and a JSON Schema for its config — and the plugin API versions this @bunnery/jobs speaks. Never a config value. An empty list when none is configured.\n\n**Filtered per provider.** After the request's own call (\`providers.read\`, no \`provider\`), \`authorize\` is asked once per configured provider, with its id as \`provider\` and the \`route\` its own read carries, \`GET /providers/:id/schema\` (as \`listQueues: "authorized"\` asks with \`GET /queues/:queue\`), at most 16 at a time; a provider it denies is left out. An \`authorize\` that throws fails the request.\n\n\`readiness\` is about the provider's config alone: \`ready\` once it validated and the facets were built. A summon controller that refuses a ready provider for its policy (a scale style without \`release\`, a lifetime over the platform's cap) shows that as \`failed\` on that queue's summon status, not here. A provider whose \`describe()\` throws is listed with \`facts: {}\`, and the failure logged by name and code.\n\n${PROVIDERS_NOTE}`,
      tags: ["Providers"],
      responses: { 200: ProviderListSchema },
      handler: async ({ req, services }) => ({
        body: {
          api: {
            core: COMPUTE_PROVIDER_API.core,
            summon: COMPUTE_PROVIDER_API.summon,
            execute: COMPUTE_PROVIDER_API.execute,
          },
          providers: (await visibleProviders(services, req)).map((entry) =>
            toProviderDto(
              entry,
              safeFacts(entry, services.config.logger),
              services.config.serialize,
            ),
          ),
        },
      }),
    }),
    defineRoute({
      method: "POST",
      path: "/providers/:id/validate",
      operationId: "validateProvider",
      action: "providers.validate",
      mode: "jobs",
      summary: "Test connection: run a provider's preflight",
      description: `Runs the provider's preflight, \`ConfiguredProvider.validate()\`: waits for its config (an asynchronous schema validates it again after a failure, as \`ready\` would), then asks the platform whether it is reachable — credentials, cluster, function — without starting compute. Bounded by \`timeoutMs\`; changes no summon controller's state.\n\n**Shared per provider instance.** A request while a preflight of the same provider runs joins it (and its timeout, whatever its own \`timeoutMs\`), and a completed verdict is reused for 5 s, so a button pressed twice reaches the platform once. A timed-out run's verdict is answered to the requests that shared it and never reused. The key is the id: a provider configured again is a new instance, and never gets the old config's verdict. \`authorize\` is still asked for every request, with the id as \`provider\`.\n\nAnswers 200 with the verdict: \`ok\` and the checks, or an \`error\` whose \`kind\` tells a bad config (\`misconfigured\`) or credentials (\`auth\`) from a platform that is failing for now (\`transient\`, \`throttled\`, \`quota\`). A config whose facets could not be built is \`misconfigured\`; any other throw that is not a \`ProviderError\` is \`transient\`; a timeout is \`transient\` with detail \`timeout\`. Every detail is redacted and cut to 128 characters.\n\n\`providers.validate\` is opt-in and a mutation: \`readOnly\` removes it, since it uses the provider's credentials.\n\n${PROVIDERS_NOTE}`,
      tags: ["Providers"],
      params: ProviderParams,
      body: ProviderValidateBodySchema,
      bodyOptional: true,
      responses: { 200: ProviderValidationSchema },
      errors: ["PROVIDER_NOT_FOUND"],
      target: ({ params }) => ({ provider: params.id }),
      handler: async ({ params, body, services }) => ({
        body: await sharedPreflight(
          providerOf(params.id),
          body.timeoutMs ?? DEFAULT_PROVIDER_VALIDATE_TIMEOUT_MS,
          services.config.logger,
        ),
      }),
    }),
    defineRoute({
      method: "GET",
      path: "/providers/:id/schema",
      operationId: "getProviderSchema",
      action: "providers.read",
      mode: "jobs",
      summary: "A provider's config as a JSON Schema, for a config form",
      description: `The provider's config schema as a draft-2020-12 JSON Schema, from its Standard JSON Schema converter (\`~standard.jsonSchema.input({ target: "draft-2020-12" })\`), made secret-free. \`default\`, \`example\`, \`examples\`, \`const\` and every \`x-*\` key are removed **everywhere** — root, nested, \`$defs\`/\`definitions\` and combinators — since a host's own secret baked in as a default looks like any other: a config form gets no pre-filled values. \`enum\` is kept, except under a property that is a declared secret or has a credential's name, and in every definition such a property reaches through \`$ref\`, transitively (one reached from both a secret and a non-secret property counts as secret; a pointer into a definition counts as all of it, and one anywhere else in the document, \`#\` included, drops every enum). Enums with non-scalar values are dropped wherever they are. Every other string is redacted; a string equal to a declared secret is replaced and a number equal to one dropped. 404 \`PROVIDER_SCHEMA_NOT_FOUND\` when the schema has no such converter (show the provider's facts instead) or it fails; \`GET /providers\`' \`configSchema\` says which beforehand.\n\n${PROVIDERS_NOTE}`,
      tags: ["Providers"],
      params: ProviderParams,
      responses: { 200: ProviderSchemaSchema },
      errors: ["PROVIDER_NOT_FOUND", "PROVIDER_SCHEMA_NOT_FOUND"],
      target: ({ params }) => ({ provider: params.id }),
      handler: ({ params }) => ({
        body: configSchemaOf(providerOf(params.id)),
      }),
    }),
  ];
}
