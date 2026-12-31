/**
 * The decorators of `@bunnery/nest/i18n`: the request's language and text
 * as handler parameters, and the injection of the instance.
 */
import type { BunRequest } from "@bunnery/common";
import type { ExecutionContext } from "@nestjs/common";
import { createParamDecorator, Inject } from "@nestjs/common";
import type { ParamDecorator, ParamDecoratorOptions } from "../paramDecorator";
import { paramDecorator } from "../paramDecorator";
import { I18N } from "./i18n.constants";
import { localeOf, textOf } from "./i18n.service";

/**
 * The request's language as a handler parameter: the canonical tag
 * `I18nModule` chose from the cookie and the `Accept-Language` header
 * (`"fr"`, `"pt-BR"`).
 *
 * It takes pipes, `@Locale(LanguageNamePipe)`, or one
 * `ParamDecoratorOptions` object, `@Locale({ pipes: [LanguageNamePipe] })`,
 * whose pipes run on NestJS 11 and 12; its `schema` needs NestJS 12, and on
 * 11 the decorator throws a `TypeError` where it is applied.
 *
 * ```ts
 * @Get() list(@Locale() locale: string) { … }
 * ```
 *
 * @throws A `TypeError` (a `500`) on a request `I18nModule` did not see.
 */
export const Locale: ParamDecorator = paramDecorator(
  createParamDecorator<ParamDecoratorOptions | undefined>(
    (_data: ParamDecoratorOptions | undefined, context: ExecutionContext) =>
      localeOf(context.switchToHttp().getRequest<BunRequest>(), "@Locale()"),
  ),
  "@Locale()",
);

/**
 * The request's text as a handler parameter: the `LocaleText` of its
 * language, whose `t(entry, args)` formats a message and whose `format`
 * holds its number and date formatters. It takes pipes or one
 * `ParamDecoratorOptions` object, as {@link Locale} does.
 *
 * ```ts
 * @Get() list(@Text() text: LocaleText) { return { title: text.t(CHECKOUT.title) }; }
 * ```
 *
 * @throws A `TypeError` (a `500`) on a request `I18nModule` did not see.
 */
export const Text: ParamDecorator = paramDecorator(
  createParamDecorator<ParamDecoratorOptions | undefined>(
    (_data: ParamDecoratorOptions | undefined, context: ExecutionContext) =>
      textOf(context.switchToHttp().getRequest<BunRequest>(), "@Text()"),
  ),
  "@Text()",
);

/**
 * Injects the `createI18n()` instance of `I18nModule`, for text outside a
 * request (an e-mail, a job: `await i18n.ready(locale)`, then
 * `i18n.forLocale(locale)`):
 *
 * ```ts
 * constructor(@InjectI18n() private readonly i18n: I18n) {}
 * ```
 */
export function InjectI18n(): PropertyDecorator & ParameterDecorator {
  return Inject(I18N);
}
