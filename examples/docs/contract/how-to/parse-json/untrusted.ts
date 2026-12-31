import { parseJson } from "@bunnery/contract";

// Text that is not JSON throws a SyntaxError.
try {
  parseJson("{ port: 8080 }");
} catch (error) {
  if (error instanceof SyntaxError) {
    console.log("not JSON: refused");
  }
}

// An own "__proto__" key stays a member, as JSON.parse
// keeps it: it does not become the object's prototype.
const value = parseJson('{ "__proto__": { "admin": true } }');
if (typeof value === "object" && value !== null) {
  console.log("own key:", Object.hasOwn(value, "__proto__"));
  const proto = Object.getPrototypeOf(value) === Object.prototype;
  console.log("prototype unchanged:", proto);
  console.log("admin:", "admin" in value);
}
