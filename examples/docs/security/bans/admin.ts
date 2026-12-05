import { createSecurity } from "@kingsleyweb/bun-security";

const security = createSecurity({ policy: {} });

security.ban({
  ip: "203.0.113.0/24",
  duration: "1d",
  reason: "scanner",
});
for (const ban of security.bans()) {
  console.log(`Banned: ${ban.id} (${ban.reason})`);
}

security.unban("cidr:203.0.113.0/24");
console.log(`Bans left: ${security.bans().length}`);
