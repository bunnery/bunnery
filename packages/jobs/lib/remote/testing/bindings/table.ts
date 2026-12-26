import type { ConformanceBinding } from "../run";
import { httpStreamBinding } from "./http-stream";
import { httpBinding } from "./http";

/**
 * Which bindings' checks run for a URL, by its scheme, in order. A new
 * binding (WebSocket, TCP, UDP) adds its module and a row here.
 */
export const BINDINGS_BY_SCHEME: Readonly<
  Record<string, readonly ConformanceBinding[]>
> = Object.freeze({
  "http:": [httpBinding, httpStreamBinding],
  "https:": [httpBinding, httpStreamBinding],
});
