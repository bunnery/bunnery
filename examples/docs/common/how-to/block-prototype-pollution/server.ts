import { BunHttpAdapter, validate } from "@bunnery/common";
import { z } from "zod";

// A PATCH sends only the fields it changes.
const Profile = z
  .object({
    name: z.string().min(1).max(50),
    theme: z.enum(["light", "dark"]),
  })
  .partial();

// Keys such as __proto__ and constructor are removed before
// the schema runs, on every validator. "reject" also refuses
// any key the schema does not declare.
const strict = {
  onFailure: "respond",
  unknownKeys: "reject",
} as const;
const checkProfile = validate({ body: Profile }, strict);

export const profile = { name: "Ada", theme: "light" };
export const app = new BunHttpAdapter();

app.patch("/profile", checkProfile, (req, res) => {
  Object.assign(profile, req.body);
  res.json(profile);
});

// Invites keyed by e-mail address: an issue's path would be
// the address, so keep paths and wording out of the answer.
const Role = z.enum(["reader", "editor"]);
const Invites = z.record(z.email(), Role);
const quiet = {
  onFailure: "respond",
  messages: "generic",
  redactPaths: true,
} as const;
const checkInvites = validate({ body: Invites }, quiet);

app.post("/invites", checkInvites, (req, res) => {
  res.status(201).json({ invited: Object.keys(req.body) });
});

if (import.meta.main) {
  await app.listen(3000);
  console.log(`Listening on ${app.url}`);
}
