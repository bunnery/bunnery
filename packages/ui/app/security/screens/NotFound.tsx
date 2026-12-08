/** A path under the mount that is no screen. */
import { PageHeader } from "../../kit/components/PageHeader";
import { Link } from "../router";

/** See the module's description. */
export function NotFound() {
  return (
    <div
      className="screen"
      data-testid="not-found"
    >
      <PageHeader title="Not found" />
      <p>
        There is no screen here. <Link to="/">Go to the analytics page</Link>.
      </p>
    </div>
  );
}
