// Current pattern: `routes.map((r) => summary(r))`.
import { measure } from "../harness";
import { ROUTES, summary, total } from "./shared";

measure((i) =>
  total(
    ROUTES.map((r) => summary(r)),
    i,
  ),
);
