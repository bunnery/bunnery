import { signUpWith } from "./client";

console.log(await signUpWith("ada@example.com", "Ada"));
console.log("Fix:", await signUpWith("not-an-email", "A"));

// Someone skipping the page and calling the server directly.
const response = await fetch("http://localhost:3000/signup", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ email: "ada@example.com" }),
});
console.log(response.status, await response.text());
