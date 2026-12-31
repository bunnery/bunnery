/**
 * The decorators of `@bunnery/nest/i18n`: the request's language and text
 * as handler parameters, and the injection of the instance.
 */
import type { BunRequest, LogValue } from "@bunnery/common";
import type { ExecutionContext, PipeTransform, Type } from "@nestjs/common";
import { createParamDecorator, Inject } from "@nestjs/common";
import { I18N } from "./i18n.constants";
import { localeOf, textOf } from "./i18n.service";

/**
 * A parameter decorator that takes no data, only pipes, which run on its
 * value. Named here so the declaration carries no Nest default (`any`) and
 * no type only one Nest major exports.
 */
type PipedParamDecorator = (
  ...pipes: (
    | Type<PipeTransform<LogValue, LogValue>>
    | PipeTransform<LogValue, LogValue>
    | undefined
  )[]
) => ParameterDecorator;

/**
 * The request's language as a handler parameter: the canonical tag
 * `I18nModule` chose from the cookie and the `Accept-Language` header
 * (`"fr"`, `"pt-BR"`).
 *
 * ```ts
 * @Get() list(@Locale() locale: string) { … }
 * ```
 *
 * @throws A `TypeError` (a `500`) on a request `I18nModule` did not see.
 */
export const Locale: PipedParamDecorator = createParamDecorator(
  (_data: undefined, context: ExecutionContext): string =>
    localeOf(context.switchToHttp().getRequest<BunRequest>(), "@Locale()"),
);

/**
 * The request's text as a handler parameter: the `LocaleText` of its
 * language, whose `t(entry, args)` formats a message and whose `format`
 * holds its number and date formatters.
 *
 * ```ts
 * @Get() list(@Text() text: LocaleText) { return { title: text.t(CHECKOUT.title) }; }
 * ```
 *
 * @throws A `TypeError` (a `500`) on a request `I18nModule` did not see.
 */
export const Text: PipedParamDecorator = createParamDecorator(
  (_data: undefined, context: ExecutionContext) =>
    textOf(context.switchToHttp().getRequest<BunRequest>(), "@Text()"),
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
