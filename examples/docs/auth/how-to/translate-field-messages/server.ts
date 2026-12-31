import { mountAuth } from "@bunnery/auth";
import { BunHttpAdapter } from "@bunnery/common";
import { authUi } from "@bunnery/ui/auth";
import { auth } from "./auth";

const app = new BunHttpAdapter();

// The sign-in pages, with the app's French for its fields' keys.
const ui = authUi({
  auth,
  basePath: "/auth",
  messages: {
    fr: {
      "app.fields.companyTooLong": "{limit} caractères au plus.",
      "app.fields.companyNeeded": "Nommez votre société.",
    },
  },
});
app.use(ui.basePath, ui.router);
mountAuth(app, auth);

await app.listen(3000);
console.log("Listening on http://localhost:3000/");
