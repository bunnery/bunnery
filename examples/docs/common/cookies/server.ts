import process from "node:process";
import { BunHttpAdapter } from "@bunnery/common";

// Newest first. The first one signs; every one verifies.
const fallback = "replace-me-new,replace-me-old";
const secrets = (process.env.COOKIE_SECRETS ?? fallback).split(",");

const app = new BunHttpAdapter(0, {
  request: { parseCookies: { secret: secrets } },
});

const session = {
  signed: true,
  httpOnly: true,
  sameSite: "lax",
  maxAge: 7 * 24 * 60 * 60 * 1000,
} as const;

app.post("/login", (req, res) => {
  res.cookie("user", "ada", session);
  res.cookie("prefs", { theme: "dark" });
  res.json({ signedIn: true });
});

app.get("/me", (req, res) => {
  res.json({
    user: req.signedCookies?.user ?? null,
    prefs: req.cookies?.prefs ?? null,
  });
});

app.post("/logout", (req, res) => {
  res.clearCookie("user");
  res.json({ signedIn: false });
});

await app.listen(3000);
console.log(`Listening on ${app.url}`);
