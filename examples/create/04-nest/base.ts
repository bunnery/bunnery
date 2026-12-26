/**
 * `--base nest`: a NestJS app on @bunnery/nest, made and run as a user runs it.
 *
 * ```bash
 * bun 04-nest/base.ts
 * ```
 *
 * - **What it is**: `src/main.ts` starts it; `src/app.ts`'s `createApp()`
 *   builds it on @bunnery/nest's `BunHttpAdapter`; `src/app.module.ts` is
 *   `AppModule`; `GET /hello/:name` is one file per role
 *   (`src/hello/hello.controller.ts`, `hello.service.ts`, `hello.dto.ts`);
 *   security is `src/security/`, @bunnery/nest's `SecurityModule`. It
 *   depends on @bunnery/nest, `@nestjs/common`, `@nestjs/core`,
 *   `reflect-metadata` and `rxjs`, and its `tsconfig.json` has the two
 *   decorator settings NestJS needs. The common app has none of that (the
 *   negative control).
 * - **The same app as the common base**: the same settings (`.env.example`
 *   is the common app's, key for key), and the same routes, answering the
 *   same: `GET /health`, `GET /hello/:name` (a `400` naming the query field
 *   it refuses), and the sign-in stub `POST /login`, whose sixth attempt in
 *   a minute is a `429` from @bunnery/security, with its headers on every
 *   answer. Without security, `/login` is a `404` and the headers are gone.
 * - **SIGTERM**: `src/main.ts` turns Nest's shutdown hooks on, so the
 *   signal closes the app (the server, then each module's
 *   `onApplicationShutdown`), and Nest then ends the process with that same
 *   signal: exit status 143, at once.
 * - The app is made in a temporary folder with this repository's packages
 *   linked in (nothing is installed), and removed at the end.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { check, checkEqual, summary } from "../shared/check";
import { show, step, title } from "../shared/console";
import { json, makeApp } from "../shared/app";

title("--base nest: a NestJS app on @bunnery/nest");

const app = await makeApp({ base: "nest" });
const bare = await makeApp({ base: "nest", without: ["security"] });
const common = await makeApp();

/** The keys a `.env.example` documents, in order. */
const keys = (dir: string) =>
  readFileSync(join(dir, ".env.example"), "utf8").match(
    /^[A-Z][A-Z0-9_]*(?==)/gm,
  );

try {
  step("what the app is made of");
  const files = [
    "src/main.ts",
    "src/app.ts",
    "src/app.module.ts",
    "src/hello/hello.controller.ts",
    "src/hello/hello.service.ts",
    "src/hello/hello.dto.ts",
    "src/security/security.module.ts",
  ];
  check(
    "main.ts, app.module.ts, the hello controller, service and DTOs, and the security module",
    files.every((path) => existsSync(join(app.dir, path))),
  );
  const manifest = JSON.parse(
    readFileSync(join(app.dir, "package.json"), "utf8"),
  ) as {
    dependencies: Record<string, string>;
    scripts: Record<string, string>;
  };
  checkEqual(
    "@bunnery/nest and NestJS among its dependencies",
    [
      "@bunnery/nest",
      "@nestjs/common",
      "@nestjs/core",
      "reflect-metadata",
      "rxjs",
    ].filter((name) => !(name in manifest.dependencies)),
    [],
  );
  checkEqual(
    "it starts from src/main.ts",
    manifest.scripts.start,
    "bun src/main.ts",
  );
  const tsconfig = readFileSync(join(app.dir, "tsconfig.json"), "utf8");
  check(
    "the decorator settings NestJS needs",
    tsconfig.includes('"experimentalDecorators": true') &&
      tsconfig.includes('"emitDecoratorMetadata": true'),
  );
  check(
    "negative control: the common app has none of it",
    !existsSync(join(common.dir, "src/main.ts")) &&
      !existsSync(join(common.dir, "src/app.module.ts")) &&
      !readFileSync(join(common.dir, "tsconfig.json"), "utf8").includes(
        "experimentalDecorators",
      ),
  );
  checkEqual(
    "the same settings as the common app",
    keys(app.dir),
    keys(common.dir),
  );

  step("the same routes, answering the same");
  const running = await app.start();
  const health = await running.fetch("/health");
  checkEqual(
    "GET /health",
    [health.status, await health.json()],
    [200, { ok: true }],
  );
  checkEqual(
    "GET /hello/Ada?shout=true",
    await (await running.fetch("/hello/Ada?shout=true")).json(),
    { message: "HELLO, ADA!" },
  );
  const refused = await running.fetch("/hello/Ada?shout=loudly");
  const problem = (await refused.json()) as {
    error: string;
    issues: { target: string; path: string }[];
  };
  show("a query it refuses", problem);
  checkEqual(
    "a 400 naming the field, as the common app answers it",
    [
      refused.status,
      problem.error,
      problem.issues[0]?.target,
      problem.issues[0]?.path,
    ],
    [400, "Validation failed", "query", "shout"],
  );
  check(
    "@bunnery/security's headers on every answer",
    health.headers.get("x-content-type-options") === "nosniff",
  );
  const attempts: number[] = [];
  for (let attempt = 1; attempt <= 6; attempt++) {
    attempts.push(
      (
        await running.fetch(
          "/login",
          json("POST", { email: "ada@example.com", password: "wrong" }),
        )
      ).status,
    );
  }
  checkEqual(
    "POST /login: the stub's 401 five times, then 429",
    attempts,
    [401, 401, 401, 401, 401, 429],
  );

  step("SIGTERM: Nest's shutdown hooks close the app, then the signal ends it");
  const stoppedAt = Date.now();
  const code = await running.stop();
  checkEqual("exit status 143, the SIGTERM's", code, 143);
  check(
    "within a second",
    Date.now() - stoppedAt < 1000,
    Date.now() - stoppedAt,
  );

  step("negative control: without security");
  const plain = await bare.start();
  checkEqual(
    "POST /login is not there",
    (await plain.fetch("/login", json("POST", {}))).status,
    404,
  );
  checkEqual(
    "no security headers",
    (await plain.fetch("/health")).headers.get("x-content-type-options"),
    null,
  );
  await plain.stop();
} finally {
  app.remove();
  bare.remove();
  common.remove();
}

summary();
