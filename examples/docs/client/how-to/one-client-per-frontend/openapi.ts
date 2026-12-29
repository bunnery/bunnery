import { generateOpenApi } from "@bunnery/common/lib/docs";
import { app } from "./server";

const info = { title: "Bakery API", version: "1.0.0" };
const isAdmin = (path: string) => path.startsWith("/api/admin");

// One document per frontend, exported by name.
export const customer = generateOpenApi(app, {
  ...info,
  filter: (route) => !isAdmin(route.path),
}).document;

export const backoffice = generateOpenApi(app, {
  ...info,
  filter: (route) => isAdmin(route.path),
}).document;
