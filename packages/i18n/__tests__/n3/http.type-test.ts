/**
 * Compile-time checks of `./http` (`bun run check`): a handler names
 * `I18nRequest` on a typed route and its `t` keeps a message's argument
 * types; the options refuse what they do not take.
 */
import type { I18nRequest } from "../../lib/http/index";
import { BunRouter } from "@bunnery/common";
import {
  i18nMiddleware,
  i18nRoutes,
  translateProblems,
} from "../../lib/http/index";
import { createI18n, defineMessages } from "../../lib/index";

const SHOP = defineMessages("shop", { greet: "Hello, {name}" });
const PROBLEMS = defineMessages("problems", { NOT_FOUND: "Not found" });
const i18n = createI18n({ catalogues: [SHOP, PROBLEMS] });
const app = new BunRouter();

app.use(i18nMiddleware(i18n, { cookie: "lang" }));
app.use("/i18n", i18nRoutes(i18n, { authorize: (req) => req.ip !== "" }));
app.use(translateProblems(i18n, PROBLEMS));
app.get("/hello/:name", (req: I18nRequest, res) => {
  const locale: string | undefined = req.locale;
  void locale;
  res.send(req.t!(SHOP.greet, { name: "Ada" }));
  // @ts-expect-error an argument the message does not have
  req.t!(SHOP.greet, { nme: "Ada" });
});

// @ts-expect-error the cookie is a name
i18nMiddleware(i18n, { cookie: 1 });
// @ts-expect-error authorize is a function
i18nRoutes(i18n, { authorize: true });
// @ts-expect-error a catalogue, not a list
translateProblems(i18n, [PROBLEMS]);
