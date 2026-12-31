/**
 * What `@Session()`, `@CurrentUser()`, `@Locale()` and `@Text()` take: no
 * argument, pipes, or one `ParamDecoratorOptions` object, the same type from
 * `./auth` and `./i18n`; a key that is not an option, and options followed by
 * pipes, are refused. Checked by `bun run check`.
 */
import type { LogValue, StandardSchemaV1 } from "@bunnery/common";
import type { PipeTransform } from "@nestjs/common";
import type { ParamDecoratorOptions as FromAuth } from "../lib/auth";
import type { ParamDecoratorOptions as FromI18n } from "../lib/i18n";
import { CurrentUser, Session } from "../lib/auth";
import { Locale, Text } from "../lib/i18n";

/** `true` when `A` and `B` are each assignable to the other. */
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;

/** A pipe typed for its own values. */
class Upper implements PipeTransform<string, string> {
  transform(value: string): string {
    return value.toUpperCase();
  }
}

/** A pipe over any value. */
class Any implements PipeTransform<LogValue, LogValue> {
  transform(value: LogValue): LogValue {
    return value;
  }
}

declare const schema: StandardSchemaV1;

export const oneType: Same<FromAuth, FromI18n> = true;

export const forms: ParameterDecorator[] = [
  Session(),
  CurrentUser(undefined),
  Locale({ pipes: [Upper] }),
  Text({ schema, pipes: [new Any(), undefined] }),
  Session({}),
  Locale(Upper, new Upper()),
  CurrentUser(Any),
];

export const refused: ParameterDecorator[] = [
  // @ts-expect-error -- `pipe` is not an option
  Locale({ pipe: [Upper] }),
  // @ts-expect-error -- options then pipes is not a form
  Text({ pipes: [Upper] }, Upper),
  // @ts-expect-error -- a schema is a Standard Schema
  Session({ schema: { validate: () => true } }),
  // @ts-expect-error -- data: these decorators take none
  CurrentUser("email"),
];
