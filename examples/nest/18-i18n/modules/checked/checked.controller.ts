/**
 * A route in English and French only: `@Locale({ schema })` hands the schema
 * to the parameter's pipes. Needs NestJS 12; on NestJS 11 the decorator
 * throws a `TypeError` where it is applied, so this file is loaded only on 12.
 */
import { Locale } from "@bunnery/nest/i18n";
import { Controller, Get } from "@nestjs/common";
import { z } from "zod";
import { SchemaCheckPipe } from "../language/language.pipe";

/** The languages this route is written in. */
export const WRITTEN_IN = z.enum(["en", "fr"]);

@Controller("terms")
export class CheckedController {
  /** The terms, in a language they are written in, or a `400`. */
  @Get()
  show(
    @Locale({ schema: WRITTEN_IN, pipes: [SchemaCheckPipe] }) locale: string,
  ): { locale: string } {
    return { locale };
  }
}
