import { z } from "zod";

// What the "Sign in with GitHub" button asks for.
const start = await fetch("http://localhost:3000/api/auth/sign-in/social", {
  method: "POST",
  headers: {
    "content-type": "application/json",
    origin: "http://localhost:3000",
  },
  body: JSON.stringify({ provider: "github", callbackURL: "/me" }),
});
const Answer = z.object({ url: z.string() });
const { url } = Answer.parse(await start.json());
const github = new URL(url);
const ask = github.searchParams;
console.log(`Send the browser to: ${github.origin}${github.pathname}`);
console.log(`  client_id: ${ask.get("client_id")}`);
console.log(`  redirect_uri: ${ask.get("redirect_uri")}`);
console.log(`  scope: ${ask.get("scope")}`);
