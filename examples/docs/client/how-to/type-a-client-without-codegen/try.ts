import { app } from "./server";
import { bakeryClient } from "./web";

const api = bakeryClient("http://localhost", (request) => app.fetch(request));

const rye = await api.get("/loaves/:id", { params: { id: 1 } });
// data is typed from the handler; a Date arrives as a string.
if (rye.ok) console.log(rye.data.name, rye.data.bakedAt);

const none = await api.get("/loaves/:id", { params: { id: 9 } });
if (!none.ok && none.status === 404) {
  console.log(none.status, none.error.code);
}

const added = await api.post("/loaves/", { body: { name: "spelt" } });
if (added.ok) console.log(added.status, added.data.id);

// Bundle the frontend as a browser would get it.
const build = await Bun.build({
  entrypoints: ["./web.ts"],
  target: "browser",
  minify: true,
});
const [bundle] = build.outputs;
const code = bundle ? await bundle.text() : "";
// Strings only the server's code and zod contain.
console.log("server code:", code.includes("NO_SUCH_LOAF"));
console.log("zod:", code.includes("Invalid input"));
