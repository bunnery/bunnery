/**
 * The URL path of a gateway, as the adapter serves it: shared by the adapter,
 * the AsyncAPI document and the encryption module, which must agree on it.
 */

/** One part of a route with a leading slash and no trailing one: `"ws/"` → `"/ws"`; empty for none. */
function segment(part: string | undefined): string {
  if (typeof part !== "string" || part === "" || part === "/") return "";
  const leading = part.startsWith("/") ? part : `/${part}`;
  return leading.length > 1 && leading.endsWith("/")
    ? leading.slice(0, -1)
    : leading;
}

/**
 * A gateway's `path` option followed by its `namespace`, `"/"` when both are
 * absent. A trailing `"/*"` (or a `"*"` namespace) is a wildcard matching
 * every path below.
 */
export function gatewayRoute(path?: string, namespace?: string): string {
  return `${segment(path)}${segment(namespace)}` || "/";
}
