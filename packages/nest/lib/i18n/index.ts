/**
 * `@bunnery/nest/i18n`: messages in the reader's language on a Nest
 * application. Needs `@bunnery/i18n` (an optional peer of @bunnery/nest,
 * needed by this subpath only).
 *
 * ```ts
 * @Module({ imports: [I18nModule.forRoot({ i18n, cookie: "lang" })] })
 * export class AppModule {}
 *
 * @Get() show(@Locale() locale: string, @Text() text: LocaleText) {}
 * ```
 */
export { I18N } from "./i18n.constants";
export type { ParamDecoratorOptions } from "../paramDecorator";
export { InjectI18n, Locale, Text } from "./i18n.decorator";
export type {
  I18nModuleAsyncOptions,
  I18nModuleOptions,
} from "./i18n.interface";
export { I18nModule } from "./i18n.module";
