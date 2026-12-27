import { BunHttpAdapter, validate } from "@bunnery/common";
import { encryptedRoute } from "@bunnery/encryption/http";
import { createDecryptor } from "@bunnery/encryption/server";
import { z } from "zod";

const keys = Bun.env.ENCRYPTION_PRIVATE_KEYS!;
const decryptor = createDecryptor({ keys });

const Card = z.object({ number: z.string().min(12) });
const Saved = z.object({ last4: z.string() });
const Profile = z.object({ name: z.string() });

export const app = new BunHttpAdapter();

// A plain route, which the client sends as it is.
app.get(
  "/profile",
  validate({}, { responses: { 200: Profile } }),
  (_req, res) => res.json({ name: "Ada" }),
);

// An encrypted route: the generated manifest says so.
app.post(
  "/cards",
  encryptedRoute(decryptor),
  validate({ body: Card }, { responses: { 201: Saved } }),
  (req, res) => {
    const last4 = req.body.number.slice(-4);
    res.status(201).json({ last4 });
  },
);
