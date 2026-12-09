// Candidate: `session.token = undefined`.
import { measure } from "../harness";
import { KEPT, read } from "./shared";
import type { Session } from "./shared";

measure((i) => {
  const s: Session = { id: i, user: "eve", token: "secret", expires: i + 1 };
  if (i & 1) s.token = undefined;
  return read(s) + read(KEPT[i & 3]);
});
