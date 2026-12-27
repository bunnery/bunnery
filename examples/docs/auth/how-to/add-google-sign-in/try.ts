import { z } from "zod";

// What the "Sign in with Google" button asks for.
const start = await fetch("http://localhost:3000/api/auth/sign-in/social", {
  method: "POST",
  headers: {
    "content-type": "application/json",
    origin: "http://localhost:3000",
  },
  body: JSON.stringify({ provider: "google", callbackURL: "/me" }),
});
const Answer = z.object({ url: z.string() });
const { url } = Answer.parse(await start.json());
const google = new URL(url);
const ask = google.searchParams;
console.log(`Send the browser to: ${google.origin}${google.pathname}`);
console.log(`  client_id: ${ask.get("client_id")}`);
console.log(`  redirect_uri: ${ask.get("redirect_uri")}`);
console.log(`  scope: ${ask.get("scope")}`);
