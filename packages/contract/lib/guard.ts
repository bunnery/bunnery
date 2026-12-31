/**
 * Guards: one compiled check per contract side, under one policy.
 *
 * A **receiver** parses, handing on each part's output; a **sender** checks
 * and hands back the very message it was given (plan §4.1.3). A guard
 * returns a {@link ContractError} rather than throwing, and is compiled once
 * with a plan per key, which keeps a side or key with no schema free: the
 * same message back, synchronously, with nothing allocated.
 */
import type { IssueFormat } from "./issues";
import type { StandardSchemaV1 } from "./standardSchema";
import type { KeyedDecl } from "./transport";
import type { ContractLogger } from "./logger";
import type { MediaMatcher } from "./media";
import type { ProtoKeyRule } from "./protoKeys";
import type {
  AnyContract,
  GuardOptions,
  IssueContext,
  MaybePromise,
  MediaMap,
  PartDecl,
  PartsDecl,
  Policy,
  Received,
  Schema,
  Sent,
  Side,
  StandardOutcome,
  ValidationIssue,
} from "./model";
import { runSchema } from "./issues";
import { resolveContractLogger } from "./logger";
import { compileMediaMap } from "./media";
import { declaresVariants } from "./model";
import { readError } from "./readError";
import { checkProtoKeyRule, stripProtoKeys } from "./protoKeys";
import { isDocumented } from "./schemas";
import { isSchema, readKeyed, readShape } from "./transport";

/** Raised (or returned by a guard) when a message fails its contract under `"error"`. */
export class ContractError extends Error {
  /** Every issue, value-free. */
  readonly issues: readonly ValidationIssue[];
  /** Where the issues were found. */
  readonly context: IssueContext;

  /**
   * @param issues  The issues found; their messages and paths go into the
   *   error's message, which therefore holds no received value either.
   * @param context Where they were found.
   */
  constructor(issues: readonly ValidationIssue[], context: IssueContext) {
    const where = `${context.transport} ${context.side}${context.key === undefined ? "" : ` ${context.key}`}`;
    const summary = issues
      .map((i) => `${i.target}${i.path ? `.${i.path}` : ""}: ${i.message}`)
      .join("; ");
    super(`${where} failed its contract: ${summary}`);
    this.name = "ContractError";
    this.issues = issues;
    this.context = context;
  }
}

/**
 * A compiled check of one side. A receiver's resolves to the parsed message
 * (each part's output); a sender's to the very message it was given, since
 * the sender's value is what goes on the wire. Either resolves to a
 * {@link ContractError} on a mismatch under `"error"`; it never throws one.
 */
export interface Guard<In, Out> {
  /**
   * Checks `message`; synchronous when every schema it runs is. The type
   * cannot tell which schemas those are (Standard Schema types every
   * `validate` as possibly async), so it is always {@link MaybePromise}:
   * `await` the call, or use {@link Guard.sync} where every schema is
   * synchronous.
   */
  (message: In): MaybePromise<Out | ContractError>;
  /**
   * Checks `message` like a call to the guard, typed without the `Promise`:
   * for a side whose every schema checks synchronously (zod, valibot,
   * arktype, or none). Throws a `TypeError` when a schema answers with a
   * `Promise` (yup, an async refinement), abandoning that check: call the
   * guard and `await` it there instead. Like the call, it returns a
   * {@link ContractError} on a mismatch, never throws one.
   */
  readonly sync: (message: In) => Out | ContractError;
  /**
   * `false` when the side has nothing to check (no schema, or `"off"`): the
   * guard is then the identity, and an adapter may skip the call.
   */
  readonly checks: boolean;
  /**
   * Whether a message with this key would be checked at all, so a router or
   * topic table can decide once per key, beside its handler, and skip the
   * guard where it is `false`. `true` for an undeclared key under
   * `undeclaredKey: "report"`; on an unkeyed side it is {@link checks}.
   */
  readonly checksKey: (key: string | number) => boolean;
}

/** The parts a message shape checks, in the order the contract declares them. */
type Plan = readonly (readonly [part: string, decl: PartDecl])[];

/** What a schema's `validate` gives a guard: the output, typed as the spec types an erased schema's. */
type PartOutput = StandardSchemaV1.InferOutput<Schema>;

/** One part's outcome: its output, or its issues. */
type PartOutcome = StandardOutcome<PartOutput>;

/** Whether a part declaration does nothing at runtime: `documented()`, or a media map of only those. */
function documentsOnly(decl: PartDecl): boolean {
  if (decl === null) return false;
  if (isSchema(decl)) return isDocumented(decl);
  const members = Object.values(decl);
  return members.length > 0 && members.every(isDocumented);
}

/** The parts of one message shape worth checking. */
function toPlan(parts: PartsDecl): Plan {
  return Object.entries(parts).filter(
    (entry): entry is [string, PartDecl] =>
      entry[1] !== undefined && !documentsOnly(entry[1]),
  );
}

/** A key in canonical integer form (`"200"`), which a message may also give as a number. */
const INTEGER_KEY = /^(?:0|[1-9]\d*)$/;

/**
 * The guard of a side with nothing to check: returns its argument, allocates
 * nothing. Generic, so it is a guard of any message type.
 */
const identity = Object.assign(<M>(message: M): M => message, {
  checks: false,
  checksKey: (_key: string | number): boolean => false,
  sync: <M>(message: M): M => message,
});

/** Takes a rejection off a promise nobody will await, so it is not reported as unhandled. */
function ignoreRejection(): void {}

/** Each media map's compiled matcher, built on its first message. */
const MATCHERS = new WeakMap<MediaMap, MediaMatcher<Schema | null>>();

/**
 * The declared entry a media type falls under (`lib/contract/media.ts`):
 * parameters stripped on both sides, case ignored, the most specific key
 * winning (exact, then `type/*`, then `*\/*`).
 */
function mediaEntry(
  map: MediaMap,
  mediaType: string,
): [declared: string, schema: Schema | null] | undefined {
  let matcher = MATCHERS.get(map);
  if (matcher === undefined) {
    matcher = compileMediaMap<Schema | null>(map, "contract media map");
    MATCHERS.set(map, matcher);
  }
  const found = matcher.match(mediaType);
  return found === undefined ? undefined : [found[0].declared, found[1]];
}

/** The declared keys, for an undeclared-key message: never the key received. */
function declaredList(keys: readonly string[]): string {
  const shown = keys.slice(0, 10).join(", ");
  return keys.length > 10 ? `${shown}, …` : shown;
}

/** A message's key, when it is one a plan can be found by: a string or a number. */
function readKey(value: unknown): string | number | undefined {
  return typeof value === "string" || typeof value === "number"
    ? value
    : undefined;
}

/**
 * A media-typed part's value, `{ mediaType, value }`: its media type when
 * that is a string, and its value; `undefined` when it is not such an object.
 */
function readMediaValue(
  value: unknown,
): { readonly mediaType: string; readonly value: PartOutput } | undefined {
  if (
    typeof value !== "object" ||
    value === null ||
    !("mediaType" in value) ||
    typeof value.mediaType !== "string"
  ) {
    return undefined;
  }
  return {
    mediaType: value.mediaType,
    value: "value" in value ? value.value : undefined,
  };
}

/**
 * Checks one part of a message. A receiver's part is what arrived, so its
 * prototype-pollution keys are stripped in place by `strip`'s rule before
 * the schema runs, as `validateStandard` does; a sender's (`strip`
 * `undefined`) is the owner's own message, handed back as given, so it is
 * never touched.
 */
function checkPart(
  part: string,
  decl: PartDecl,
  value: unknown,
  key: string | number | undefined,
  format: IssueFormat,
  strip: ProtoKeyRule | undefined,
): MaybePromise<PartOutcome> {
  if (decl === null) {
    if (value === undefined) return { ok: true, value };
    const issue: ValidationIssue = {
      target: part,
      message: `No ${part} is declared here`,
      path: "",
    };
    if (key !== undefined) issue.key = String(key);
    return { ok: false, issues: [issue] };
  }
  if (isSchema(decl)) {
    if (strip !== undefined) stripProtoKeys(value, strip);
    return runSchema(decl, value, part, key, undefined, format);
  }
  const media = readMediaValue(value);
  const found =
    media === undefined ? undefined : mediaEntry(decl, media.mediaType);
  if (media === undefined || found === undefined) {
    const issue: ValidationIssue = {
      target: part,
      message: `This media type is not declared (${Object.keys(decl).join(", ")})`,
      path: "",
    };
    if (key !== undefined) issue.key = String(key);
    return { ok: false, issues: [issue] };
  }
  const [declared, schema] = found;
  if (schema === null) {
    // This media type is declared with no body.
    if (media.value === undefined) return { ok: true, value };
    const issue: ValidationIssue = {
      target: part,
      message: `No ${part} is declared for this media type`,
      path: "",
      mediaType: declared,
    };
    if (key !== undefined) issue.key = String(key);
    return { ok: false, issues: [issue] };
  }
  if (strip !== undefined) stripProtoKeys(media.value, strip);
  const outcome = runSchema(schema, media.value, part, key, declared, format);
  const wrap = (o: PartOutcome): PartOutcome =>
    o.ok
      ? { ok: true, value: { mediaType: media.mediaType, value: o.value } }
      : o;
  return outcome instanceof Promise ? outcome.then(wrap) : wrap(outcome);
}

/**
 * Throws a `TypeError` when the side declares a key (or, unkeyed, its one
 * shape) with variants (HTTP's `variants()`, plan §4.4.6): the guards do not
 * check variants yet, and passing such a message unchecked would be a silent
 * hole. `validate()`'s response gate checks them.
 */
function refuseVariants(
  transport: string,
  side: Side,
  shape: PartsDecl | undefined,
  keyed: KeyedDecl | undefined,
  keyName: string | undefined,
): void {
  const found =
    keyed !== undefined
      ? Object.keys(keyed).find((k) => declaresVariants(keyed[k]))
      : shape !== undefined && declaresVariants(shape)
        ? ""
        : undefined;
  if (found === undefined) return;
  throw new TypeError(
    `${transport} ${side}${found === "" ? "" : ` ${keyName} ${JSON.stringify(found)}`} is declared with variants(), which the contract core's guards (createSender, createReceiver) do not check yet; HTTP's validate() checks them`,
  );
}

/**
 * What a guard hands on for a message whose every checked part passed:
 * the message itself (a sender), or a copy with each part's output (a
 * receiver).
 */
type Finish<M, Out> = (
  message: M,
  plan: Plan,
  settled: readonly MaybePromise<PartOutcome>[],
) => Out;

/** A sender's finish: the very message it was given. */
const handBack = <M>(message: M): M => message;

/**
 * A receiver's finish: a copy of the message (its own enumerable members,
 * or none when it is not an object) with each checked part's output.
 */
function withOutputs<M>(
  message: M,
  plan: Plan,
  settled: readonly MaybePromise<PartOutcome>[],
): object {
  const out: object =
    typeof message === "object" && message !== null ? { ...message } : {};
  for (let i = 0; i < plan.length; i++) {
    const outcome = settled[i];
    // Settled by now (the guard awaited any promise first), and passing.
    if (!(outcome instanceof Promise) && outcome.ok) {
      Reflect.set(out, plan[i][0], outcome.value);
    }
  }
  return out;
}

/** Compiles one side of `contract` into a guard. */
function compile<M, Out>(
  contract: AnyContract,
  side: Side,
  options: GuardOptions,
  parse: boolean,
  done: Finish<M, Out>,
): Guard<M, M | Out> {
  const policy: Policy = options.policy ?? "error";
  const undeclaredKey = options.undeclaredKey ?? "report";
  const { onIssues } = options;
  // A receiver strips by this rule; a sender ignores it (it never strips),
  // though a value neither rule names is refused on either.
  const rule =
    checkProtoKeyRule(
      parse ? "createReceiver()" : "createSender()",
      options.stripProtoKeys,
    ) ?? "nest";
  const strip = parse ? rule : undefined;
  const format: IssueFormat = {
    ...(options.messages === undefined ? {} : { messages: options.messages }),
    ...(options.redactPaths === undefined
      ? {}
      : { redactPaths: options.redactPaths }),
  };
  const spec = contract.transport[side];
  const keyName = spec?.key;
  const where = `${contract.transport.name} ${side}`;
  const shape =
    spec !== undefined && keyName === undefined
      ? readShape(where, spec, Reflect.get(contract.def, side))
      : undefined;
  const keyed =
    spec !== undefined && keyName !== undefined
      ? readKeyed(where, spec, Reflect.get(contract.def, side))
      : undefined;
  refuseVariants(contract.transport.name, side, shape, keyed, keyName);
  const single: Plan = shape === undefined ? [] : toPlan(shape);

  // "off", no side declared, or an unkeyed side without schemas: nothing to do per message.
  if (
    policy === "off" ||
    spec === undefined ||
    (shape === undefined && keyed === undefined) ||
    (keyName === undefined && single.length === 0)
  ) {
    return identity;
  }

  const plans = new Map<string | number, Plan>();
  const declaredKeys: string[] = [];
  if (keyed !== undefined) {
    for (const [k, parts] of Object.entries(keyed)) {
      const plan = toPlan(parts);
      plans.set(k, plan);
      if (INTEGER_KEY.test(k)) plans.set(Number(k), plan);
      declaredKeys.push(k);
    }
    // A keyed side whose every key is schema-free and whose undeclared keys
    // pass: nothing to do per message either.
    if (
      undeclaredKey === "allow" &&
      [...plans.values()].every((p) => p.length === 0)
    ) {
      return identity;
    }
  }

  const transport = contract.transport.name;
  let logger: ContractLogger | undefined;
  const log = (): ContractLogger =>
    (logger ??= resolveContractLogger(options.logger));

  const fail = (
    message: M,
    issues: ValidationIssue[],
    key: string | undefined,
  ): M | ContractError => {
    const context: IssueContext =
      key === undefined
        ? { transport, side, policy }
        : { transport, side, key, policy };
    if (onIssues !== undefined) {
      try {
        onIssues(issues, context);
      } catch (error) {
        log().error("contract onIssues hook failed", {
          transport,
          side,
          error: readError(error),
        });
      }
    }
    if (policy === "error") return new ContractError(issues, context);
    log().warn("contract mismatch", {
      transport,
      side,
      ...(key === undefined ? {} : { key }),
      issues: issues.map((i) => ({
        target: i.target,
        path: i.path,
        message: i.message,
        ...(i.key === undefined ? {} : { key: i.key }),
        ...(i.mediaType === undefined ? {} : { mediaType: i.mediaType }),
      })),
    });
    return message;
  };

  const finish = (
    message: M,
    plan: Plan,
    settled: readonly MaybePromise<PartOutcome>[],
    key: string | undefined,
  ): M | Out | ContractError => {
    let issues: ValidationIssue[] | undefined;
    for (const outcome of settled) {
      // Every outcome is settled here: the guard awaited them first.
      if (!(outcome instanceof Promise) && !outcome.ok) {
        (issues ??= []).push(...outcome.issues);
      }
    }
    if (issues !== undefined) return fail(message, issues, key);
    return done(message, plan, settled);
  };

  const guard = (message: M): MaybePromise<M | Out | ContractError> => {
    const holder =
      typeof message === "object" && message !== null ? message : undefined;
    let plan = single;
    let rawKey: string | number | undefined;
    if (keyName !== undefined) {
      const given =
        holder === undefined
          ? undefined
          : readKey(Reflect.get(holder, keyName));
      const found = given === undefined ? undefined : plans.get(given);
      if (found === undefined) {
        if (undeclaredKey === "allow") return message;
        return fail(
          message,
          [
            {
              target: keyName,
              message: `This ${keyName} is not declared (${declaredList(declaredKeys)})`,
              path: "",
            },
          ],
          undefined,
        );
      }
      // A key with no schema: the same message back, nothing allocated.
      if (found.length === 0) return message;
      plan = found;
      rawKey = given;
    }
    const results: MaybePromise<PartOutcome>[] = Array.from({
      length: plan.length,
    });
    let pending = false;
    for (let i = 0; i < plan.length; i++) {
      const [part, decl] = plan[i];
      const result = checkPart(
        part,
        decl,
        holder === undefined ? undefined : Reflect.get(holder, part),
        rawKey,
        format,
        strip,
      );
      results[i] = result;
      pending ||= result instanceof Promise;
    }
    const key = rawKey === undefined ? undefined : String(rawKey);
    return pending
      ? Promise.all(results).then((settled) =>
          finish(message, plan, settled, key),
        )
      : finish(message, plan, results, key);
  };

  const checksKey =
    keyName === undefined
      ? (_key: string | number): boolean => true
      : (key: string | number): boolean => {
          const plan = plans.get(key);
          return plan === undefined
            ? undeclaredKey === "report"
            : plan.length > 0;
        };
  const sync = (message: M): M | Out | ContractError => {
    const result = guard(message);
    if (!(result instanceof Promise)) return result;
    result.then(undefined, ignoreRejection);
    throw new TypeError(
      `${transport} ${side}: a schema answered with a Promise, so guard.sync() cannot return its result; call the guard and await it instead`,
    );
  };
  return Object.assign(guard, { checks: true, checksKey, sync });
}

/**
 * Compiles a receiver for one side of `contract`: it **parses**, so what it
 * hands on carries each part's output (a `z.coerce.date()` arrives as a
 * `Date`).
 *
 * Under `"error"` (the default) a mismatch is a {@link ContractError}. Under
 * `"warn"` it is logged and the raw message handed on, and under `"off"`
 * nothing is checked, so with either (or a policy only known to be a
 * {@link Policy}) the receiver is typed to hand on `unknown`.
 * A side declaring a key with variants (HTTP's `variants()`) throws a
 * `TypeError` here: the guards do not check variants yet.
 *
 * @param contract The contract.
 * @param side     The side its owner receives (`"inbound"` on a server).
 * @param options  Policy, logger, `onIssues`, undeclared keys, issue wording.
 */
export function createReceiver<C extends AnyContract, Sd extends Side>(
  contract: C,
  side: Sd,
  options?: GuardOptions & {
    /** `"error"`, or left out: the receiver's output is typed as parsed. */
    policy?: "error";
  },
  // eslint-disable-next-line no-restricted-syntax -- a receiver's input: whatever arrives, which the guard checks
): Guard<unknown, Received<C, Sd>>;
export function createReceiver<C extends AnyContract, Sd extends Side>(
  contract: C,
  side: Sd,
  options: GuardOptions,
  // eslint-disable-next-line no-restricted-syntax -- a receiver's input, and a loose receiver's output: what arrives, passed on unchecked by its policy
): Guard<unknown, unknown>;
export function createReceiver<M>(
  contract: AnyContract,
  side: Side,
  options?: GuardOptions,
): Guard<M, M | object> {
  return compile(contract, side, options ?? {}, true, withOutputs);
}

/**
 * Compiles a sender for one side of `contract`: it **checks**, and resolves
 * to the very message it was given, which is what goes on the wire. Its
 * input is typed by {@link Sent}: each field's input, or its output where
 * the input is `unknown`. Takes all three policies. A side declaring a key
 * with variants (HTTP's `variants()`) throws a `TypeError` here: the guards
 * do not check variants yet.
 *
 * @param contract The contract.
 * @param side     The side its owner sends (`"outbound"` on a server).
 * @param options  Policy, logger, `onIssues`, undeclared keys, issue wording.
 */
export function createSender<C extends AnyContract, Sd extends Side>(
  contract: C,
  side: Sd,
  options?: GuardOptions,
): Guard<Sent<C, Sd>, Sent<C, Sd>> {
  return compile<Sent<C, Sd>, Sent<C, Sd>>(
    contract,
    side,
    options ?? {},
    false,
    handBack,
  );
}
