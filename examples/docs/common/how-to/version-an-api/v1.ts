import { BunRouter } from "@bunnery/common";
import { books } from "./shared";

// The old version: every book in one list.
export const v1 = new BunRouter();

// Each answer says v1 is going, when, and what replaces it.
const deprecated = {
  Deprecation: "@1796083200",
  Sunset: "Wed, 30 Jun 2027 00:00:00 GMT",
  Link: '</v2/books>; rel="successor-version"',
};

v1.use((req, res, next) => {
  res.setHeaders(deprecated);
  // Who still calls v1, so you know when to switch it off.
  const caller = req.get("user-agent") ?? "an unnamed client";
  console.log(`v1 ${req.method} ${req.path} from ${caller}`);
  next();
});

v1.get("/books", (req, res) => {
  res.json(books);
});
