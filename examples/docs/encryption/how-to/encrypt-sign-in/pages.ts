import { mountAuth } from "@bunnery/auth";
import { BunHttpAdapter } from "@bunnery/common";
import { encryptedRoute, memoryReplayStore } from "@bunnery/encryption/http";
import { createDecryptor } from "@bunnery/encryption/server";
import { authUi } from "@bunnery/ui/auth";
import { auth } from "./auth";

const decryptor = createDecryptor({ keys: Bun.env.ENCRYPTION_PRIVATE_KEYS! });
const sealed = encryptedRoute(decryptor, {
  replay: { store: memoryReplayStore() },
});

// The routes a browser opens from a link: an e-mail's, a provider's redirect.
const OPENED_BY_LINK =
  /^\/api\/auth\/(?:verify-email|reset-password\/|magic-link\/verify|callback\/|oauth2\/callback\/)/;

const app = new BunHttpAdapter();

mountAuth(app, auth, {
  before: [
    (req, res, next) =>
      OPENED_BY_LINK.test(req.path) ? next() : sealed(req, res, next),
  ],
});

// The pages encrypt every call to better-auth with the public key.
const ui = authUi({
  auth,
  basePath: "/auth",
  encryption: { publicKeys: Bun.env.ENCRYPTION_PUBLIC_KEY! },
});
app.use(ui.basePath, ui.router);

await app.listen(3000);
console.log("Open http://localhost:3000/auth/sign-in");
