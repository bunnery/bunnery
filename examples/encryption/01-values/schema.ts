/**
 * `encrypted(decryptor, schema, options)` — decrypt and validate in one
 * schema. It goes wherever a Standard Schema does, such as @bunnery/common's
 * `validate()`, over zod and over valibot here, with a proxy between the page
 * and the server to show what it can read.
 *
 * ```bash
 * bun 01-values/schema.ts
 * ```
 *
 * - `{ fields: { card: "card", "owner.pin": "pin" } }` names the encrypted
 *   fields and the purpose of each. The other fields stay readable.
 * - `{ purpose: "card" }` is for a whole value: one encrypted string.
 * - The input type has `Encrypted<string>` where the field was, so a page that
 *   passes the plain value by mistake does not compile.
 * - A value that decrypts and that the schema refuses is reported by **where,
 *   not why**: libraries quote the value, and messages end up in logs.
 */
import { validate } from "@bunnery/common";
import { createEncryptor } from "@bunnery/encryption";
import type { WithEncrypted } from "@bunnery/encryption/server";
import { encrypted } from "@bunnery/encryption/server";
import * as v from "valibot";
import { z } from "zod";
import { createApp, decryptor, json, keys, serve } from "../shared/app";
import { check, checkEqual, summary } from "../shared/check";
import { show, step, title } from "../shared/console";

title("Decrypt and validate in one schema");

/** What a refused body is answered with. */
interface Refusal {
  /** One for each problem. */
  issues: { path: string; message: string }[];
}

const Order = z.object({
  name: z.string().min(1),
  card: z.string().regex(/^[\d ]{12,}$/, "must be digits"),
  owner: z.object({ pin: z.string().length(4) }),
});
/** The encrypted fields of an order, and the purpose of each. */
const fields = { card: "card", "owner.pin": "pin" } as const;

const Note = v.object({ text: v.pipe(v.string(), v.minLength(3)) });
/** Answer a refused body at once, with its issues as JSON. */
const respond = { onFailure: "respond" } as const;

const app = createApp();
app.post(
  "/orders",
  validate({ body: encrypted(decryptor, Order, { fields }) }, respond),
  (req, res) => {
    // Typed as `Order`'s output: plain, and checked.
    res.json({ name: req.body.name, last4: req.body.card.slice(-4) });
  },
);
app.post(
  "/notes",
  validate({ body: encrypted(decryptor, Note, { fields: { text: "note" } }) }),
  (req, res) => void res.json({ length: req.body.text.length }),
);
// The same route without encryption: the control.
app.post("/plain", validate({ body: Order }), (req, res) => {
  res.json({ name: req.body.name, last4: req.body.card.slice(-4) });
});
const { proxy, close } = await serve(app);

const encryptor = createEncryptor({ publicKeys: keys.publicKey });
const card = "4242 4242 4242 4242";

/** An order as it is sent: the two fields encrypted. */
type SentOrder = WithEncrypted<z.input<typeof Order>, typeof fields>;

/** Encrypts an order's two fields. */
async function order(number: string, pin: string): Promise<SentOrder> {
  return {
    name: "Ada",
    card: await encryptor.encrypt(number, { purpose: "card" }),
    owner: { pin: await encryptor.encrypt(pin, { purpose: "pin" }) },
  };
}

try {
  /* ---------------------------------------------------------------- */
  step("With zod: two fields, one of them nested");

  const plain = await fetch(
    `${proxy.url}/plain`,
    json({ name: "Ada", card, owner: { pin: "9137" } }),
  );
  checkEqual("the plain route answers", plain.status, 200);
  check("without encryption, the proxy reads the card", proxy.saw(card));
  proxy.clear();

  const saved = await fetch(
    `${proxy.url}/orders`,
    json(await order(card, "9137")),
  );
  checkEqual("the handler got the plain card", await saved.json(), {
    name: "Ada",
    last4: "4242",
  });
  check("the proxy does not read the card", !proxy.saw(card));
  check("the other field stays readable", proxy.saw("Ada"));

  /* ---------------------------------------------------------------- */
  step("What the schema refuses");

  const short = await fetch(
    `${proxy.url}/orders`,
    json(await order(card, "marker-of-a-bad-pin")),
  );
  const { issues } = (await short.json()) as Refusal;
  show("issues", issues);
  checkEqual("a 400, as for any body", short.status, 400);
  checkEqual(
    "at the field's path",
    issues.map(({ path }) => path),
    ["owner.pin"],
  );
  check(
    "the answer does not quote the value",
    !proxy.saw("marker-of-a-bad-pin"),
  );

  const unencrypted = await fetch(
    `${proxy.url}/orders`,
    json({ name: "Ada", card, owner: { pin: "9137" } }),
  );
  checkEqual("plain text in an encrypted field", unencrypted.status, 400);
  checkEqual(
    "is an issue at each field",
    ((await unencrypted.json()) as Refusal).issues
      .map(({ path }) => path)
      .sort(),
    ["card", "owner.pin"],
  );

  // @ts-expect-error -- a plain string is not an `Encrypted<string>`
  const mistake: SentOrder = { name: "Ada", card, owner: { pin: "9137" } };
  void mistake;

  /* ---------------------------------------------------------------- */
  step("With valibot: any Standard Schema library works");

  proxy.clear();
  const note = await fetch(
    `${proxy.url}/notes`,
    json({ text: await encryptor.encrypt("marker-note", { purpose: "note" }) }),
  );
  checkEqual("the handler got the note", await note.json(), { length: 11 });
  check("the proxy does not read it", !proxy.saw("marker-note"));

  /* ---------------------------------------------------------------- */
  step("A whole value: { purpose }");

  // Also without HTTP: from a queue, a file, or a column of a database.
  const Card = encrypted(decryptor, z.string().min(12), { purpose: "card" });
  const result = await Card["~standard"].validate(
    await encryptor.encrypt(card, { purpose: "card" }),
  );
  checkEqual("one encrypted string", result, { value: card });
} finally {
  await close();
}

summary();
