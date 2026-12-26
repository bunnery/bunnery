import { Database } from "bun:sqlite";

// The table translators fill, through your admin screens.
const db = new Database("translations.sqlite");
db.run(`CREATE TABLE IF NOT EXISTS translations (
  locale TEXT NOT NULL,
  key TEXT NOT NULL,
  message TEXT NOT NULL,
  PRIMARY KEY (locale, key)
)`);
const save = db.prepare("INSERT OR REPLACE INTO translations VALUES (?, ?, ?)");
save.run("fr", "shop.hello", "Bonjour, {name} !");
save.run("de", "shop.hello", "Hallo, {name}!");
console.log("saved 2 translations");
