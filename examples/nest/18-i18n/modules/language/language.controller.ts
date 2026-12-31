/** The reader's language by name: pipes given to `@Locale()`, as options or as arguments. */
import type { LanguageView } from "./language.interface";
import { Locale } from "@bunnery/nest/i18n";
import { Controller, Get } from "@nestjs/common";
import { LanguageNamePipe } from "./language.pipe";

@Controller("language")
export class LanguageController {
  /** The pipes in a `ParamDecoratorOptions` object: run on NestJS 11 and 12. */
  @Get()
  show(@Locale({ pipes: [LanguageNamePipe] }) language: string): LanguageView {
    return { language };
  }

  /** The same pipe as an argument, as Nest's own parameter decorators take one. */
  @Get("argument")
  argument(@Locale(LanguageNamePipe) language: string): LanguageView {
    return { language };
  }
}
