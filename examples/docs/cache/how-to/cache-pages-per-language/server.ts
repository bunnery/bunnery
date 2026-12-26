import type { BunRequest, BunResponse } from "@bunnery/common";
import { createCache, memoryDriver } from "@bunnery/cache";
import { cacheResponse } from "@bunnery/cache/http";
import { BunHttpAdapter } from "@bunnery/common";

const cache = createCache({ driver: memoryDriver() });
const app = new BunHttpAdapter();
const builds = { welcome: 0, account: 0 };

// Cookies that never change a page: an analytics id, a consent flag.
const ignoreCookies = ["_ga", /^_ga_/, "consent"];

// 1. A page in the visitor's language. Vary says what it depends on.
const words: Record<string, string> = { fr: "Bienvenue", de: "Willkommen" };
app.get(
  "/welcome",
  cacheResponse(cache, { ignoreCookies }),
  (req: BunRequest, res: BunResponse) => {
    builds.welcome += 1;
    const language = req.acceptsLanguages("fr", "de") || "en";
    res.setHeader("Cache-Control", "public, max-age=60");
    res.setHeader("Vary", "Accept-Language");
    res.send(`${words[language] ?? "Welcome"} (build ${builds.welcome})`);
  },
);

// 2. A page per signed-in person: one copy per session cookie.
app.get(
  "/account",
  cacheResponse(cache, { varyBy: ["cookie"], ignoreCookies }),
  (req: BunRequest, res: BunResponse) => {
    builds.account += 1;
    const session = String(req.cookies?.session ?? "nobody");
    res.setHeader("Cache-Control", "public, max-age=60");
    // Any cache on the way keeps one copy per cookie too.
    res.setHeader("Vary", "Cookie");
    res.send(`Account of ${session} (build ${builds.account})`);
  },
);

await app.listen(3000);
console.log("Listening on http://localhost:3000/");
