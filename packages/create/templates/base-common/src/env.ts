import process from "node:process";
import { LOG_LEVELS } from "@bunnery/common";
import { z } from "zod";

/** Reads a comma-separated list, trimmed, without empty entries. */
const list = z.string().transform((value) =>
  value
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry !== ""),
);

/**
 * Every setting the app reads, checked once at start. Each key is described
 * in `.env.example`; an unset optional key takes the default written here.
 */
const Env = z.object({
  PORT: z.coerce.number().int().min(0).max(65_535).default(3000),
  HOST: z.string().min(1).default("127.0.0.1"),
  TRUST_PROXY: list.optional(),
  LOG_LEVEL: z.enum([...LOG_LEVELS, "silent"]).default("info"),
  // bunnery:env
});

/** The app's settings, as {@link Env} checked them. */
export type AppEnv = z.infer<typeof Env>;

/**
 * Checks `source` (the process's environment by default) and returns the
 * settings, or throws an error naming every key that is wrong and why.
 */
export function readEnv(
  source: Record<string, string | undefined> = process.env,
): AppEnv {
  // An empty value means unset, as a fresh copy of `.env.example` leaves them.
  const given = Object.fromEntries(
    Object.entries(source).filter(
      ([, value]) => value !== undefined && value !== "",
    ),
  );
  const result = Env.safeParse(given);
  if (result.success) return result.data;
  const problems = result.error.issues.map(
    (issue) => `  ${issue.path.join(".") || "(environment)"}: ${issue.message}`,
  );
  throw new Error(
    `The app's settings are not valid; fix them in .env (each key is described in .env.example):\n${problems.join("\n")}`,
  );
}

/** The app's settings, read once when the app starts. */
export const env: AppEnv = readEnv();
