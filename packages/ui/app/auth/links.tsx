/** The tag functions the pages' messages use, built outside render. */
import type { ReactNode } from "react";
import { Link } from "./router";

/** A message's `<link>` tag as a link to `to`, an app path. */
export function linkTo(to: string): (text: ReactNode) => ReactNode {
  return (text) => <Link to={to}>{text}</Link>;
}
