const url = "http://localhost:3000/login";
const deviceCookie = "__Host-bun-security-device";

async function signIn(
  from: string,
  username: string,
  password: string,
  cookie = "",
) {
  const response = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Forwarded-For": from,
      Cookie: cookie,
    },
    body: JSON.stringify({ username, password }),
  });
  await response.body?.cancel();
  const device = response.headers
    .getSetCookie()
    .find((value) => value.startsWith(deviceCookie))
    ?.split(";")[0];
  return { status: response.status, device };
}

console.log("Ada signs in on her laptop:");
const laptop = "203.0.113.5";
const password = "correct horse";
const ada = await signIn(laptop, "ada", password);
console.log(`  ${ada.status}`);

// One password, a new account and a new address each time.
async function spray(first: number, last: number) {
  const statuses: number[] = [];
  for (let i = first; i <= last; i++) {
    const from = `198.51.100.${i}`;
    const user = `staff${i}`;
    const guess = "Winter2026!";
    const { status } = await signIn(from, user, guess);
    statuses.push(status);
  }
  return statuses.join(" ");
}

console.log("A spray, 20 sign-ins:");
console.log(`  ${await spray(1, 20)}`);
// The rule reads its counts at most once a second.
await Bun.sleep(1100);
console.log("The spray goes on, 10 more:");
console.log(`  ${await spray(21, 30)}`);

console.log("Ada, from her laptop and from a new phone:");
const cookie = ada.device ?? "";
const known = await signIn(laptop, "ada", password, cookie);
console.log(`  laptop ${known.status}`);
const newPhone = "192.0.2.10";
const phone = await signIn(newPhone, "ada", password);
console.log(`  phone ${phone.status}`);
