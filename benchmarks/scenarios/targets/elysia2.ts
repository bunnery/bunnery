/** Elysia 2, the release candidate (the `elysia2` alias in ../../package.json). */
import type * as Elysia1 from "elysia";
import * as elysia2 from "elysia2";
import { serve } from "../shared";
import { startElysia } from "./elysia-app";

export function start(): number {
  return startElysia(elysia2 as unknown as typeof Elysia1, true);
}

if (import.meta.main) {
  await serve(start);
}
