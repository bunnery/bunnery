import { passkeyClient } from "@better-auth/passkey/client";
import { createAuthClient } from "better-auth/client";

// Talks to better-auth on the page's own address.
const client = createAuthClient({ plugins: [passkeyClient()] });

const out = document.querySelector("#out");
function show(text: string) {
  if (out) out.textContent = text;
}

// Make an account, then add a passkey to it.
async function signUp() {
  const email = "ada@example.com";
  const password = "correct horse battery staple";
  await client.signUp.email({ name: "Ada", email, password });
  const added = await client.passkey.addPasskey({ name: "Laptop" });
  show(added.error ? (added.error.message ?? "") : "Passkey added");
  await client.signOut();
}

// Sign in with the passkey alone: no e-mail, no password.
async function signIn() {
  const signed = await client.signIn.passkey();
  if (signed.error) return show(signed.error.message ?? "");
  const me = await fetch("/me");
  show(await me.text());
}

document
  .querySelector("#sign-up")
  ?.addEventListener("click", () => void signUp());
document
  .querySelector("#sign-in")
  ?.addEventListener("click", () => void signIn());
