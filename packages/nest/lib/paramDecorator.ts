/**
 * The parameter decorators of `@bunnery/nest/auth` and `@bunnery/nest/i18n`
 * (`@Session()`, `@CurrentUser()`, `@Locale()`, `@Text()`): what they take,
 * pipes or an options object, and how that reaches Nest on either major.
 *
 * Nest 12 reads a parameter decorator's first argument as options when it is
 * `{ schema?, pipes? }`; Nest 11 takes any object there as the factory's
 * data, so its pipes would be dropped without a word. The options are
 * therefore handed on as Nest 11 understands them, positional pipes, and
 * only a schema, which Nest 11 has nowhere to put, needs Nest 12.
 */
import type { LogValue, StandardSchemaV1 } from "@bunnery/common";
import type { PipeTransform, Type } from "@nestjs/common";
import { createParamDecorator } from "@nestjs/common";
import { NEST_ROUTE_ARGS_METADATA } from "./jobs/metadata";
import { isObjectLike, readMetadataRecord } from "./reflection";

/** A pipe a parameter decorator runs on its value: a class of one, or one; `undefined` is skipped. */
export type ParamPipe =
  | Type<PipeTransform<LogValue, LogValue>>
  | PipeTransform<LogValue, LogValue>
  | undefined;

/**
 * What a parameter decorator of this package takes in place of pipes: the
 * shape of Nest 12's own options, declared here, so that no declaration
 * names a type only one Nest major exports.
 */
export interface ParamDecoratorOptions {
  /**
   * A Standard Schema for the value, which Nest hands to the parameter's
   * pipes as their `ArgumentMetadata`'s `schema`. Needs NestJS 12: on
   * NestJS 11 the decorator throws a `TypeError` where it is applied.
   */
  schema?: StandardSchemaV1;
  /** The pipes run on the value, in order, on NestJS 11 and 12 alike. */
  pipes?: ParamPipe[];
}

/**
 * A parameter decorator of this package: called with no argument, with a
 * {@link ParamDecoratorOptions} object, or with pipes.
 */
export interface ParamDecorator {
  /** The value, through the options' pipes, and on NestJS 12 with their schema. */
  (options?: ParamDecoratorOptions): ParameterDecorator;
  /** The value, through these pipes. */
  (...pipes: ParamPipe[]): ParameterDecorator;
}

/** What `createParamDecorator` returns, as these decorators call it. */
type NestParamDecorator = (
  ...dataOrPipes: (ParamDecoratorOptions | ParamPipe)[]
) => ParameterDecorator;

/** Whether this Nest hands a parameter decorator's schema to its pipes; found once, on first need. */
let schemaSupport: boolean | undefined;

/**
 * Whether the installed Nest takes a parameter decorator's `schema`: applies
 * a decorator with one to a class of its own and reads back whether Nest
 * recorded it (Nest 12) or took the options as data (Nest 11). Found the
 * first time a schema is given, and kept.
 */
export function nestTakesSchema(): boolean {
  if (schemaSupport !== undefined) return schemaSupport;
  const schema: StandardSchemaV1 = {
    "~standard": {
      version: 1,
      vendor: "bunnery-probe",
      validate: (value) => ({ value }),
    },
  };
  const probe: NestParamDecorator = createParamDecorator<
    ParamDecoratorOptions | undefined
  >(() => null);
  /** The class the probe decorates; never used otherwise. */
  class Probe {
    /** The decorated method. */
    method(): void {}
  }
  probe({ schema })(Probe.prototype, "method", 0);
  schemaSupport = readMetadataRecord(
    isObjectLike,
    NEST_ROUTE_ARGS_METADATA,
    Probe,
    { property: "method" },
  ).some((entry) => "schema" in entry && entry.schema === schema);
  return schemaSupport;
}

/**
 * One of this package's parameter decorators over the one Nest makes from
 * `factory`. Pipes are passed on as they are; an options object's pipes are
 * passed on as positional pipes, which both majors run, and its schema only
 * on a Nest that takes one ({@link nestTakesSchema}).
 *
 * @param decorate What `createParamDecorator(factory)` returned.
 * @param name The decorator as a reader writes it (`"@Session()"`), for the refusal.
 */
export function paramDecorator(
  decorate: NestParamDecorator,
  name: string,
): ParamDecorator {
  return (...args: (ParamDecoratorOptions | ParamPipe)[]) => {
    const [first, ...rest] = args;
    if (typeof first !== "object" || "transform" in first) {
      return decorate(...args);
    }
    if (first.schema === undefined) {
      return decorate(undefined, ...(first.pipes ?? []), ...rest);
    }
    if (!nestTakesSchema()) {
      throw new TypeError(
        `${name}: a schema needs NestJS 12, which hands it to the parameter's pipes; ` +
          "this app's NestJS would ignore it. Check the value in a pipe instead: { pipes: [...] }",
      );
    }
    return decorate(first, ...rest);
  };
}
