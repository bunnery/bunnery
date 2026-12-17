/**
 * Turning encryption on while older pages are still open:
 * `encryptedRoute(decryptor, { required: false })` takes both kinds of
 * request. A plain one is answered in plain text.
 *
 * ```bash
 * bun 03-requests/migration.ts
 * ```
 *
 * 1. Deploy the server with `required: false`.
 * 2. Deploy the page with `encryptedFetch()`.
 * 3. When no plain request arrives any more, take `required: false` away.
 *
 * **Keep the second step short.** Meanwhile, somebody on the way can turn an
 * encrypted `GET` into a plain one by removing its header, and read the
 * answer. The page refuses that reply, and it has been read all the same: the
 * last check shows it. So use this only where the replies to a `GET` may be
 * read.
 */
import type { BunRequest, BunResponse, NextFunction } from "@bunnery/common";
import { createEncryptor, encryptedFetch } from "@bunnery/encryption";
import { encryptedRoute } from "@bunnery/encryption/http";
import { createApp, decryptor, json, keys, serve } from "../shared/app";
import { check, checkEqual, checkRejects, summary } from "../shared/check";
import { step, title } from "../shared/console";

title("Turning encryption on, with older pages still open");

/** How many requests of each kind arrived, to know when the older pages are gone. */
const arrived = { plain: 0, encrypted: 0 };

/** Counts a request. It is before `encryptedRoute()`, so it sees it as it arrived. */
function count(req: BunRequest, _res: BunResponse, next: NextFunction): void {
  const { headers } = req.request;
  const encrypted =
    headers.has("x-bunnery-encryption") ||
    headers.get("content-type") === "application/vnd.bunnery.encrypted";
  arrived[encrypted ? "encrypted" : "plain"]++;
  next();
}

/** The server, before the last step and after it. */
async function deploy(required: boolean) {
  const app = createApp();
  app.use("/api", count, encryptedRoute(decryptor, { required }));
  app.post("/api/notes", (req, res) => void res.json(req.body));
  app.get("/api/notes", (_req, res) => void res.json({ text: "marker-reply" }));
  return serve(app);
}

const during = await deploy(false);
const after = await deploy(true);
const encryptor = createEncryptor({ publicKeys: keys.publicKey });
const secureFetch = encryptedFetch(encryptor);

try {
  /* ---------------------------------------------------------------- */
  step("required: false takes both");

  const note = { text: "marker-note" };
  const oldPage = await fetch(`${during.proxy.url}/api/notes`, json(note));
  checkEqual("an older page works as before", await oldPage.json(), note);
  check("in plain text", during.proxy.saw("marker-note"));
  during.proxy.clear();

  const newPage = await secureFetch(
    `${during.proxy.url}/api/notes`,
    json(note),
  );
  checkEqual("a new page is encrypted", newPage.encrypted, true);
  checkEqual("and works too", await newPage.json(), note);
  check("the proxy does not read it", !during.proxy.saw("marker-note"));
  checkEqual("the server can count both kinds", arrived, {
    plain: 1,
    encrypted: 1,
  });

  /* ---------------------------------------------------------------- */
  step("What it gives away meanwhile");

  during.proxy.clear();
  /** A page behind somebody who takes the encryption out of a GET. */
  const stripped = encryptedFetch(encryptor, {
    fetch: (request) => fetch(request.url),
  });
  await checkRejects(
    "the page refuses the plain reply",
    () => stripped(`${during.proxy.url}/api/notes`),
    { name: "PlaintextReplyError" },
  );
  check("but it was read on the way", during.proxy.saw("marker-reply"));

  /* ---------------------------------------------------------------- */
  step("Without it, the same trick gets nothing");

  const refused = await fetch(`${after.proxy.url}/api/notes`);
  checkEqual("a plain request is refused", refused.status, 415);
  check("and nothing is said", !after.proxy.saw("marker-reply"));
  checkEqual(
    "a new page still works",
    await (await secureFetch(`${after.proxy.url}/api/notes`)).json(),
    { text: "marker-reply" },
  );
} finally {
  await during.close();
  await after.close();
}

summary();
