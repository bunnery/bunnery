import type { AuthUiDescription } from "@bunnery/auth/ui";

const emailField =
  `<label>E-mail <input type="email" name="email"` +
  ` placeholder="ada@example.com"></label>`;

// Draws the sign-in page from what the instance serves.
export function signInPage(auth: AuthUiDescription) {
  const parts = ["<h1>Sign in</h1>"];
  const { signIn, password } = auth;
  if (signIn.email) {
    const min = password.minLength;
    parts.push(
      `<form id="password">${emailField}` +
        `<label>Password <input type="password"` +
        ` name="password" minlength="${min}"></label>` +
        `</form>`,
    );
  }
  if (signIn.magicLink) {
    parts.push(`<form id="magic-link">${emailField}</form>`);
  }
  for (const provider of signIn.social) {
    parts.push(`<button>Sign in with ${provider.name}</button>`);
  }
  return parts.join("\n");
}
