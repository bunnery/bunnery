const base = "http://127.0.0.1:3000";
const signedIn = { authorization: "Bearer letmein" };

const tries: [string, Record<string, string>][] = [
  ["/", {}],
  ["/admin/stats", {}],
  ["/admin/stats", signedIn],
];

for (const [path, headers] of tries) {
  const response = await fetch(base + path, { headers });
  const number = response.headers.get("x-request-number");
  const body = await response.text();
  const status = response.status;
  console.log(`#${number} ${path} ${status} ${body}`);
}
