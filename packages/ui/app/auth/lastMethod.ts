/**
 * The way this browser last signed in, from better-auth's
 * `last-login-method` cookie (readable by the page by design): `"email"`,
 * `"passkey"`, `"magic-link"`, `"email-otp"` or a provider's id; `null`
 * without the plugin or the cookie.
 */
export function readLastMethod(cookieName: string | null): string | null {
  if (cookieName === null || typeof document === "undefined") return null;
  for (const part of document.cookie.split(";")) {
    const at = part.indexOf("=");
    if (at < 0) continue;
    if (part.slice(0, at).trim() !== cookieName) continue;
    try {
      const value = decodeURIComponent(part.slice(at + 1).trim());
      return value === "" ? null : value;
    } catch {
      return null;
    }
  }
  return null;
}
