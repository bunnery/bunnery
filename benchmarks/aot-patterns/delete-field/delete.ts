// Current pattern: `delete session.token`.
import { measure } from "../harness";
import { KEPT, read } from "./shared";
import type { Session } from "./shared";

measure((i) => {
  const s: Session = { id: i, user: "eve", token: "secret", expires: i + 1 };
  if (i & 1) delete s.token;
  return read(s) + read(KEPT[i & 3]);
});
