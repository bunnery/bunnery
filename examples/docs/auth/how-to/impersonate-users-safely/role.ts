import { auth } from "./auth";

const [email, role] = Bun.argv.slice(2);
if (!email || !role) {
  throw new Error("Usage: bun role.ts <email> <role>");
}

const context = await auth.$context;
const found = await context.internalAdapter.findUserByEmail(email);
if (!found) throw new Error(`No account for ${email}`);

await context.internalAdapter.updateUser(found.user.id, { role });
console.log(`${email} is now ${role}`);
