import { auth } from "./auth";

/** The routes your pages call. */
const used = [
  "/sign-up/email", // the sign-up form
  "/sign-in/email", // the sign-in form
  "/get-session", // who is signed in
  "/sign-out", // the sign-out button
];

export default async function authOpenApi() {
  const openapi = await auth.api.generateOpenAPISchema();
  const paths = Object.entries(openapi.paths);
  openapi.paths = Object.fromEntries(
    paths.filter(([path]) => used.includes(path)),
  );
  // The client's baseUrl says where the server is, so the
  // file is the same for every address you generate it on.
  openapi.servers = [];
  return { openapi };
}
