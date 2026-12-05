// Downloads DB-IP's free country database: this month's,
// or last month's early in a month. Saves country.mmdb.
const site = "https://download.db-ip.com/free";
const now = new Date();
let saved = false;
for (const back of [0, 1]) {
  const year = now.getUTCFullYear();
  const month = now.getUTCMonth() - back;
  const first = new Date(Date.UTC(year, month));
  const name = first.toISOString().slice(0, 7);
  const url = `${site}/dbip-country-lite-${name}.mmdb.gz`;
  const response = await fetch(url);
  if (!response.ok) continue;
  const packed = await response.arrayBuffer();
  await Bun.write("country.mmdb", Bun.gunzipSync(packed));
  saved = true;
  break;
}
console.log(saved ? "Saved country.mmdb" : "Nothing found");
