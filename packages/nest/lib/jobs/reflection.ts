/**
 * Typed readers for what the jobs entry reads by reflection: the metadata its
 * own decorators and Nest's write, and the methods it finds on a class or an
 * instance. `Reflect.getMetadata` answers `any`, so each reader takes the
 * value as it is stored and checks it has the shape its writer gives it
 * before handing it on typed. Internal.
 */

import type { ExternalContextCreator } from "@nestjs/core";
import { ConfigError } from "@bunnery/common";

/** A check that a value read by reflection has the shape `T`'s writer gives it. */
export type ShapeCheck<T> = (value: unknown) => value is T;

/** A function, as Nest's `ExternalContextCreator.create` takes a handler. */
export type ReflectedMethod = Parameters<ExternalContextCreator["create"]>[1];

/** Whether `value` is an object (not `null`) or a function. */
export function isObjectLike(value: unknown): value is object {
  return (
    (typeof value === "object" && value !== null) || typeof value === "function"
  );
}

/** Whether `value` is a function: what a decorated method or a class is. */
export function isMethod(value: unknown): value is ReflectedMethod {
  return typeof value === "function";
}

/** Whether `value` is a class: a function with a prototype object. */
export function isClass(
  value: unknown,
): value is { prototype: object } & ReflectedMethod {
  return (
    typeof value === "function" && isObjectLike(Reflect.get(value, "prototype"))
  );
}

/** Whether `value` is a number. */
export function isNumber(value: unknown): value is number {
  return typeof value === "number";
}

/** Whether `value` is a string. */
export function isString(value: unknown): value is string {
  return typeof value === "string";
}

/** One of Nest's route arguments: a decorated parameter's position and pipes. */
export interface RouteArg {
  /** The parameter's position. */
  readonly index: number;
  /** Its pipes, classes or instances. */
  readonly pipes?: readonly object[];
}

/** Whether `value` is one of Nest's route arguments. */
export function isRouteArg(value: unknown): value is RouteArg {
  return (
    isObjectLike(value) &&
    fieldOf(value, "index", isNumber) &&
    fieldOf(
      value,
      "pipes",
      (pipes) =>
        pipes === undefined ||
        (Array.isArray(pipes) && pipes.every(isObjectLike)),
    )
  );
}

/** Whether `value` is `undefined` or a string. */
export function isOptionalString(value: unknown): value is string | undefined {
  return value === undefined || typeof value === "string";
}

/** Whether `value` is `undefined` or an object. */
export function isOptionalObject(value: unknown): value is object | undefined {
  return value === undefined || isObjectLike(value);
}

/**
 * A field of `value`, read without assuming its shape: `read` checks or
 * converts it, and its answer is returned.
 */
export function fieldOf<T>(
  value: object,
  name: string | symbol,
  read: (field: unknown) => T,
): T {
  return read(Reflect.get(value, name));
}

/** The method `name` on `owner` (an instance or a prototype), or `undefined` when it is not a function. */
export function methodOf(
  owner: object,
  name: string | symbol,
): ReflectedMethod | undefined {
  return fieldOf(owner, name, (value) => (isMethod(value) ? value : undefined));
}

/**
 * The object a method decorator's metadata goes on: the method, or the
 * target itself for a decorator applied without a descriptor.
 */
export function decoratedHolder(
  target: object,
  descriptor: PropertyDescriptor | undefined,
): object {
  return descriptor !== undefined && isObjectLike(descriptor.value)
    ? descriptor.value
    : target;
}

/** Whether `value` is an array, of anything: for a list only counted. */
export function isList(value: unknown): value is { readonly length: number } {
  return Array.isArray(value);
}

/** Whether `value` is an array of strings. */
export function isStringList(value: unknown): value is readonly string[] {
  return Array.isArray(value) && value.every(isString);
}

/** A constructor's name, or "an object". */
function readName(constructor: unknown): string {
  return typeof constructor === "function" && constructor.name !== ""
    ? constructor.name
    : "an object";
}

/**
 * The instance a handler runs on: what Nest built for its provider. A value
 * that is not an object is a provider no handler can be found on.
 */
export function readInstance(instance: unknown, handler: string): object {
  if (!isObjectLike(instance)) {
    throw new TypeError(
      `@bunnery/nest: ${handler} has no instance to run on (its provider gave ${String(instance)})`,
    );
  }
  return instance;
}

/** The method a handler names on its instance. */
export function requireMethod(
  instance: object,
  method: string,
  handler: string,
): ReflectedMethod {
  const found = methodOf(instance, method);
  if (found === undefined) {
    throw new TypeError(
      `@bunnery/nest: ${handler} is not a method of its instance`,
    );
  }
  return found;
}

/** How a refusal names where the metadata was. */
function describe(
  target: object,
  property: string | symbol | undefined,
): string {
  const owner =
    typeof target === "function"
      ? target.name || "a class"
      : fieldOf(target, "constructor", readName);
  return property === undefined ? owner : `${owner}.${String(property)}`;
}

/** The refusal for a stored value that is not what its writer gives. */
function refuse(
  key: string,
  target: object,
  property?: string | symbol,
): never {
  throw new ConfigError(
    `@bunnery/nest: the "${key}" metadata on ${describe(target, property)} is not what its decorator writes; something else set it`,
  );
}

/**
 * The value stored under `key`, inherited or own, as `place` asks, handed to
 * `read`, whose answer is returned.
 */
function readStored<T>(
  key: string,
  target: object,
  place: MetadataPlace,
  read: (value: unknown) => T,
): T {
  const { property } = place;
  const own = place.own === true;
  return read(
    property === undefined
      ? own
        ? Reflect.getOwnMetadata(key, target)
        : Reflect.getMetadata(key, target)
      : own
        ? Reflect.getOwnMetadata(key, target, property)
        : Reflect.getMetadata(key, target, property),
  );
}

/** Where and how a reader looks. */
export interface MetadataPlace {
  /** The property the metadata is on, for metadata on a member. */
  readonly property?: string | symbol;
  /** Read only the target's own metadata, not an inherited one. Default `false`. */
  readonly own?: boolean;
  /**
   * What to do with a stored value of another shape: `"refuse"` throws a
   * `ConfigError` (the jobs entry's own keys), `"ignore"` treats it as absent
   * (Nest's keys, whose shape is Nest's). Default `"refuse"`.
   */
  readonly mismatch?: "refuse" | "ignore";
}

/**
 * The value `key` holds on `target`, checked by `check`; `undefined` when none
 * is stored.
 */
export function readMetadata<T>(
  check: ShapeCheck<T>,
  key: string,
  target: object,
  place: MetadataPlace = {},
): T | undefined {
  return readStored(key, target, place, (value) => {
    if (value === undefined || check(value)) {
      return value;
    }
    return place.mismatch === "ignore"
      ? undefined
      : refuse(key, target, place.property);
  });
}

/**
 * The list `key` holds on `target`, each entry checked by `check`; empty when
 * none is stored.
 */
export function readMetadataList<T>(
  check: ShapeCheck<T>,
  key: string,
  target: object,
  place: MetadataPlace = {},
): readonly T[] {
  return readStored(key, target, place, (value): readonly T[] => {
    if (value === undefined) {
      return [];
    }
    if (Array.isArray(value)) {
      const checked = value.filter(check);
      if (checked.length === value.length || place.mismatch === "ignore") {
        return checked;
      }
    } else if (place.mismatch === "ignore") {
      return [];
    }
    return refuse(key, target, place.property);
  });
}

/**
 * The object `key` holds on `target`, to copy and extend; an empty one when
 * none, or something other than an object, is stored.
 */
export function readMetadataObject(
  key: string,
  target: object,
  place: MetadataPlace = {},
): object {
  return readStored(key, target, place, (value) =>
    isObjectLike(value) ? value : {},
  );
}

/**
 * The record `key` holds on `target` (Nest's route arguments, keyed by
 * `"<type>:<index>"`), each value checked by `check`; empty when none is
 * stored. Values of another shape are left out.
 */
export function readMetadataRecord<T>(
  check: ShapeCheck<T>,
  key: string,
  target: object,
  place: MetadataPlace = {},
): readonly T[] {
  return readStored(key, target, place, (value): readonly T[] =>
    isObjectLike(value) ? Object.values(value).filter(check) : [],
  );
}
