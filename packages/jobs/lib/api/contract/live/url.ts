/**
 * The live socket's URL, from the `websocket` member of the API's `/meta`
 * (its `path` and `port`) and the API's address: `ws:` for an `http:` API,
 * `wss:` for `https:`, on the API's host, or on its `port` when the socket
 * has one of its own.
 *
 * @param websocket `/meta`'s `websocket`: the socket's full path, and its
 *                  dedicated port when it has one.
 * @param apiUrl    The API's address, such as
 *                  `https://ops.example.com/admin/jobs-api`. A path alone,
 *                  such as `/admin/jobs-api`, is read against `base`.
 * @param base      What a path is read against. Default: the page's address,
 *                  in a browser.
 * @throws a `TypeError` for an address it cannot read, or a path with no
 *   `base` and no page.
 */
export function jobsLiveUrl(
  websocket: {
    /** The socket's full path, such as `/admin/jobs-api/ws`. */
    readonly path: string;
    /** A dedicated port, when the socket has one. */
    readonly port?: number | null;
  },
  apiUrl: string,
  base?: string,
): string {
  const page =
    base ?? (globalThis as { location?: { href?: string } }).location?.href;
  let api: URL;
  try {
    api = new URL(apiUrl, page);
  } catch {
    throw new TypeError(
      `jobsLiveUrl: cannot read the API's address ${JSON.stringify(apiUrl)}${page === undefined ? " without a base" : ""}`,
    );
  }
  const url = new URL(api.origin);
  url.protocol =
    api.protocol === "https:" || api.protocol === "wss:" ? "wss:" : "ws:";
  if (websocket.port != null) {
    url.port = String(websocket.port);
  }
  url.pathname = websocket.path;
  return url.toString();
}
