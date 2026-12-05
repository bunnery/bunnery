import { auth } from "./auth";

const email = Bun.argv[2];
if (!email) throw new Error("Usage: bun promote.ts <email>");

const context = await auth.$context;
const found = await context.internalAdapter.findUserByEmail(email);
if (!found) throw new Error(`No account for ${email}`);

await context.internalAdapter.updateUser(found.user.id, {
  role: "admin",
});
console.log(`${email} is now an admin`);
