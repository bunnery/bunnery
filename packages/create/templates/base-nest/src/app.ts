import type { LogLevel } from "@nestjs/common";
import type { App } from "./app.interface";
import type { AppEnv } from "./env";
import { BunHttpAdapter } from "@bunnery/nest";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "./app.module";
import { env } from "./env";
import "reflect-metadata";

/** Nest's log levels from least to most severe, beside the app's `LOG_LEVEL` each one stands for. */
const NEST_LEVELS: readonly [LogLevel, AppEnv["LOG_LEVEL"]][] = [
  ["verbose", "trace"],
  ["debug", "debug"],
  ["log", "info"],
  ["warn", "warn"],
  ["error", "error"],
  ["fatal", "fatal"],
];

/** The Nest log levels `LOG_LEVEL` keeps: it and every more severe one, or none for `silent`. */
export function nestLogLevels(level: AppEnv["LOG_LEVEL"]): LogLevel[] | false {
  const from = NEST_LEVELS.findIndex(([, own]) => own === level);
  return from === -1 ? false : NEST_LEVELS.slice(from).map(([nest]) => nest);
}

/**
 * Builds the app on @bunnery/nest's `BunHttpAdapter` and initialises it, so
 * its routes are registered, without listening. Each call builds a fresh
 * one, so every test starts from a clean app and `bun run gen:client` reads
 * the routes without starting a server.
 */
export async function createApp(): Promise<App> {
  const adapter = new BunHttpAdapter(0, {
    ...(env.TRUST_PROXY ? { trustProxy: env.TRUST_PROXY } : {}),
  });
  const nest = await NestFactory.create(AppModule, adapter, {
    logger: nestLogLevels(env.LOG_LEVEL),
  });
  await nest.init();
  return {
    nest,
    router: adapter.getInstance(),
    fetch: (input, init) => adapter.fetch(input, init),
    close: () => nest.close(),
  };
}
