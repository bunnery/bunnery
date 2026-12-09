// Current pattern: `structuredClone(entry)`.
import { measure } from "../harness";
import { read, STORE } from "./shared";

measure((i) => read(structuredClone(STORE[i & 3])));
