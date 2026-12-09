/**
 * A small Nest app for `compile.test.ts`, built with `bun build --compile`
 * and run away from any `node_modules`: a `@Validate` route answered for a
 * valid and an invalid body, and one of the adapter's capability probes,
 * printed as one JSON line. Each reads the installed Nest by a `require`,
 * which the executable must have bundled.
 */
import "reflect-metadata";
import { Controller, HttpCode, Module, Post } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import process from "node:process";
import { z } from "zod";
import { BunHttpAdapter, Validate, ValidBody } from "../../../lib/index";
import {
  nestDropsNilUploadOptions,
  nestRouteDestReplacesStorage,
} from "../../../lib/interceptors";

const Body = z.object({ name: z.string().min(1) });

@Controller()
class AppController {
  @Post("echo")
  @HttpCode(200)
  @Validate({ body: Body })
  echo(@ValidBody() body: { name: string }) {
    return body;
  }
}

@Module({ controllers: [AppController] })
class AppModule {}

const app = await NestFactory.create(AppModule, new BunHttpAdapter(), {
  logger: ["error"],
});
await app.listen(0);
const url = await app.getUrl();
const answers: unknown[] = [];
for (const name of ["ada", ""]) {
  const response = await fetch(`${url}/echo`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name }),
  });
  answers.push(response.status);
}
console.log(
  JSON.stringify({
    answers,
    dropsNil: nestDropsNilUploadOptions(),
    destReplaces: nestRouteDestReplacesStorage(),
  }),
);
await app.close();
process.exit(0);
