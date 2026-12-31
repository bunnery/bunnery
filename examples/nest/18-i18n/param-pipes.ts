/**
 * Pipes on `@Locale()` (and `@Text()`, `@Session()`, `@CurrentUser()`, which
 * take the same): as arguments, or in a `ParamDecoratorOptions` object, whose
 * pipes run on NestJS 11 and 12 alike, and whose `schema` NestJS 12 hands to
 * the pipes. Each step is asserted.
 *
 * ```bash
 * bun 18-i18n/param-pipes.ts   # from examples/nest
 * ```
 *
 * - `@Locale({ pipes: [LanguageNamePipe] })` and `@Locale(LanguageNamePipe)`
 *   answer the same.
 * - `@Locale({ schema, pipes })` gives the schema to the pipes'
 *   `ArgumentMetadata` on NestJS 12. On NestJS 11, which has nowhere to put
 *   one, the decorator throws a `TypeError` where it is applied; this example
 *   then checks that refusal and prints a line starting `skipped:` for the
 *   schema route.
 * - Run it from `examples/nest`: Bun reads the decorator options from the
 *   working directory's `tsconfig.json` (oven-sh/bun#28605).
 */
import type { INestApplication, Type } from "@nestjs/common";
import { BunHttpAdapter } from "@bunnery/nest";
import { I18nModule, Locale } from "@bunnery/nest/i18n";
import { Module } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { check, checkEqual, summary } from "../shared/check";
import { step, title } from "../shared/console";
import { nestCommonVersion } from "../shared/nest";
import { i18n } from "./helpers/messages";
import { LanguageModule } from "./modules/language/language.module";

title("Pipes on @Locale(), as arguments or as options");

/** Starts an app of `modules` with `I18nModule` on port 0 and answers its base URL. */
async function start(
  modules: Type[],
): Promise<{ app: INestApplication; url: string }> {
  @Module({ imports: [I18nModule.forRoot({ i18n }), ...modules] })
  class AppModule {}
  const adapter = new BunHttpAdapter(0);
  const app = await NestFactory.create(AppModule, adapter, { logger: false });
  await app.listen(0);
  return { app, url: `http://127.0.0.1:${adapter.listeningPort}` };
}

const french = { headers: { "accept-language": "fr" } };

const { app, url } = await start([LanguageModule]);
try {
  /* ---------------------------------------------------------------- */
  step("a pipe in the options object, and the same pipe as an argument");

  checkEqual(
    "@Locale({ pipes: [LanguageNamePipe] })",
    await (await fetch(`${url}/language`, french)).json(),
    { language: "français" },
  );
  checkEqual(
    "@Locale(LanguageNamePipe)",
    await (await fetch(`${url}/language/argument`, french)).json(),
    { language: "français" },
  );
  checkEqual(
    "an English reader",
    await (await fetch(`${url}/language`)).json(),
    { language: "English" },
  );
} finally {
  await app.close();
}

/* ------------------------------------------------------------------ */
step("a schema for the pipes: NestJS 12");

// Gated on what the decorator does, not on a version: on NestJS 11 it
// refuses a schema where it is applied.
let refusal: Error | undefined;
try {
  Locale({ schema: (await import("zod")).z.enum(["en", "fr"]) });
} catch (error) {
  refusal = error instanceof Error ? error : new Error(String(error));
}

if (refusal === undefined) {
  const { CheckedModule } = await import("./modules/checked/checked.module");
  const checked = await start([CheckedModule]);
  try {
    checkEqual(
      "French passes the schema",
      await (await fetch(`${checked.url}/terms`, french)).json(),
      { locale: "fr" },
    );
    const german = await fetch(`${checked.url}/terms`, {
      headers: { "accept-language": "de" },
    });
    checkEqual("German does not: a 400", german.status, 400);
    const body = (await german.json()) as { message: string };
    check(
      "the pipe's message names the language",
      body.message.startsWith("This page is not available in de"),
      body.message,
    );
  } finally {
    await checked.app.close();
  }
} else {
  check(
    "NestJS 11 refuses a schema, as a TypeError",
    refusal instanceof TypeError,
    refusal,
  );
  check(
    "it says the schema needs NestJS 12",
    refusal.message.startsWith("@Locale(): a schema needs NestJS 12"),
    refusal.message,
  );
  console.log(
    `skipped: the schema route, which needs NestJS 12, on @nestjs/common ${await nestCommonVersion()}`,
  );
}

i18n.close();
summary();
