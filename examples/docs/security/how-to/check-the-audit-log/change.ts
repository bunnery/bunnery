import { api } from "./control";

const headers = {
  Authorization: "Bearer ada-token",
  "Content-Type": "application/json",
  "X-Bun-Security-Csrf": "1",
};

// Ada saves a draft that blocks one address.
const lists = [{ ip: "203.0.113.7", action: "block" }];
const draft = { policy: { lists }, revision: null };
const body = JSON.stringify(draft);
const init = { method: "PUT", headers, body };
const path = "/policies/global/draft";
const response = await api.router.fetch(path, init);
console.log(`Draft saved: ${response.status}`);
