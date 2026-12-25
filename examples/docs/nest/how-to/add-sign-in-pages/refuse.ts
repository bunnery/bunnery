import { authUi } from "@bunnery/ui/auth";
import { createAuth } from "./auth";

// better-auth answers every path under /api/auth, so pages there would never
// be reached: authUi() refuses them at start-up.
try {
  authUi({ auth: createAuth(), basePath: "/api/auth/pages" });
} catch (error) {
  console.log((error as Error).message);
}
