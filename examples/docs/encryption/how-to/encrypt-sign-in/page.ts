import { createEncryptor, encryptedFetch } from "@bunnery/encryption";

const publicKeys = Bun.env.ENCRYPTION_PUBLIC_KEY!;
const encryptor = createEncryptor({ publicKeys });

// What someone between the page and the server can copy.
let copy = new ArrayBuffer();

const secureFetch = encryptedFetch(encryptor, {
  fetch: async (request) => {
    copy = await request.clone().arrayBuffer();
    return fetch(request);
  },
});

const base = "http://localhost:3000/api/auth";
const email = "ada@example.com";
const password = "correct horse battery staple";

function post(body: object) {
  return {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  };
}

const up = await secureFetch(
  `${base}/sign-up/email`,
  post({ name: "Ada", email, password }),
);
console.log("Sign up:", up.status);

const signIn = await secureFetch(
  `${base}/sign-in/email`,
  post({ email, password }),
);
console.log("Sign in:", signIn.status, "encrypted:", signIn.encrypted);
const cookies = signIn.headers.getSetCookie();
console.log("Session cookie:", cookies.length > 0);

const seen = new TextDecoder().decode(copy);
console.log("Copy shows the password:", seen.includes(password));

// The copy is sent again, as it was.
const again = await fetch(`${base}/sign-in/email`, {
  method: "POST",
  headers: { "content-type": "application/vnd.bunnery.encrypted" },
  body: copy,
});
console.log("Copy sent again:", again.status);

// And a sign-in nobody encrypted.
const plain = await fetch(`${base}/sign-in/email`, post({ email, password }));
console.log("Plain sign-in:", plain.status);
