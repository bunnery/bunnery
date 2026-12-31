const site = "http://localhost:3000";

async function visit(path: string, cookie: string) {
  const answer = await fetch(`${site}${path}`, { headers: { cookie } });
  console.log(
    `${path} [${cookie}] ${answer.headers.get("x-cache")} ${await answer.text()}`,
  );
  // A miss answers first and stores just after: give it a moment.
  await Bun.sleep(250);
}

// The home page. A session cookie first: its answer is not stored, since
// it may be Ada's own.
await visit("/home", "session=ada");
// Analytics cookies only: stored once, shared by everybody.
await visit("/home", "cookie_consent=yes");
await visit("/home", "_ga=GA1.2.3");
// A signed-in visitor reads the shared entry too.
await visit("/home", "session=grace");

// The account page: one entry per session.
await visit("/account", "session=ada");
await visit("/account", "session=ada; _ga=GA1.2.3");
await visit("/account", "session=grace");
