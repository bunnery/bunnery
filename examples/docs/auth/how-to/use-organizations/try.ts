import { z } from "zod";

const base = "http://localhost:3000";

// Each person's cookies, kept as their browser would.
function person(name: string) {
  let cookie = "";
  const send = async (path: string, body?: object) => {
    const response = await fetch(`${base}${path}`, {
      method: body ? "POST" : "GET",
      headers: {
        "content-type": "application/json",
        origin: base,
        cookie,
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const set = response.headers.getSetCookie();
    if (set.length > 0) {
      cookie = set.map((line) => line.split(";")[0]).join("; ");
    }
    return response;
  };
  return { name, send };
}

const people = ["ada", "bob", "cy"].map(person);
for (const { name, send } of people) {
  await send("/api/auth/sign-up/email", {
    name,
    email: `${name}@example.com`,
    password: "correct horse battery staple",
  });
}
const [ada, bob, cy] = people;

// Ada makes a team, and owns it.
const made = await ada.send("/api/auth/organization/create", {
  name: "Acme",
  slug: "acme",
});
const Made = z.object({ id: z.string() });
const acme = Made.parse(await made.json());
console.log(`Ada makes Acme: ${made.status}`);

// She invites Bob as a member, and he accepts.
const invited = await ada.send("/api/auth/organization/invite-member", {
  email: "bob@example.com",
  role: "member",
});
const invitation = Made.parse(await invited.json());
const accepted = await bob.send("/api/auth/organization/accept-invitation", {
  invitationId: invitation.id,
});
console.log(`Bob joins: ${accepted.status}`);

for (const { name, send } of [ada, bob, cy]) {
  const team = await send("/team");
  const where = (await team.text()).includes(acme.id) ? " (Acme)" : "";
  const queues = await send("/admin/jobs/queues");
  const api = `jobs API ${queues.status}`;
  console.log(`${name}: /team ${team.status}${where}, ${api}`);
}
