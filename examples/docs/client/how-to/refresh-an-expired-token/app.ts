import { BunHttpAdapter, validate } from "@kingsleyweb/bun-common";
import { z } from "zod";

const Profile = z.object({ name: z.string() });
const Denied = z.object({ error: z.string() });
const Token = z.object({ token: z.string() });

let current = "token-1";
let refreshes = 0;

export const app = new BunHttpAdapter();

// Every token but the latest has expired.
app.get(
  "/me",
  validate({}, { responses: { 200: Profile, 401: Denied } }),
  (req, res) => {
    if (req.get("authorization") !== `Bearer ${current}`) {
      res.status(401).json({ error: "Expired token" });
      return;
    }
    res.json({ name: "Ada" });
  },
);

app.post(
  "/refresh",
  validate({}, { responses: { 200: Token } }),
  (req, res) => {
    refreshes += 1;
    current = `token-${refreshes + 1}`;
    res.json({ token: current });
  },
);

app.get(
  "/refreshes",
  validate({}, { responses: { 200: z.number() } }),
  (req, res) => {
    res.json(refreshes);
  },
);
