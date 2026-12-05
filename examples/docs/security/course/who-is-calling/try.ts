// What a proxy on your computer sends: the visitor's
// address, in the X-Forwarded-For header.
const visits = [
  { forwarded: "203.0.113.5", password: "letmein" },
  { forwarded: "203.0.113.5", password: "123456" },
  { forwarded: "203.0.113.5", password: "password" },
  // A visitor wrote the first address into the header
  // themselves. The proxy added their real one after it.
  { forwarded: "192.0.2.1, 203.0.113.5", password: "qwerty" },
  { forwarded: "198.51.100.7", password: "correct horse" },
];

for (const { forwarded, password } of visits) {
  const response = await fetch("http://localhost:3000/login", {
    method: "POST",
    headers: { "X-Forwarded-For": forwarded },
    body: JSON.stringify({ username: "ada", password }),
  });
  const answer = `${response.status} ${response.statusText}`;
  console.log(`${forwarded}: ${answer}`);
}

const home = await fetch("http://localhost:3000/", {
  headers: { "X-Forwarded-For": "192.0.2.1, 203.0.113.5" },
});
const greeting = (await home.text()).trim();
console.log(`The home page says: ${greeting}`);
