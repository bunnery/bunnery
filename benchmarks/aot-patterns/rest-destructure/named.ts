// Candidate: name the parser's fields in a literal.
import { measure } from "../harness";
import { OPTIONS, parser } from "./shared";

measure((i) => {
  const o = OPTIONS[i & 1];
  const rest = {
    limit: o.limit,
    charset: o.charset,
    preservePath: o.preservePath,
  };
  return parser(rest, i) + (o.inflate ? 2 : 0) + (o.detectFileType ? 4 : 0);
});
