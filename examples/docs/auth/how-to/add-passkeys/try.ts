// What the "Sign in with a passkey" button asks for first.
const answer = await fetch(
  "http://localhost:3000/api/auth/passkey/generate-authenticate-options",
);
const options = (await answer.json()) as {
  rpId: string;
  challenge: string;
  userVerification: string;
};
console.log(`rpId: ${options.rpId}`);
console.log(`challenge: ${options.challenge.length} characters`);
console.log(`userVerification: ${options.userVerification}`);
