/**
 * An encrypted jobs socket behind a proxy that changes its path: the page
 * calls `/admin/jobs/ws`, and the server is mounted at `/jobs`.
 *
 * ```bash
 * bun 08-jobs-live/behind-a-proxy.ts
 * ```
 *
 * The client seals the address it called into its first message, and the
 * server compares it with the one it expects, so that a socket cannot be
 * moved to another route on the way. Behind a proxy that rewrites the path,
 * those two differ:
 *
 * - **The server's `websocket.encryption.path`** says which address the
 *   clients call: `"/admin/jobs/ws"` here. A client through the proxy needs
 *   no option.
 * - **A client that reaches the server another way**, straight to its
 *   internal address, calls `/jobs/ws` and would seal that. Its
 *   `sealedPath: "/admin/jobs/ws"` seals the public one instead.
 * - Without either, the server refuses the client with `WRONG_ROUTE`.
 */
import { createEncryptor } from "@bunnery/encryption";
import { decryptor, keys } from "../shared/app";
import { checkEqual, summary } from "../shared/check";
import { show, step, title } from "../shared/console";
import { serveJobs, until } from "./helpers/jobs";

title("The jobs API's encrypted socket, behind a proxy");

/** The proxy's rewrite: `/admin/jobs/…` reaches the server as `/jobs/…`. */
const rewrite = (target: string) => target.replace(/^\/admin\/jobs/, "/jobs");
const encryptor = createEncryptor({ publicKeys: keys.publicKey });

step("Without the server's path, the rewrite is refused");
{
  const served = await serveJobs({
    basePath: "/jobs",
    websocket: { encryption: { decryptor } },
    proxy: { rewrite },
  });
  try {
    const url = served.url.replace("/jobs/ws", "/admin/jobs/ws");
    const live = served.connect({ url, encryptor });
    const refused = await until(live, "refused", (s) => s.state === "refused");
    show("snapshot", refused.detail);
    checkEqual("the reason", refused.reason, "encryption-refused");
    checkEqual("the close's reason", refused.lastClose?.reason, "WRONG_ROUTE");
  } finally {
    await served.close();
  }
}

step("With websocket.encryption.path, through the proxy");
const served = await serveJobs({
  basePath: "/jobs",
  websocket: { encryption: { decryptor, path: "/admin/jobs/ws" } },
  proxy: { rewrite },
});
try {
  const url = served.url.replace("/jobs/ws", "/admin/jobs/ws");
  show("the client calls", url);
  const live = served.connect({ url, encryptor });
  checkEqual(
    "live, with no client option",
    (await until(live, "live", (s) => s.state === "live")).state,
    "live",
  );

  step("Straight to the server, past the proxy");
  show("this client calls", served.direct("/jobs/ws"));
  const past = served.connect({
    url: served.direct("/jobs/ws"),
    encryptor,
    sealedPath: "/admin/jobs/ws",
  });
  checkEqual(
    "live, with sealedPath",
    (await until(past, "live", (s) => s.state === "live")).state,
    "live",
  );

  // Control: the same client without `sealedPath` seals `/jobs/ws`.
  const control = served.connect({ url: served.direct("/jobs/ws"), encryptor });
  const refused = await until(control, "refused", (s) => s.state === "refused");
  checkEqual("refused without it", refused.lastClose?.reason, "WRONG_ROUTE");
} finally {
  await served.close();
}

summary();
