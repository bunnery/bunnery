/**
 * A route that answers the public key, for a client that loads it:
 * `publicKeys(decryptor)`. Then a page notices by itself that the key was
 * replaced: the server answers `UNKNOWN_KEY`, the page loads the key again and
 * sends the request once more.
 *
 * ```bash
 * bun 02-keys/public-key-route.ts
 * ```
 *
 * - **A key that is built into the page is safer.** Whoever can change this
 *   answer on its way can put a key of his own in it, and read everything. So
 *   this protects against what only reads, such as a log.
 * - With several servers, put the new private key **behind** the old one
 *   everywhere first, and in front in a second deploy. Otherwise a page may
 *   get the key from one server and use it on another without it.
 */
import { createEncryptor, encryptedFetch } from "@bunnery/encryption";
import { encryptedRoute, publicKeys } from "@bunnery/encryption/http";
import {
  createDecryptor,
  generateEncryptionKeys,
} from "@bunnery/encryption/server";
import { createApp, json, serve } from "../shared/app";
import { check, checkEqual, summary } from "../shared/check";
import { show, step, title } from "../shared/console";

title("Serving the public key");

/** One version of the server, with the private keys it has. */
async function deploy(...privateKeys: string[]) {
  const decryptor = createDecryptor({ keys: privateKeys });
  const app = createApp();
  app.get("/encryption-keys", publicKeys(decryptor));
  app.post("/notes", encryptedRoute(decryptor), (req, res) => {
    res.json(req.body);
  });
  const served = await serve(app);
  return { ...served, decryptor };
}

const old = generateEncryptionKeys({ id: "2026" });
const current = generateEncryptionKeys({ id: "2027" });
const before = await deploy(old.privateKey);
const after = await deploy(current.privateKey);
/** Where the page's requests go: to the server of before, then to the new one. */
let server = before;

try {
  /* ---------------------------------------------------------------- */
  step("The route");

  const answer = await fetch(`${server.proxy.url}/encryption-keys`);
  checkEqual("the current public key, in a list", await answer.json(), {
    publicKeys: [old.publicKey],
  });
  checkEqual(
    "never from a cache without asking",
    answer.headers.get("cache-control"),
    "no-cache",
  );
  check(
    "the private key is not in it",
    !server.proxy.saw(old.privateKey.split(".")[2]),
  );

  /* ---------------------------------------------------------------- */
  step("A page that loads the key");

  /** How often the page asked for the key. */
  let loads = 0;
  const secureFetch = encryptedFetch(
    createEncryptor({
      publicKeys: async () => {
        loads++;
        const response = await fetch(`${server.proxy.url}/encryption-keys`);
        const body = (await response.json()) as { publicKeys: string[] };
        return body.publicKeys;
      },
    }),
  );
  /** Sends a note, and answers what came back. */
  const send = async (text: string): Promise<unknown> =>
    (await secureFetch(`${server.proxy.url}/notes`, json({ text }))).json();

  checkEqual("the first note", await send("one"), { text: "one" });
  checkEqual("the second note", await send("two"), { text: "two" });
  checkEqual("the key was loaded once, for both", loads, 1);

  /* ---------------------------------------------------------------- */
  step("The key is replaced while the page is open");

  server = after;
  checkEqual("the next note still arrives", await send("marker-three"), {
    text: "marker-three",
  });
  checkEqual("the page loaded the key once more", loads, 2);
  show("the new key opened", server.decryptor.stats()[0]?.opened);
  check("and nothing went in plain text", !server.proxy.saw("marker-three"));
} finally {
  await before.close();
  await after.close();
}

summary();
