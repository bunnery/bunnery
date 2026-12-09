/** Elysia 1.4, the npm `latest`. */
import * as elysia from "elysia";
import { serve } from "../shared";
import { startElysia } from "./elysia-app";

export function start(): number {
  return startElysia(elysia);
}

if (import.meta.main) {
  await serve(start);
}
