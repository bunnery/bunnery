// Current pattern: `const { inflate, detectFileType, ...parserOptions } = options`.
import { measure } from "../harness";
import { OPTIONS, parser } from "./shared";

measure((i) => {
  const { inflate, detectFileType, ...rest } = OPTIONS[i & 1];
  return parser(rest, i) + (inflate ? 2 : 0) + (detectFileType ? 4 : 0);
});
