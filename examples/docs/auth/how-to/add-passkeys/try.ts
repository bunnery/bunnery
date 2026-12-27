import { z } from "zod";

// What the "Sign in with a passkey" button asks for first.
const answer = await fetch(
  "http://localhost:3000/api/auth/passkey/generate-authenticate-options",
);
const Options = z.object({
  rpId: z.string(),
  challenge: z.string(),
  userVerification: z.string(),
});
const options = Options.parse(await answer.json());
console.log(`rpId: ${options.rpId}`);
console.log(`challenge: ${options.challenge.length} characters`);
console.log(`userVerification: ${options.userVerification}`);
