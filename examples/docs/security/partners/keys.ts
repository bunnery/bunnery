// The partner makes two key pairs once: one to sign in
// at your token endpoint, one to sign each call. It
// keeps the private halves in .env, and sends you the
// public halves.
const { subtle } = crypto;
const ed25519 = { name: "Ed25519" };
function make() {
  return subtle.generateKey(ed25519, true, ["sign", "verify"]);
}

async function newKeys() {
  const pair = await make();
  // Ed25519 makes a pair: this check tells TypeScript.
  if (!("privateKey" in pair)) throw new TypeError("no pair");
  const { privateKey } = pair;
  const jwk = await subtle.exportKey("jwk", privateKey);
  const { kty, crv, x } = jwk;
  const secret = JSON.stringify(jwk);
  return { secret, shared: { kty, crv, x } };
}

const login = await newKeys();
const signing = await newKeys();

const env = [
  `PARTNER_LOGIN_KEY=${login.secret}`,
  `PARTNER_SIGNING_KEY=${signing.secret}`,
];
await Bun.write(".env", `${env.join("\n")}\n`);
const shared = JSON.stringify({
  login: login.shared,
  signing: signing.shared,
});
await Bun.write("partner-keys.json", shared);
console.log("Private keys in .env");
console.log("Public keys in partner-keys.json");
